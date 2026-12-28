import { and, eq, inArray, isNull, max, ne, sql, type SQL } from 'drizzle-orm';
import type { Db } from '../../lib/db.js';
import { errorClass, errorCode } from '../../lib/error-info.js';
import { createLogger, type Logger } from '../../lib/logger.js';
import { DELETED_TOKEN_HASH, players } from '../registration/schema.js';
import { tournaments } from '../tournament/schema.js';
import { playerDetections, registrySearches } from './schema.js';
import { forgetSearches } from './search-cache.js';

/**
 * The queue of the register checks (DET-001, DET-003 item 9). It is the rows of `player_detections` in state `waiting`; nothing
 * about it is kept in memory only, so a restart loses nothing:
 * - `next_attempt_at` in the future, on any row, is a wait of the whole queue (DET-003 item 3): it is read from every
 *   row, so it also outlives the player whose search was refused;
 * - a waiting row without `next_attempt_at` is a stop of the whole queue, until a person asks again (item 5).
 */

/** The channel that wakes the worker, whichever server it runs on. Its messages carry no data. */
export const DETECTION_CHANNEL = 'detection_queue';

/** Anything that runs queries: the pool or a transaction. */
type Executor = Pick<Db, 'select' | 'insert' | 'update' | 'delete' | 'execute'>;

/** The message of "Spustiť teraz": the pause that is running is cut to its shortest. */
export const NUDGE = 'now';

async function wakeWorker(db: Executor, message = ''): Promise<void> {
  await db.execute(sql`SELECT pg_notify(${DETECTION_CHANNEL}, ${message})`);
}

/** Players whose names may be sent: not withdrawn and not deleted (DET-001 Default). */
const checkable = and(ne(players.status, 'withdrawn'), ne(players.personalTokenHash, DELETED_TOKEN_HASH));

/**
 * Puts players in the queue. One that already waits is left as it is, so asking twice changes nothing (DET-005 item 4). A wait
 * of the queue that a row carries is kept. What an earlier check found stays until there is a new result (item 3).
 */
async function enqueue(tx: Executor, playerIds: readonly string[], now: Date): Promise<number> {
  if (playerIds.length === 0) return 0;
  const queued = await tx
    .insert(playerDetections)
    .values(playerIds.map((playerId) => ({ playerId, state: 'waiting' as const, nextAttemptAt: now })))
    .onConflictDoUpdate({
      target: playerDetections.playerId,
      set: { state: 'waiting', attempts: 0, nextAttemptAt: sql`greatest(${playerDetections.nextAttemptAt}, excluded.next_attempt_at)` },
      setWhere: ne(playerDetections.state, 'waiting'),
    })
    .returning({ playerId: playerDetections.playerId });
  if (queued.length > 0) await wakeWorker(tx);
  return queued.length;
}

/** A wait of the whole queue stays on the row when the row leaves the queue; a time that has come means nothing any more. */
export const keepWait = (now: Date) =>
  sql`CASE WHEN ${playerDetections.nextAttemptAt} > ${now.toISOString()}::timestamptz THEN ${playerDetections.nextAttemptAt} END`;

/** What a row was before it was put in the queue: a player taken out of it without a result is that again. */
const stateBefore = sql`(CASE
  WHEN jsonb_array_length(${playerDetections.people}) > 0 AND ${playerDetections.reason} IS NULL THEN 'found'
  WHEN ${playerDetections.reason} IS NOT NULL THEN 'manual_review'
  WHEN ${playerDetections.checkedAt} IS NOT NULL THEN 'none'
  ELSE 'unchecked' END)::detection_state`;

/** Takes waiting players out of the queue and keeps what was found (DET-011 item 5). Returns how many. */
export async function unqueue(tx: Executor, which: SQL, now: Date = new Date()): Promise<number> {
  const rows = await tx
    .update(playerDetections)
    .set({
      state: stateBefore,
      attempts: 0,
      nextAttemptAt: keepWait(now),
    })
    .where(and(eq(playerDetections.state, 'waiting'), which))
    .returning({ playerId: playerDetections.playerId });
  return rows.length;
}

/**
 * Runs `work` so that its failure cannot harm the caller's transaction: a sign-up, an add, an import or an edit never fails
 * because of the check (DET-001 item 2). Only the error's code is logged; its message can hold the name.
 */
async function withoutHarm(tx: Db, work: (inner: Db) => Promise<void>, logger: Pick<Logger, 'warn'>): Promise<void> {
  try {
    await tx.transaction((inner) => work(inner as unknown as Db));
  } catch (err) {
    logger.warn('detection queue failed', { code: errorCode(err) ?? errorClass(err) });
  }
}

/** DET-001 item 1: new players are queued by themselves, in the transaction that stores them, while the check is on. */
export async function queueNewPlayers(tx: Db, playerIds: readonly string[], logger: Pick<Logger, 'warn'> = createLogger()): Promise<void> {
  if (playerIds.length === 0) return;
  await withoutHarm(
    tx,
    async (inner) => {
      const on = await inner
        .select({ id: players.id })
        .from(players)
        .innerJoin(tournaments, eq(tournaments.id, players.tournamentId))
        .where(and(inArray(players.id, [...playerIds]), eq(tournaments.detectionOn, true), checkable));
      await enqueue(inner, on.map((p) => p.id), new Date());
    },
    logger,
  );
}

/**
 * DET-001 item 1, DET-008 item 5: a new name makes everything found for the old one worthless, the decision included. The
 * player is checked again unless the check is off for the tournament or for them (DET-011 items 4 and 5).
 */
export async function requeueRenamedPlayer(tx: Db, playerId: string, logger: Pick<Logger, 'warn'> = createLogger()): Promise<void> {
  await withoutHarm(
    tx,
    async (inner) => {
      const [row] = await inner
        .update(playerDetections)
        .set({
          // A player who waits keeps waiting, with the wait or the stop of the queue that their row may carry.
          state: sql`(CASE WHEN ${playerDetections.state} = 'waiting' THEN 'waiting' ELSE 'unchecked' END)::detection_state`,
          reason: null,
          people: [],
          foundCount: 0,
          decision: null,
          decidedNumbers: [],
          decidedAt: null,
          checkedAt: null,
          attempts: 0,
          licenceUntil: null,
          licenceActive: null,
        })
        .where(eq(playerDetections.playerId, playerId))
        .returning({ autoCheck: playerDetections.autoCheck });
      if (row?.autoCheck !== false) await queueNewPlayers(inner, [playerId], logger);
    },
    logger,
  );
}

/** DET-009 item 6: nothing read from the register about a deleted player stays, and no search of their name either. */
export async function removeDetection(tx: Executor, player: { id: string; name: string }): Promise<void> {
  await tx.delete(playerDetections).where(eq(playerDetections.playerId, player.id));
  await forgetSearches(tx, player.name);
}

/** DET-009 item 5: with the event data go every detection of the tournament and the whole cache. */
export async function removeTournamentDetections(tx: Executor, tournamentId: string): Promise<void> {
  const own = tx.select({ id: players.id }).from(players).where(eq(players.tournamentId, tournamentId));
  await tx.delete(playerDetections).where(inArray(playerDetections.playerId, own));
  await tx.delete(registrySearches);
}

export type QueueState = { state: 'idle' | 'running' | 'stopped' } | { state: 'waiting'; until: Date };

/** What the queue does now, for all tournaments together: there is one queue, as there is one register. */
export async function queueState(db: Executor, now: Date): Promise<QueueState> {
  const [row] = await db
    .select({
      waiting: sql<number>`(count(*) FILTER (WHERE ${playerDetections.state} = 'waiting'))::int`,
      stopped: sql<number>`(count(*) FILTER (WHERE ${playerDetections.state} = 'waiting' AND ${playerDetections.nextAttemptAt} IS NULL))::int`,
      until: max(playerDetections.nextAttemptAt),
    })
    .from(playerDetections);
  if (!row || row.waiting === 0) return { state: 'idle' };
  if (row.stopped > 0) return { state: 'stopped' };
  return row.until && row.until > now ? { state: 'waiting', until: row.until } : { state: 'running' };
}

/** DET-003 item 5: nothing more is asked until a person says so. */
export async function stopQueue(db: Executor): Promise<void> {
  await db.update(playerDetections).set({ nextAttemptAt: null }).where(eq(playerDetections.state, 'waiting'));
}

/**
 * DET-006 item 10: a stopped queue starts again and the worker looks at once. A wait after `429` or `5xx` is not cut short: it
 * is on its own rows, which keep their time.
 */
export async function nudgeQueue(tx: Executor, now: Date = new Date()): Promise<void> {
  await tx
    .update(playerDetections)
    .set({ nextAttemptAt: now })
    .where(and(eq(playerDetections.state, 'waiting'), isNull(playerDetections.nextAttemptAt)));
  await wakeWorker(tx, NUDGE);
}

/** The waiting players in the order they are served, and the ones who may not be checked any more are taken out. */
export type WaitingPlayer = Awaited<ReturnType<typeof waitingPlayers>>[number];

export async function waitingPlayers(db: Db) {
  const rows = await db
    .select({
      id: players.id,
      name: players.name,
      age: players.age,
      sex: players.sex,
      createdAt: players.createdAt,
      date: tournaments.date,
      attempts: playerDetections.attempts,
      ok: sql<boolean>`(${checkable} AND ${tournaments.detectionOn})`,
    })
    .from(playerDetections)
    .innerJoin(players, eq(players.id, playerDetections.playerId))
    .innerJoin(tournaments, eq(tournaments.id, players.tournamentId))
    .where(eq(playerDetections.state, 'waiting'))
    .orderBy(players.createdAt, players.id);
  const refused = rows.filter((row) => !row.ok).map((row) => row.id);
  if (refused.length > 0) await unqueue(db, inArray(playerDetections.playerId, refused));
  return rows.filter((row) => row.ok);
}

