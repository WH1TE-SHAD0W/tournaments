import { Hono } from 'hono';
import type { MiddlewareHandler } from 'hono';
import { z } from 'zod';
import { getAdminPlayers, listDuplicatePairs, addPlayerByHand, registerPlayer, editPlayer, withdrawPlayer, previewBulkImport, executeBulkImport } from './service.js';
import { validateRequest } from '../../lib/validator.js';
import { addPlayerSchema, editPlayerSchema, importPreviewSchema, playerIdParamSchema } from './validation.js';
import { createIdempotencyMiddleware, createReplayMiddleware } from '../idempotency/service.js';
import { ERROR_CODES, errorResponse, AppError } from '../../lib/errors.js';
import { verifyRegistrationKey, getContactFields } from '../tournament/service.js';
import { verifyTurnstileToken, type TurnstileResult } from './turnstile.js';
import { createRateLimitMiddleware, getClientIp } from '../rate-limit/service.js';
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
  /** Turnstile check (injectable for tests); defaults to the Cloudflare siteverify call. */
  verifyTurnstile?: (token: string | undefined, remoteIp?: string) => Promise<TurnstileResult>;
}

// One request id at a time (in this process): a second request with the same id waits for the first
// to finish and store its answer, so it cannot store a Turnstile refusal (tokens work once) before
// the first stores its 201. The server runs as one process; with several the DB would need the lock.
const inFlightRequestIds = new Map<string, Promise<void>>();

const serialiseByRequestId: MiddlewareHandler = async (c, next) => {
  const requestId = c.req.header('x-request-id') || c.req.query('requestId');
  if (!requestId || requestId.trim() === '') {
    await next();
    return;
  }
  const previous = inFlightRequestIds.get(requestId) ?? Promise.resolve();
  let release!: () => void;
  const mine = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = previous.then(() => mine);
  inFlightRequestIds.set(requestId, tail);
  await previous;
  try {
    await next();
  } finally {
    release();
    if (inFlightRequestIds.get(requestId) === tail) {
      inFlightRequestIds.delete(requestId);
    }
  }
};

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
  const replayFirst = createReplayMiddleware(db);
  const verifyTurnstile = options.verifyTurnstile ?? verifyTurnstileToken;

  return new Hono()
    .get('/', validateRequest({ query: publicCheckQuerySchema }), async (c) => {
      const t = c.req.query('t');
      try {
        const { open, valid } = await verifyRegistrationKey(db, t);
        // REG-002 AC1: the form learns which optional contact fields are on, only for a valid key.
        const fields = valid ? await getContactFields(db) : { phone: false, email: false };
        return c.json({ open, valid, fields });
      } catch (_err) {
        return errorResponse(c, 500, ERROR_CODES.INTERNAL_ERROR);
      }
    })
    .post('/', serialiseByRequestId, replayFirst, rateLimit, idempotency, validateRequest({ body: publicRegisterBodySchema }), async (c) => {
      try {
        const parsedBody = publicRegisterBodySchema.parse(await c.req.json());
        const { t: registrationKey, cfTurnstileToken, ...playerData } = parsedBody;

        const turnstile = await verifyTurnstile(cfTurnstileToken, getClientIp(c));
        if (turnstile === 'unavailable') {
          // 5xx is never stored by the idempotency middleware, so the phone can retry with the same id.
          c.header('Retry-After', '5');
          return c.json({ code: 'TURNSTILE_UNAVAILABLE' }, 503);
        }
        if (turnstile !== 'valid') {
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
        return errorResponse(c, 500, ERROR_CODES.INTERNAL_ERROR);
      }
    });
}
