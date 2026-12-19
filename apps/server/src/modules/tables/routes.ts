import type { Context } from 'hono';
import { Hono } from 'hono';
import type { Db } from '../../lib/db.js';
import { tablesService } from './service.js';
import { confirmPendingSchema, createTableSchema, groupMoveSchema, queueChangeSchema, tableIdParamSchema, updateTableSchema } from './validation.js';
import { moveGroup, readBoardGroups } from './group-move.js';
import { QueueChangeRefusedError, changeQueue } from './queue-service.js';
import { answerInTransaction, createIdempotencyMiddleware } from '../idempotency/service.js';
import { validateRequest } from '../../lib/validator.js';
import { requireInTournament, routeTournamentId } from '../../lib/tournament-scope.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import { adminBoardSchema, getAdminTablesBoard } from '../live/service.js';

/** The signed-in admin, set by the admin middleware; the audit actor (ADM-005). */
function actorOf(c: Context): string | undefined {
  return (c.get('user' as never) as { email?: string } | undefined)?.email;
}

/** The JSON body; anything that is not JSON is a 400, never a 500. */
async function readJson(c: Context): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    throw new AppError(400, ERROR_CODES.VALIDATION_ERROR);
  }
}

/**
 * Tables router. It is mounted only under `/api/admin` (app.ts), whose admin middleware guards every
 * route here, including the list; the router has no auth layer of its own (auth runs once).
 */
export function createTablesRoutes(db: Db) {
  const idempotency = createIdempotencyMiddleware(db);
  const app = new Hono();

  // Admin list of tables
  app.get('/', async (c) => {
    // Under a tournament (ADM-011 item 3) its own tables only; the old mount keeps its `tournamentId` query.
    const tournamentId = routeTournamentId(c) ?? (c.req.query('tournamentId') || undefined);
    const list = await tablesService.listTables(db, tournamentId);
    return c.json(list);
  });

  // Control room board (TAB-006 AC1): every table with status, live match, queue and its sequence number.
  // Admin only (the admin middleware guards this router). Public names only; no referee, lock or contact data.
  // Each queued and live match also carries its `version` (#902), which a queue change (TAB-004) sends back; the
  // admin shape is checked here, so nothing beyond it is ever answered. Public routes keep the public snapshot.
  // Each table also lists its groups in the order it plays them (TAB-007 item 2).
  app.get('/board', async (c) => {
    const scope = routeTournamentId(c);
    const board = await getAdminTablesBoard(db, undefined, scope);
    const groupsByTable = await readBoardGroups(db, scope);
    return c.json(adminBoardSchema.parse({ tables: board.tables.map((t) => ({ ...t, groups: groupsByTable.get(t.id) ?? [] })) }));
  });

  // Tap-to-confirm (TAB-003 item 4): the refills and swaps waiting for the admin, with the version to confirm them.
  app.get('/pending-moves', async (c) => c.json(await tablesService.pendingMoves(db, { tournamentId: routeTournamentId(c) })));

  // The admin confirms the pending refills and swaps they saw; a list that changed since is 409 STALE_VERSION.
  app.post(
    '/pending-moves/confirm',
    idempotency,
    validateRequest({ body: confirmPendingSchema }),
    async (c) => {
      const input = confirmPendingSchema.parse(await readJson(c));
      return c.json(await tablesService.confirmPending(db, input.version, { tournamentId: routeTournamentId(c), actorWho: actorOf(c) }));
    }
  );

  // Admin create table (the server makes the id)
  app.post(
    '/',
    idempotency,
    validateRequest({ body: createTableSchema }),
    async (c) => {
      const input = createTableSchema.parse(await readJson(c));
      // A table is created in the route's tournament; a `tournamentId` in the body counts only on the old mount.
      const scope = routeTournamentId(c);
      // PLT-001 item 2 (#758): the table and the stored reply commit together.
      const out = await answerInTransaction(c, db, 201, (tx) => tablesService.createTable(tx, scope ? { ...input, tournamentId: scope } : input, actorOf(c)), (created) => created);
      return c.json(out.body, out.status);
    }
  );

  // Admin moves, reorders or swaps queued matches (TAB-004 AC1 to AC3)
  app.post(
    '/queue-changes',
    idempotency,
    validateRequest({ body: queueChangeSchema }),
    async (c) => {
      const input = queueChangeSchema.parse(await readJson(c));
      const actor = actorOf(c);
      try {
        const result = await changeQueue(db, input, actor, routeTournamentId(c));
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

  // Admin moves a whole group to another table before it has started (TAB-007 items 3 to 5)
  app.post(
    '/group-moves',
    idempotency,
    validateRequest({ body: groupMoveSchema }),
    async (c) => {
      const input = groupMoveSchema.parse(await readJson(c));
      try {
        return c.json(await moveGroup(db, input, actorOf(c), routeTournamentId(c)));
      } catch (err) {
        if (err instanceof QueueChangeRefusedError) return c.json({ code: err.code, reason: err.reason }, 409);
        throw err;
      }
    }
  );

  // Admin update (relabel / status) table
  app.patch(
    '/:id',
    // The id is checked before the idempotency middleware stores the path (a NUL cannot be stored).
    validateRequest({ param: tableIdParamSchema }),
    // ADM-011 item 4: another tournament's table is 404, as an unknown one.
    requireInTournament(db, 'table', 'id'),
    idempotency,
    validateRequest({ body: updateTableSchema }),
    async (c) => {
      const id = c.req.param('id');
      const input = updateTableSchema.parse(await readJson(c));
      const updated = await tablesService.updateTable(db, id, input, actorOf(c));
      return c.json(updated);
    }
  );

  // Admin delete table
  app.delete(
    '/:id',
    validateRequest({ param: tableIdParamSchema }),
    // ADM-011 item 4: another tournament's table is 404, as an unknown one.
    requireInTournament(db, 'table', 'id'),
    idempotency,
    async (c) => {
      const id = c.req.param('id');
      await tablesService.deleteTable(db, id, actorOf(c));
      return c.json({ success: true });
    }
  );

  return app;
}
