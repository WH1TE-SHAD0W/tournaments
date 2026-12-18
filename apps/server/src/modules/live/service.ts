import { asc, eq, sql } from 'drizzle-orm';
import { events, type DbExecutor, type DbTransaction } from '../../lib/events.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import { tables } from '../tables/schema.js';
import type { LiveEvent } from './types.js';

// ADR 0011: other modules reach the live module through this file.
export { getTableSnapshot } from './snapshot.js';
export { readTablesSnapshot as getTablesSnapshot, readAdminTablesBoard as getAdminTablesBoard } from './tables-snapshot.js';
export { adminBoardSchema, adminTableSnapshotSchema, type AdminBoard, type AdminTableSnapshot } from './admin-board-schema.js';
export { publicTableSnapshotSchema, tableIdParamSchema, type PublicTableSnapshot } from './snapshot-schema.js';

export type RefreshEventWhat = Extract<LiveEvent, { kind: 'refresh' }>['what'];
export type RefreshEvent = Extract<LiveEvent, { kind: 'refresh' }>;

/**
 * Target table(s) for a refresh event:
 * - a single table id
 * - a list of affected table ids (deduplicated and sorted for deterministic lock order)
 * - `{ tournamentId }` to emit on every table belonging to that tournament
 */
export type RefreshTarget = string | readonly string[] | { tournamentId: string };

async function resolveTargetTableIds(tx: DbExecutor, target: RefreshTarget): Promise<string[]> {
  if (typeof target === 'string') {
    if (target.trim() === '') {
      throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'table');
    }
    return [target];
  }

  if (Array.isArray(target)) {
    const unique = new Set<string>();
    for (const id of target) {
      if (typeof id !== 'string' || id.trim() === '') {
        throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'table');
      }
      unique.add(id);
    }
    return Array.from(unique).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  }

  const { tournamentId } = target as { tournamentId: string };
  if (!tournamentId || tournamentId.trim() === '') {
    throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'tournamentId');
  }

  const rows = await tx
    .select({ id: tables.id })
    .from(tables)
    .where(eq(tables.tournamentId, tournamentId))
    .orderBy(asc(tables.id));

  return rows.map((row) => row.id);
}

async function emitRefreshForTarget(
  tx: DbExecutor,
  target: RefreshTarget,
  what: RefreshEventWhat,
): Promise<RefreshEvent[]> {
  const tableIds = await resolveTargetTableIds(tx, target);
  const emitted: RefreshEvent[] = [];

  for (const tableId of tableIds) {
    const event = await events.emit(tx, tableId, {
      kind: 'refresh',
      what,
    });
    emitted.push(event as RefreshEvent);
  }

  return emitted;
}

/**
 * Emits a `refresh` (`what: 'match'`) event on the table's channel when a match starts (LIV-002 AC2).
 */
export async function emitMatchStarted(tx: DbExecutor, tableId: string): Promise<RefreshEvent> {
  return (await events.emit(tx, tableId, {
    kind: 'refresh',
    what: 'match',
  })) as RefreshEvent;
}

/**
 * Emits a `refresh` (`what: 'match'`) event on the table's channel when a match finishes (LIV-002 AC2).
 */
export async function emitMatchFinished(tx: DbExecutor, tableId: string): Promise<RefreshEvent> {
  return (await events.emit(tx, tableId, {
    kind: 'refresh',
    what: 'match',
  })) as RefreshEvent;
}

/**
 * Emits a `refresh` (`what: 'queue'`) event on every affected table's channel (LIV-002 AC3).
 */
export async function emitQueueChanged(
  tx: DbExecutor,
  tableIds: string | readonly string[],
): Promise<RefreshEvent[]> {
  return emitRefreshForTarget(tx, tableIds, 'queue');
}

/**
 * Emits a `refresh` (`what: 'table'`) event on the table's channel when its status or label changes (LIV-002 AC2).
 */
export async function emitTableStatusChanged(
  tx: DbExecutor,
  tableId: string,
): Promise<RefreshEvent> {
  return (await events.emit(tx, tableId, {
    kind: 'refresh',
    what: 'table',
  })) as RefreshEvent;
}

/**
 * Emits a `refresh` (`what: 'stage'`) event to the target table(s) when a division stage changes (LIV-002 AC2).
 */
export async function emitStageChanged(
  tx: DbExecutor,
  target: RefreshTarget,
): Promise<RefreshEvent[]> {
  return emitRefreshForTarget(tx, target, 'stage');
}

/**
 * Emits a `refresh` (`what: 'standings'`) event to the target table(s) when group standings change (LIV-002 AC2).
 */
export async function emitStandingsChanged(
  tx: DbExecutor,
  target: RefreshTarget,
): Promise<RefreshEvent[]> {
  return emitRefreshForTarget(tx, target, 'standings');
}

/** The tournament a refresh target belongs to: given, or the tournament of its (first) table; null if none is found. */
async function targetTournamentId(tx: DbExecutor, target: RefreshTarget): Promise<string | null> {
  if (typeof target !== 'string' && !Array.isArray(target)) return (target as { tournamentId: string }).tournamentId || null;
  const first = typeof target === 'string' ? target : (target as readonly string[])[0];
  if (!first) return null;
  const [row] = await tx.select({ tournamentId: tables.tournamentId }).from(tables).where(eq(tables.id, first)).limit(1);
  return row?.tournamentId ?? null;
}

/**
 * Emits a `refresh` (`what: 'bracket'`) event to the target table(s) when playoff bracket data changes (LIV-002 AC2).
 *
 * BRK-005 items 1-2 (#422): before the event goes out, the decided bracket matches advance in the same transaction
 * (`advanceDecidedMatches` in playoffs/service.ts): the winner fills the next slot, a semi-final loser the third-place
 * match, and a match whose players are now known is dealt. Every way of ending a playoff match (finish, retirement,
 * walkover, a withdrawal's walkovers, a correction) already sends this event in its transaction after the final
 * status is written, so this is the one place that sees them all. With nothing to fill it writes nothing. The import
 * is dynamic because the playoffs module imports this one.
 */
export async function emitBracketChanged(
  tx: DbExecutor,
  target: RefreshTarget,
): Promise<RefreshEvent[]> {
  const tournamentId = await targetTournamentId(tx, target);
  if (tournamentId) {
    const { advanceDecidedMatches } = await import('../playoffs/service.js');
    await advanceDecidedMatches(tx as DbTransaction, tournamentId);
  }
  return emitRefreshForTarget(tx, target, 'bracket');
}

/**
 * Generic helper to emit a `refresh` event of kind `what` to the target table(s).
 */
export async function emitRefresh(
  tx: DbExecutor,
  target: RefreshTarget,
  what: RefreshEventWhat,
): Promise<RefreshEvent[]> {
  return emitRefreshForTarget(tx, target, what);
}

export const liveService = {
  emitMatchStarted,
  emitMatchFinished,
  emitQueueChanged,
  emitTableStatusChanged,
  emitStageChanged,
  emitStandingsChanged,
  emitBracketChanged,
  emitRefresh,
};

/** The database ends a table read that takes longer than this (a driver-side limit, not just a client timer). */
export const TABLE_READ_TIMEOUT_MS = 5000;

/** Every table with its tournament, for the hub's list of real channels (LIV-004 items 1 and 4). One cheap query, never per socket. */
export async function listLiveTables(db: DbExecutor, timeoutMs = TABLE_READ_TIMEOUT_MS): Promise<LiveTable[]> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('statement_timeout', ${String(timeoutMs)}, true)`);
    return tx.select({ id: tables.id, tournamentId: tables.tournamentId }).from(tables).orderBy(asc(tables.id));
  });
}

/** A table the hub listens on, with the tournament it belongs to (LIV-004 item 4). */
export interface LiveTable {
  id: string;
  tournamentId: string;
}

/** Ids of every table, for the hub's list of real channels (LIV-004). One cheap query, never per socket. */
export async function listTableIds(db: DbExecutor, timeoutMs = TABLE_READ_TIMEOUT_MS): Promise<string[]> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('statement_timeout', ${String(timeoutMs)}, true)`);
    const rows = await tx.select({ id: tables.id }).from(tables).orderBy(asc(tables.id));
    return rows.map((r) => r.id);
  });
}
