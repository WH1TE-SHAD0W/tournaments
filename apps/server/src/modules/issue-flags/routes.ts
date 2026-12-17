import type { Context } from 'hono';
import { Hono } from 'hono';
import { z } from 'zod';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import { validateRequest } from '../../lib/validator.js';
import { createIdempotencyMiddleware } from '../idempotency/service.js';
import { getClientIp } from '../rate-limit/service.js';
import { DEVICE_ID_HEADER, deviceIdSchema } from '../scoring/device-id.js';
import { listOpenFlags, raiseFlagBodySchema, raiseFlag, resolveFlag } from './service.js';

const flagIdParamSchema = z.object({ id: z.string().uuid() });

async function readJson(c: Context): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    throw new AppError(400, ERROR_CODES.VALIDATION_ERROR);
  }
}

/**
 * `POST /:id/flag` for the referee (SCO-010). Mounted by the scoring routes behind the referee PIN
 * session middleware; it has no auth of its own.
 */
export function createRefereeFlagRoutes(db: Db) {
  return new Hono().post('/:id/flag', createIdempotencyMiddleware(db), validateRequest({ body: raiseFlagBodySchema }), async (c) => {
    const input = raiseFlagBodySchema.parse(await readJson(c));
    const device = deviceIdSchema.safeParse(c.req.header(DEVICE_ID_HEADER));
    const phoneKey = device.success ? `d:${device.data}` : `ip:${getClientIp(c)}`;
    c.header('Cache-Control', 'no-store');
    return c.json(await raiseFlag(db, c.req.param('id'), input, phoneKey), 201);
  });
}

/**
 * Admin flag routes (TAB-006 item 2). Mounted only under `/api/admin` (app.ts), whose admin middleware
 * guards every route; no auth layer of its own.
 */
export function createIssueFlagAdminRoutes(db: Db) {
  const idempotency = createIdempotencyMiddleware(db);
  return new Hono()
    .get('/', async (c) => {
      c.header('Cache-Control', 'no-store');
      return c.json({ flags: await listOpenFlags(db) });
    })
    .post('/:id/resolve', idempotency, async (c) => {
      const parsed = flagIdParamSchema.safeParse({ id: c.req.param('id') });
      if (!parsed.success) throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'id');
      const actor = (c.get('user' as never) as { email?: string } | undefined)?.email ?? 'admin';
      c.header('Cache-Control', 'no-store');
      return c.json(await resolveFlag(db, parsed.data.id, actor));
    });
}
