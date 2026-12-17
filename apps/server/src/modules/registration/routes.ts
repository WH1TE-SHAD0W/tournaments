import { Hono } from 'hono';
import type { Context, MiddlewareHandler } from 'hono';
import { z } from 'zod';
import { getAdminPlayers, listDuplicatePairs, addPlayerByHand, registerPlayer, editPlayer, withdrawPlayer, previewBulkImport, executeBulkImport } from './service.js';
import { validateRequest } from '../../lib/validator.js';
import { addPlayerSchema, editPlayerSchema, importPreviewSchema, playerIdParamSchema } from './validation.js';
import { createIdempotencyMiddleware } from '../idempotency/service.js';
import { ERROR_CODES, errorResponse, AppError } from '../../lib/errors.js';
import { verifyRegistrationKey } from '../tournament/service.js';
import { verifyTurnstileToken } from './turnstile.js';
import { createRateLimitMiddleware } from '../rate-limit/service.js';
import { idempotencyRequests } from '../idempotency/schema.js';
import { eq } from 'drizzle-orm';
import { loadEnv } from '../../lib/env.js';
import type { Db } from '../../lib/db.js';

const publicCheckQuerySchema = z.object({
  t: z.string().optional(),
});

const publicRegisterBodySchema = addPlayerSchema.extend({
  t: z.string().min(1, 'Registration key is required'),
  cfTurnstileToken: z.string().min(1, 'Turnstile token is required'),
});

export function createRegistrationRoutes(db: Db) {
  const idempotency = createIdempotencyMiddleware(db);

  return new Hono()
    .get('/', async (c) => {
      const status = c.req.query('status');
      const divisionId = c.req.query('divisionId');
      const q = c.req.query('q');
      try {
        const playersList = await getAdminPlayers(db, { status, divisionId, q });
        return c.json({ players: playersList });
      } catch (_err) {
        return errorResponse(c, 500, ERROR_CODES.INTERNAL_ERROR);
      }
    })
    // REG-004 AC2: registered before '/:id' routes so 'duplicates' is never read as an id.
    .get('/duplicates', async (c) => {
      try {
        return c.json({ pairs: await listDuplicatePairs(db) });
      } catch (_err) {
        return errorResponse(c, 500, ERROR_CODES.INTERNAL_ERROR);
      }
    })
    .post('/', idempotency, validateRequest({ body: addPlayerSchema }), async (c) => {
      try {
        const body = addPlayerSchema.parse(await c.req.json());
        const actorWho = 'admin@tournaments.sk';
        const result = await addPlayerByHand(db, body, actorWho);
        return c.json(result, 201);
      } catch (_err) {
        return errorResponse(c, 500, ERROR_CODES.INTERNAL_ERROR);
      }
    })
    .patch('/:id', idempotency, validateRequest({ body: editPlayerSchema }), async (c) => {
      const playerId = c.req.param('id');
      try {
        const body = await c.req.json();
        const actorWho = 'admin@tournaments.sk';
        const updated = await editPlayer(db, playerId, body, actorWho);
        if (!updated) {
          return errorResponse(c, 404, ERROR_CODES.NOT_FOUND);
        }
        return c.json({ player: updated });
      } catch (_err) {
        return errorResponse(c, 500, ERROR_CODES.INTERNAL_ERROR);
      }
    })
    .post('/:id/withdraw', idempotency, validateRequest({ param: playerIdParamSchema }), async (c) => {
      const playerId = c.req.param('id');
      try {
        const actorWho = 'admin@tournaments.sk';
        const updated = await withdrawPlayer(db, playerId, actorWho);
        if (!updated) {
          return errorResponse(c, 404, ERROR_CODES.NOT_FOUND);
        }
        return c.json({ player: updated });
      } catch (_err) {
        return errorResponse(c, 500, ERROR_CODES.INTERNAL_ERROR);
      }
    })
    // Preview saves nothing, so it carries no request id and is not idempotency-cached: the
    // middleware would persist the response (names and ages) in idempotency_requests.
    .post('/import/preview', validateRequest({ body: importPreviewSchema }), async (c) => {
      try {
        const body = await c.req.json();
        const rows = await previewBulkImport(db, body.content);
        return c.json({ rows });
      } catch (err) {
        if (err instanceof AppError) {
          return errorResponse(c, err.status, err.code, err.field);
        }
        return errorResponse(c, 500, ERROR_CODES.INTERNAL_ERROR);
      }
    })
    .post('/import/execute', idempotency, validateRequest({ body: importPreviewSchema }), async (c) => {
      try {
        const body = await c.req.json();
        const actorWho = 'admin@tournaments.sk';
        const result = await executeBulkImport(db, body.content, actorWho);
        return c.json(result, 201);
      } catch (err) {
        if (err instanceof AppError) {
          return errorResponse(c, err.status, err.code, err.field);
        }
        return errorResponse(c, 500, ERROR_CODES.INTERNAL_ERROR);
      }
    });
}

export interface PublicRegistrationOptions {
  /** Attempts per IP address per 10 minutes (PLT-004 AC1); defaults to REGISTRATION_RATE_LIMIT (600). */
  registrationLimit?: number;
}

export function createPublicRegistrationRoutes(db: Db, options: PublicRegistrationOptions = {}) {
  const idempotency = createIdempotencyMiddleware(db);
  const rateLimit = createRateLimitMiddleware(db, {
    max: options.registrationLimit ?? loadEnv().REGISTRATION_RATE_LIMIT,
    windowMs: 10 * 60 * 1000,
  });
  // A repeated request id replays the first answer before the limiter runs, so a retry from a weak
  // connection uses up nothing. Only ids that already have a stored answer skip the limiter; every
  // new id is counted, so fresh ids cannot be used to flood. A 429 never reaches the idempotency
  // middleware (the limiter answers first), so it is not stored and a retry after waiting works.
  const replayFirst: MiddlewareHandler = async (c, next) => {
    const requestId = c.req.header('x-request-id') || c.req.query('requestId');
    if (requestId && requestId.trim() !== '') {
      const [stored] = await db
        .select()
        .from(idempotencyRequests)
        .where(eq(idempotencyRequests.requestId, requestId))
        .limit(1);
      if (stored) {
        c.header('X-Idempotent-Replay', 'true');
        return c.json(JSON.parse(stored.responseBody), stored.status as Parameters<Context['json']>[1]);
      }
    }
    await next();
  };

  return new Hono()
    .get('/', validateRequest({ query: publicCheckQuerySchema }), async (c) => {
      const t = c.req.query('t');
      try {
        const { open, valid } = await verifyRegistrationKey(db, t);
        return c.json({ open, valid });
      } catch (_err) {
        return errorResponse(c, 500, ERROR_CODES.INTERNAL_ERROR);
      }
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
        const result = await registerPlayer(db, playerData);
        // REG-004: the duplicate flag is admin-only; never reveal it to the registrant.
        const { isDuplicate: _flag, ...publicPlayer } = result.player;
        return c.json({ ...result, player: publicPlayer }, 201);
      } catch (err: unknown) {
        if (err instanceof AppError) {
          return errorResponse(c, err.status, err.code, err.field);
        }
        return errorResponse(c, 500, ERROR_CODES.INTERNAL_ERROR);
      }
    });
}
