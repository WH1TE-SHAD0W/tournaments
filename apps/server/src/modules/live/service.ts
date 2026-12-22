import { asc, eq, sql } from 'drizzle-orm';
import { events, type DbExecutor } from '../../lib/events.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import type { Db } from '../../lib/db.js';
import { findPlayerByPersonalToken } from '../registration/service.js';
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

/**
 * Emits a `refresh` (`what: 'bracket'`) event to the target table(s) when playoff bracket data changes (LIV-002 AC2).
 *
 * It only sends the event. Advancing the decided bracket matches (BRK-005, `advanceDecidedMatches` in
 * playoffs/service.ts) is the caller's step, taken in the same transaction before this event: the scoring end paths
 * (finish, retirement, walkover, a withdrawal's walkovers, a correction) and a duplicate merge do so (#903).
 */
export async function emitBracketChanged(
  tx: DbExecutor,
  target: RefreshTarget,
): Promise<RefreshEvent[]> {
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

/**
 * LIV-011 item 2: the id of the player a personal-link token belongs to in that tournament, for the hub's
 * `subscribe-player`; null for an unknown token, another tournament's, a deleted player's or a withdrawn one's. The
 * lookup is by the token's hash (REG-003); the token is never logged or kept.
 */
export async function findLivePlayer(db: Db, token: string, tournamentId: string): Promise<string | null> {
  const player = await findPlayerByPersonalToken(db, token, tournamentId);
  return player && player.status !== 'withdrawn' ? player.id : null;
}
