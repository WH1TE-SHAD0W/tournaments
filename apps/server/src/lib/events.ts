import { eq, sql } from 'drizzle-orm';
import type { LiveEvent } from '../modules/live/types.js';
import { tables } from '../modules/tables/schema.js';
import type { Db } from './db.js';
import { AppError, ERROR_CODES } from './errors.js';

export type DbTransaction = Parameters<Parameters<Db['transaction']>[0]>[0];
export type DbExecutor = Db | DbTransaction;

export type LiveEventInput =
  | {
      kind: 'score';
      table?: string;
      seq?: number;
      match: string;
      sets: [number, number];
      points: [number, number];
      server: 'A' | 'B';
      setIndex: number;
      timeoutEndsAt: string | null;
    }
  | {
      kind: 'refresh';
      table?: string;
      seq?: number;
      what: 'match' | 'queue' | 'table' | 'standings' | 'bracket' | 'stage';
    };

const MAX_PG_NOTIFY_BYTES = 8000;

/**
 * Returns the PostgreSQL NOTIFY/LISTEN channel name for a table (LIV-004 AC1).
 */
export function getTableChannel(tableId: string): string {
  return `table_${tableId}`;
}

function buildLiveEvent(tournament: string, table: string, seq: number, event: LiveEventInput): LiveEvent {
  if (event.kind === 'score') {
    return {
      kind: 'score',
      tournament,
      table,
      seq,
      match: event.match,
      sets: event.sets,
      points: event.points,
      server: event.server,
      setIndex: event.setIndex,
      timeoutEndsAt: event.timeoutEndsAt,
    };
  }

  return {
    kind: 'refresh',
    tournament,
    table,
    seq,
    what: event.what,
  };
}

/**
 * Atomically increments the table's event sequence and emits `pg_notify`
 * on `table_<id>` within the caller's Postgres transaction (LIV-001).
 *
 * If the caller's transaction rolls back, both the sequence increment and
 * the notification are discarded by Postgres.
 */
export async function emit(
  tx: DbExecutor,
  table: string,
  event: LiveEventInput,
): Promise<LiveEvent> {
  if (!table || table.trim() === '') {
    throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'table');
  }

  if (event.table !== undefined && event.table !== table) {
    throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'table');
  }

  const updated = await tx
    .update(tables)
    .set({
      eventSeq: sql`${tables.eventSeq} + 1`,
    })
    .where(eq(tables.id, table))
    .returning({ eventSeq: tables.eventSeq, tournamentId: tables.tournamentId });

  if (updated.length === 0) {
    throw new AppError(404, ERROR_CODES.NOT_FOUND, 'table');
  }

  const nextSeq = updated[0].eventSeq;
  // LIV-002 item 5: every event names its tournament, read in the same UPDATE as the sequence number.
  const liveEvent = buildLiveEvent(updated[0].tournamentId, table, nextSeq, event);
  const payload = JSON.stringify(liveEvent);

  if (Buffer.byteLength(payload, 'utf8') >= MAX_PG_NOTIFY_BYTES) {
    throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'event');
  }

  const channel = getTableChannel(table);
  await tx.execute(sql`SELECT pg_notify(${channel}, ${payload})`);

  return liveEvent;
}

/**
 * LIV-011 item 1: the NOTIFY channel of a tournament's servings, named like the table channels. Postgres cuts a
 * channel name at 63 bytes; the hub accepts tournament ids of at most 56 characters for it.
 */
export function getBuffetChannel(tournamentId: string): string {
  return `buffet_${tournamentId}`;
}

/** What a buffet NOTIFY carries (LIV-011 item 1). It stays on the server: the hub sends only `latestServingAt` on. */
export interface ServingNotice {
  player: string;
  latestServingAt: string | null;
}

/**
 * LIV-011 item 1: tells the instances that a player's latest serving changed (a confirm, BUF-005, or an undo,
 * BUF-006), in the caller's transaction, so a rollback sends nothing. `latestServingAt` is the time of the player's
 * latest serving after the write, or null.
 */
export async function emitServing(tx: DbExecutor, tournamentId: string, notice: ServingNotice): Promise<void> {
  const payload = JSON.stringify({ player: notice.player, latestServingAt: notice.latestServingAt });
  await tx.execute(sql`SELECT pg_notify(${getBuffetChannel(tournamentId)}, ${payload})`);
}

export const events = {
  emit,
  emitServing,
};
