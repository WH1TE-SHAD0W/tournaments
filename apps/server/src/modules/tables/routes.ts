import type { Context, Next } from 'hono';
import { Hono } from 'hono';
import type { Db } from '../../lib/db.js';
import { tablesService } from './service.js';
import { createTableSchema, queueChangeSchema, updateTableSchema } from './validation.js';
import { QueueChangeRefusedError, changeQueue } from './queue-service.js';
import { createIdempotencyMiddleware } from '../idempotency/service.js';
import { validateRequest } from '../../lib/validator.js';

export function createTablesRoutes(db: Db, adminAuthMiddleware: (c: Context, next: Next) => Promise<Response | void>) {
  const idempotency = createIdempotencyMiddleware(db);
  const app = new Hono();

  // Public list tables
  app.get('/', async (c) => {
    const tournamentId = c.req.query('tournamentId') || 'current';
    const list = await tablesService.listTables(db, tournamentId);
    return c.json(list);
  });

  // Admin create table
  app.post(
    '/',
    adminAuthMiddleware,
    idempotency,
    validateRequest({ body: createTableSchema }),
    async (c) => {
      const input = await c.req.json();
      const created = await tablesService.createTable(db, input);
      return c.json(created, 201);
    }
  );

  // Admin moves, reorders or swaps queued matches (TAB-004 AC1 to AC3)
  app.post(
    '/queue-changes',
    adminAuthMiddleware,
    idempotency,
    validateRequest({ body: queueChangeSchema }),
    async (c) => {
      const input = queueChangeSchema.parse(await c.req.json());
      const actor = (c.get('user' as never) as { email?: string } | undefined)?.email;
      try {
        const result = await changeQueue(db, input, actor);
        if (!result.ok) return c.json(result.body, result.status);
        return c.json(result.value);
      } catch (err) {
        if (err instanceof QueueChangeRefusedError) {
          return c.json({ code: err.code, reason: err.reason }, 409);
        }
        throw err;
      }
    }
  );

  // Admin update (relabel / status) table
  app.patch(
    '/:id',
    adminAuthMiddleware,
    idempotency,
    validateRequest({ body: updateTableSchema }),
    async (c) => {
      const id = c.req.param('id');
      const input = await c.req.json();
      const updated = await tablesService.updateTable(db, id, input);
      return c.json(updated);
    }
  );

  // Admin delete table
  app.delete(
    '/:id',
    adminAuthMiddleware,
    idempotency,
    async (c) => {
      const id = c.req.param('id');
      await tablesService.deleteTable(db, id);
      return c.json({ success: true });
    }
  );

  return app;
}
