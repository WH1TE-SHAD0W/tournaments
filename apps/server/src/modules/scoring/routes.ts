import { Hono } from 'hono';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import { DEVICE_ID_HEADER, deviceIdSchema, listRefereeMatches } from './service.js';

/**
 * Referee match routes (SCO-002). Mounted behind the referee PIN session middleware by
 * `createRefereeAuthRoutes`; every route here is a read, so none needs a request id.
 */
export function createRefereeMatchRoutes(db: Db) {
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
    });
}
