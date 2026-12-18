import type { Context } from 'hono';
import { Hono } from 'hono';
import { z } from 'zod';
import { getAdminPlayers, listDuplicatePairs, addPlayerByHand, registerPlayer, editPlayer, withdrawPlayer, previewBulkImport, executeBulkImport, acceptPlayer } from './service.js';
import { validateRequest } from '../../lib/validator.js';
import { addPlayerSchema, deletePlayerSchema, editPlayerSchema, importPreviewSchema, mergePlayersSchema, playerIdParamSchema } from './validation.js';
import { deletePlayerData } from './delete.js';
import { mergePlayers, MergeRefusedError } from './merge.js';
import { createIdempotencyMiddleware, createReplayMiddleware, routeKey, type IdempotencyService } from '../idempotency/service.js';
import { ERROR_CODES, errorResponse, AppError } from '../../lib/errors.js';
import { MatchBusyError } from '../scoring/service.js';
import { verifyRegistrationKey, getContactFields } from '../tournament/service.js';
import { verifyTurnstileToken } from './turnstile.js';
import { createRateLimitMiddleware } from '../rate-limit/service.js';
import { registrationRateLimitSchema, EnvValidationError } from '../../lib/env.js';
import type { Db } from '../../lib/db.js';

const publicCheckQuerySchema = z.object({
  t: z.string().optional(),
});

const publicRegisterBodySchema = addPlayerSchema.extend({
  t: z.string().min(1, 'Registration key is required'),
  cfTurnstileToken: z.string().min(1, 'Turnstile token is required'),
});

/**
 * The admin who made the request: the admin middleware puts the signed-in user on the context (REG-007 AC3, ADM-005:
 * the audit names the admin who acted). Falls back to the shared admin address only when the router is used without
 * that middleware (tests).
 */
function actorOf(c: Context): string {
  const user = c.get('user' as never) as { email?: string } | undefined;
  return user?.email || 'admin@tournaments.sk';
}

export function createRegistrationRoutes(db: Db) {
  const idempotency = createIdempotencyMiddleware(db);

  return new Hono()
    .get('/', async (c) => {
      const status = c.req.query('status');
      const divisionId = c.req.query('divisionId');
      const q = c.req.query('q');
      const playersList = await getAdminPlayers(db, { status, divisionId, q });
      return c.json({ players: playersList });
    })
    // REG-004 AC2: registered before '/:id' routes so 'duplicates' is never read as an id.
    .get('/duplicates', async (c) => {
      return c.json({ pairs: await listDuplicatePairs(db) });
    })
    .post('/', idempotency, validateRequest({ body: addPlayerSchema }), async (c) => {
      try {
        const body = addPlayerSchema.parse(await c.req.json());
        const actorWho = actorOf(c);
        const result = await addPlayerByHand(db, body, actorWho);
        return c.json(result, 201);
      } catch (err) {
        // AC: REGISTRATION_FULL (409) and other AppErrors reach the admin with their status, code and field.
        if (err instanceof AppError) {
          return errorResponse(c, err.status, err.code, err.field);
        }
        // Anything else is unexpected: the shared handler answers 500 and reports it (#756).
        throw err;
      }
    })
    .patch('/:id', idempotency, validateRequest({ body: editPlayerSchema }), async (c) => {
      const playerId = c.req.param('id');
      try {
        // The parsed body: the schema turns a blank age, sex, phone or email into null (PRV-003).
        const body = editPlayerSchema.parse(await c.req.json());
        const actorWho = actorOf(c);
        const updated = await editPlayer(db, playerId, body, actorWho);
        if (!updated) {
          return errorResponse(c, 404, ERROR_CODES.NOT_FOUND);
        }
        return c.json({ player: updated });
      } catch (err) {
        if (err instanceof AppError) {
          return errorResponse(c, err.status, err.code, err.field);
        }
        // Anything else is unexpected: the shared handler answers 500 and reports it (#756).
        throw err;
      }
    })
    .post('/:id/withdraw', idempotency, validateRequest({ param: playerIdParamSchema }), async (c) => {
      const playerId = c.req.param('id');
      try {
        const actorWho = actorOf(c);
        const result = await withdrawPlayer(db, playerId, actorWho);
        if (!result) {
          return errorResponse(c, 404, ERROR_CODES.NOT_FOUND);
        }
        // DIV-009 AC2: the counts of what the withdrawal did to the player's matches (no names, no ids).
        return c.json({
          player: result.player,
          walkovers: result.walkovers,
          matchesInPlay: result.matchesInPlay,
          matchesWithoutOpponent: result.matchesWithoutOpponent,
          matchesInClosedDivision: result.matchesInClosedDivision,
        });
      } catch (err) {
        // Locks not free in time: nothing changed; the phone or the admin may retry with the same request id.
        if (err instanceof MatchBusyError) c.header('Retry-After', '1');
        if (err instanceof AppError) {
          return errorResponse(c, err.status, err.code, err.field);
        }
        // Anything else is unexpected: the shared handler answers 500 and reports it (#756).
        throw err;
      }
    })
    // REG-004 AC2: merge a duplicate into the kept player. Registered before the '/:id' routes.
    .post('/merge', idempotency, validateRequest({ body: mergePlayersSchema }), async (c) => {
      try {
        const body = (await c.req.json()) as { keepId: string; removeId: string };
        const result = await mergePlayers(db, body.keepId, body.removeId, actorOf(c), {
          requestId: c.req.header('x-request-id') || c.req.query('requestId'),
          idempotency: { service: c.get('idempotencyService' as never) as IdempotencyService, route: routeKey(c.req.method, c.req.path) },
        });
        return c.json(result);
      } catch (err) {
        if (err instanceof MergeRefusedError) {
          return c.json({ code: err.code, reason: err.reason, matchIds: err.matchIds }, 409);
        }
        if (err instanceof AppError) {
          return errorResponse(c, err.status, err.code, err.field);
        }
        // Anything else is unexpected: the shared handler answers 500 and reports it (#756).
        throw err;
      }
    })
    // PRV-004 items 1 and 3: delete a player's data. Admin-only (mounted under /api/admin/players), with a request id
    // and the record's version; the answer holds no name and no personal data.
    .post('/:id/delete', idempotency, validateRequest({ param: playerIdParamSchema, body: deletePlayerSchema }), async (c) => {
      try {
        const body = deletePlayerSchema.parse(await c.req.json());
        const result = await deletePlayerData(db, c.req.param('id'), body.version, actorOf(c), {
          requestId: c.req.header('x-request-id') || c.req.query('requestId'),
          idempotency: { service: c.get('idempotencyService' as never) as IdempotencyService, route: routeKey(c.req.method, c.req.path) },
        });
        return c.json(result);
      } catch (err) {
        if (err instanceof AppError) {
          return errorResponse(c, err.status, err.code, err.field);
        }
        // Anything else is unexpected: the shared handler answers 500 and reports it (#756).
        throw err;
      }
    })
    .post('/:id/accept', idempotency, validateRequest({ param: playerIdParamSchema }), async (c) => {
      const playerId = c.req.param('id');
      try {
        const accepted = await acceptPlayer(db, playerId, actorOf(c));
        if (!accepted) {
          return errorResponse(c, 404, ERROR_CODES.NOT_FOUND);
        }
        return c.json({ player: accepted });
      } catch (err) {
        if (err instanceof AppError) {
          return errorResponse(c, err.status, err.code, err.field);
        }
        // Anything else is unexpected: the shared handler answers 500 and reports it (#756).
        throw err;
      }
    })
    // Preview saves nothing, so it carries no request id and is not idempotency-cached: the
    // middleware would persist the response (names and ages) in idempotency_requests.
    .post('/import/preview', validateRequest({ body: importPreviewSchema }), async (c) => {
      try {
        const body = await c.req.json();
        const rows = await previewBulkImport(db, body.content, { parentConfirmed: body.parentConfirmed === true });
        return c.json({ rows });
      } catch (err) {
        if (err instanceof AppError) {
          return errorResponse(c, err.status, err.code, err.field);
        }
        // Anything else is unexpected: the shared handler answers 500 and reports it (#756).
        throw err;
      }
    })
    .post('/import/execute', idempotency, validateRequest({ body: importPreviewSchema }), async (c) => {
      try {
        const body = await c.req.json();
        const actorWho = actorOf(c);
        const requestId = c.req.header('x-request-id') || c.req.query('requestId');
        const result = await executeBulkImport(db, body.content, actorWho, {
          parentConfirmed: body.parentConfirmed === true,
          requestId,
          idempotency: { service: c.get('idempotencyService' as never) as IdempotencyService, route: routeKey(c.req.method, c.req.path) },
        });
        return c.json(result, 201);
      } catch (err) {
        if (err instanceof AppError) {
          return errorResponse(c, err.status, err.code, err.field);
        }
        // Anything else is unexpected: the shared handler answers 500 and reports it (#756).
        throw err;
      }
    });
}

/**
 * Only REGISTRATION_RATE_LIMIT is read here, with the same rules as in env.ts (empty is absent, so 600;
 * 0, text and decimals are refused). The router is built at start-up, but the whole environment is not
 * checked here: that is the start-up check's job.
 */
function registrationRateLimit(): number {
  const parsed = registrationRateLimitSchema.safeParse(process.env.REGISTRATION_RATE_LIMIT);
  if (!parsed.success) {
    throw new EnvValidationError([{ variable: 'REGISTRATION_RATE_LIMIT', code: parsed.error.issues[0]?.code ?? 'invalid' }]);
  }
  return parsed.data;
}

export function createPublicRegistrationRoutes(db: Db) {
  const idempotency = createIdempotencyMiddleware(db);
  // PLT-004 AC1: per address, REGISTRATION_RATE_LIMIT attempts (default 600) per 10 minutes. A repeated
  // request id is answered from its stored reply before the limiter, so a retry uses up nothing.
  const rateLimit = createRateLimitMiddleware(db, { max: registrationRateLimit(), windowMs: 10 * 60 * 1000 });
  const replayFirst = createReplayMiddleware(db);

  return new Hono()
    .get('/', validateRequest({ query: publicCheckQuerySchema }), async (c) => {
      const t = c.req.query('t');
      const { open, valid } = await verifyRegistrationKey(db, t);
      // REG-002 AC1: the form learns which optional contact fields are on, only for a valid key.
      const fields = valid ? await getContactFields(db) : { phone: false, email: false };
      return c.json({ open, valid, fields });
    })
    .post('/', replayFirst, rateLimit, idempotency, validateRequest({ body: publicRegisterBodySchema }), async (c) => {
      try {
        const parsedBody = publicRegisterBodySchema.parse(await c.req.json());
        const { t: registrationKey, cfTurnstileToken, ...playerData } = parsedBody;

        const remoteIp = c.req.header('x-forwarded-for') || c.req.header('cf-connecting-ip');
        const turnstileValid = await verifyTurnstileToken(cfTurnstileToken, remoteIp);
        if (!turnstileValid) {
          return errorResponse(c, 403, ERROR_CODES.TURNSTILE_FAILED);
        }

        const { open, valid } = await verifyRegistrationKey(db, registrationKey);
        if (!open || !valid) {
          return errorResponse(c, 403, ERROR_CODES.REGISTRATION_CLOSED);
        }
        // REG-002 AC1: a contact field the admin has not enabled is refused with its name.
        const enabled = await getContactFields(db);
        if (playerData.phone != null && !enabled.phone) {
          return errorResponse(c, 400, ERROR_CODES.VALIDATION_ERROR, 'phone');
        }
        if (playerData.email != null && !enabled.email) {
          return errorResponse(c, 400, ERROR_CODES.VALIDATION_ERROR, 'email');
        }
        const result = await registerPlayer(db, playerData);
        // REG-004: the duplicate flag is admin-only; never reveal it to the registrant.
        const { isDuplicate: _flag, ...publicPlayer } = result.player;
        return c.json({ ...result, player: publicPlayer }, 201);
      } catch (err: unknown) {
        if (err instanceof AppError) {
          return errorResponse(c, err.status, err.code, err.field);
        }
        // Anything else is unexpected: the shared handler answers 500 and reports it (#756).
        throw err;
      }
    });
}
