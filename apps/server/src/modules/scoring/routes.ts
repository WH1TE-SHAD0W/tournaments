import { Hono } from 'hono';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import { validateRequest } from '../../lib/validator.js';
import { createIdempotencyMiddleware } from '../idempotency/service.js';
import { DEVICE_ID_HEADER, deviceIdSchema, applyTap, confirmSetBodySchema, confirmSetForMatch, listRefereeMatches, MatchBusyError, startMatch, startMatchBodySchema, tapBodySchema } from './service.js';

/**
 * Referee match routes (SCO-002). Mounted behind the referee PIN session middleware by
 * `createRefereeAuthRoutes`; every route here is a read, so none needs a request id.
 */
export function createRefereeMatchRoutes(db: Db) {
  // One place for the request-id middleware: when the idempotency service can store the reply inside the
  // mutation's transaction (#705), switch these routes by changing this one line.
  const idempotent = createIdempotencyMiddleware(db);
  return new Hono()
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
      idempotent,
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
      idempotent,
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
    )
    // SCO-006 AC2: confirm a finished set. Same order and the same busy handling as the tap.
    .post(
      '/:id/confirm-set',
      idempotent,
      validateRequest({ body: confirmSetBodySchema }),
      async (c) => {
        const input = confirmSetBodySchema.parse(await c.req.json());
        try {
          const result = await confirmSetForMatch(db, c.req.param('id'), input);
          if (!result.ok) return c.json(result.body, result.status);
          return c.json({ confirm: result.value }, 200);
        } catch (err) {
          if (err instanceof MatchBusyError) c.header('Retry-After', '1');
          throw err;
        }
      },
    );
}
