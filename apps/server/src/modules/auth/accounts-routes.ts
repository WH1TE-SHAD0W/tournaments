import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { requirePlatformAdmin, type ConsoleEnv } from '../../lib/admin-middleware.js';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES, errorResponse } from '../../lib/errors.js';
import { createIdempotencyMiddleware } from '../idempotency/service.js';
import { decideAccount, listPendingAccounts } from './accounts-service.js';

const accountIdSchema = z.string().trim().min(1).max(200);

/**
 * `/api/admin/accounts` (ADM-010 items 2 to 4): the accounts waiting for approval, and approving or
 * rejecting one. Platform admins only; an organiser gets `403` (ADM-010 item 3). The session is
 * checked by the console middleware that mounts this router.
 */
export function createAccountRoutes(db: Db) {
  const idempotency = createIdempotencyMiddleware(db);

  const decide = (decision: 'approved' | 'rejected') =>
    async (c: Context<ConsoleEnv>) => {
      const id = accountIdSchema.safeParse(c.req.param('id'));
      if (!id.success) return errorResponse(c, 400, ERROR_CODES.VALIDATION_ERROR, 'id');
      try {
        const result = await decideAccount(db, { accountId: id.data, decision, adminEmail: c.get('user').email });
        return c.json(result, 200);
      } catch (err) {
        if (err instanceof AppError) return errorResponse(c, err.status, err.code, err.field);
        // the app's error handler answers the rest: 503 when the database moved (PLT-017 item 2), else a reported 500
        throw err;
      }
    };

  return new Hono<ConsoleEnv>()
    .use('*', requirePlatformAdmin(403))
    .use('*', async (c, next) => {
      await next();
      c.header('Cache-Control', 'no-store');
    })
    .get('/pending', async (c) => c.json({ accounts: await listPendingAccounts(db) }, 200))
    .post('/:id/approve', idempotency, decide('approved'))
    .post('/:id/reject', idempotency, decide('rejected'));
}
