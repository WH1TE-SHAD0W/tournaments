import { Hono } from 'hono';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import { validateRequest } from '../../lib/validator.js';
import { createIdempotencyMiddleware } from '../idempotency/service.js';
import { createRefereeFlagRoutes } from '../issue-flags/routes.js';
import { DEVICE_ID_HEADER, deviceIdSchema, applyTap, listRefereeMatches, MatchBusyError, startMatch, startMatchBodySchema, tapBodySchema } from './service.js';

/**
 * Referee match routes (SCO-002). Mounted behind the referee PIN session middleware by
 * `createRefereeAuthRoutes`; every route here is a read, so none needs a request id.
 */
export function createRefereeMatchRoutes(db: Db) {
  return new Hono()
    // SCO-010: flag an issue (`POST /:id/flag`).
    .route('/', createRefereeFlagRoutes(db))
    // Live data about who holds which lock must never come from a browser or proxy cache.
    .use('*', async (c, next) => {
      await next();
      c.header('Cache-Control', 'no-store');
    })
    .get('/', async (c) => {
      // The device id comes in a header (a GET has no body); it is only compared, never echoed.
      const raw = c.req.header(DEVICE_ID_HEADER);
      let deviceId: string | undefined;
      if (raw !== undefined) {
        const parsed = deviceIdSchema.safeParse(raw);
        if (!parsed.success) throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'deviceId');
        deviceId = parsed.data;
      }
      return c.json(await listRefereeMatches(db, { deviceId }));
    })
    // SCO-003: the referee session middleware (outer router) comes first, then idempotency (a replay skips
    // everything after it), then validation, then the guarded start.
    .post(
      '/:id/start',
      createIdempotencyMiddleware(db),
      validateRequest({ body: startMatchBodySchema }),
      async (c) => {
        const input = startMatchBodySchema.parse(await c.req.json());
        try {
          const result = await startMatch(db, c.req.param('id'), input);
          if (!result.ok) return c.json(result.body, result.status);
          return c.json(result.value, 200);
        } catch (err) {
          // Locks not free in time: nothing changed. The error handler answers 503 SERVER_BUSY. The idempotency
          // middleware stores only answers below 500, so this one is not kept and the phone retries with the same
          // request id.
          if (err instanceof MatchBusyError) c.header('Retry-After', '1');
          throw err;
        }
      },
    )
    // SCO-005 / LIV-003: one tap. Same order as the start: session, idempotency, validation, mutation.
    .post(
      '/:id/tap',
      createIdempotencyMiddleware(db),
      validateRequest({ body: tapBodySchema }),
      async (c) => {
        const input = tapBodySchema.parse(await c.req.json());
        try {
          const result = await applyTap(db, c.req.param('id'), input);
          if (!result.ok) return c.json(result.body, result.status);
          return c.json({ tap: result.value }, 200);
        } catch (err) {
          if (err instanceof MatchBusyError) c.header('Retry-After', '1');
          throw err;
        }
      },
    );
}
