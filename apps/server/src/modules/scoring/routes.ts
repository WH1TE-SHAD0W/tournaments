import { Hono } from 'hono';
import { z } from 'zod';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import { listRefereeMatches } from './service.js';

const deviceIdSchema = z.string().trim().min(1).max(100);

/**
 * Referee match routes (SCO-002). Mounted behind the referee PIN session middleware by
 * `createRefereeAuthRoutes`; every route here is a read, so none needs a request id.
 */
export function createRefereeMatchRoutes(db: Db) {
  return new Hono().get('/', async (c) => {
    // The device id comes in a header (a GET has no body); it is only compared, never echoed.
    const raw = c.req.header('x-device-id');
    let deviceId: string | undefined;
    if (raw !== undefined) {
      const parsed = deviceIdSchema.safeParse(raw);
      if (!parsed.success) throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'deviceId');
      deviceId = parsed.data;
    }
    return c.json(await listRefereeMatches(db, { deviceId }));
  });
}
