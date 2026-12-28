import { and, eq, inArray, ne, sql, type SQL } from 'drizzle-orm';
import type { Db } from '../../lib/db.js';
import { errorClass, errorCode } from '../../lib/error-info.js';
import { createLogger, type Logger } from '../../lib/logger.js';
import { DELETED_TOKEN_HASH, players } from '../registration/schema.js';
import { tournaments } from '../tournament/schema.js';
import { playerDetections, registrySearches } from './schema.js';
import { forgetSearches } from './search-cache.js';
import { searchTerms } from './search-plan.js';

/**
 * The queue of the register checks (DET-001, DET-003 item 9): the rows of `player_detections` in state `waiting`. Whether the
 * whole queue waits (item 3) or is stopped until a person asks (item 5) is one row of its own in `registry_searches`, under a
 * key that no name can give. It belongs to no player, so it outlives a restart and every player who is deleted, renamed or
 * withdrawn. A wait goes by itself when its time is over, like every other row there.
 */
const QUEUE_ROW = '!queue';
/** The time of a stop: it has no end. */
const NEVER = new Date('9999-12-31T00:00:00Z');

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
 * Puts players in the queue. One that already waits is left as it is, so asking twice changes nothing (DET-005 item 4). What an
 * earlier check found stays until there is a new result (item 3).
 */
export async function enqueue(tx: Executor, playerIds: readonly string[], now: Date): Promise<number> {
  if (playerIds.length === 0) return 0;
  const queued = await tx
    .insert(playerDetections)
    // Sorted: every change of several rows locks them in one order.
    .values([...playerIds].sort().map((playerId) => ({ playerId, state: 'waiting' as const, nextAttemptAt: now })))
    .onConflictDoUpdate({
      target: playerDetections.playerId,
      set: { state: 'waiting', attempts: 0, nextAttemptAt: now },
      setWhere: ne(playerDetections.state, 'waiting'),
    })
    .returning({ playerId: playerDetections.playerId });
  if (queued.length > 0) await wakeWorker(tx);
  return queued.length;
}

/** Locks the rows in the order of their ids, which every change of several of them does, and gives their ids. */
async function lockDetections(tx: Executor, which: SQL | undefined): Promise<string[]> {
  const rows = await tx.select({ id: playerDetections.playerId }).from(playerDetections).where(which).orderBy(playerDetections.playerId).for('update');
  return rows.map((row) => row.id);
}

/** What a row was before it was put in the queue: a player taken out of it without a result is that again. */
const stateBefore = sql`(CASE
  WHEN jsonb_array_length(${playerDetections.people}) > 0 AND ${playerDetections.reason} IS NULL THEN 'found'
  WHEN ${playerDetections.reason} IS NOT NULL THEN 'manual_review'
  WHEN ${playerDetections.checkedAt} IS NOT NULL THEN 'none'
  ELSE 'unchecked' END)::detection_state`;

/** Takes waiting players out of the queue and keeps what was found (DET-011 item 5). Returns how many. Runs in a transaction. */
export async function unqueue(tx: Executor, which: SQL): Promise<number> {
  const ids = await lockDetections(tx, and(eq(playerDetections.state, 'waiting'), which));
  if (ids.length > 0) {
    await tx.update(playerDetections).set({ state: stateBefore, attempts: 0, nextAttemptAt: null }).where(inArray(playerDetections.playerId, ids));
  }
  return ids.length;
}

/**
 * Runs `work` so that its failure cannot harm the caller's transaction: a sign-up, an add, an import or an edit never fails
 * because of the check (DET-001 item 2). Only the error's code is logged; its message can hold the name.
 */
export async function withoutHarm(tx: Db, work: (inner: Db) => Promise<void>, logger: Pick<Logger, 'warn'>): Promise<void> {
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
 * player is checked again unless the check is off for the tournament or for them (DET-011 items 4 and 5). The searches of
 * the old name go too: once the player is deleted, nobody would know that they were about them (DET-009 item 6).
 */
export async function requeueRenamedPlayer(tx: Db, playerId: string, names: { from: string; to: string }, logger: Pick<Logger, 'warn'> = createLogger()): Promise<void> {
  await withoutHarm(
    tx,
    async (inner) => {
      const [row] = await inner
        .update(playerDetections)
        .set({
          state: 'unchecked',
          nextAttemptAt: null,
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
      const kept = new Set(searchTerms(names.to));
      await forgetSearches(inner, searchTerms(names.from).filter((term) => !kept.has(term)));
      if (row?.autoCheck !== false) await queueNewPlayers(inner, [playerId], logger);
    },
    logger,
  );
}

/** DET-009 item 6: nothing read from the register about a deleted player stays, and no search of their name either. */
export async function removeDetection(tx: Executor, player: { id: string; name: string }): Promise<void> {
  await tx.delete(playerDetections).where(eq(playerDetections.playerId, player.id));
  await forgetSearches(tx, searchTerms(player.name));
}

/** DET-009 item 5: with the event data go every detection of the tournament and the whole cache. */
export async function removeTournamentDetections(tx: Executor, tournamentId: string): Promise<void> {
  const own = tx.select({ id: players.id }).from(players).where(eq(players.tournamentId, tournamentId));
  const ids = await lockDetections(tx, inArray(playerDetections.playerId, own));
  if (ids.length > 0) await tx.delete(playerDetections).where(inArray(playerDetections.playerId, ids));
  await tx.delete(registrySearches).where(ne(registrySearches.word, QUEUE_ROW)); // that row is about nobody
}

export type QueueState = { state: 'idle' | 'running' | 'stopped' } | { state: 'waiting'; until: Date };

/** What the queue does now, for all tournaments together: there is one queue, as there is one register. */
export async function queueState(db: Executor, now: Date): Promise<QueueState> {
  const [row] = await db
    .select({
      waiting: sql<boolean>`EXISTS (SELECT 1 FROM ${playerDetections} WHERE ${playerDetections.state} = 'waiting')`,
      until: sql<string | null>`(SELECT ${registrySearches.expiresAt} FROM ${registrySearches} WHERE ${registrySearches.word} = ${QUEUE_ROW})`,
    })
    .from(sql`(SELECT 1) AS one`);
  if (!row?.waiting) return { state: 'idle' };
  const until = row.until === null ? null : new Date(row.until);
  if (!until || until <= now) return { state: 'running' };
  return until.getTime() === NEVER.getTime() ? { state: 'stopped' } : { state: 'waiting', until };
}

/** DET-003 items 3 and 5: the whole queue waits until then, or is stopped until a person asks. The later one counts. */
export async function holdQueue(db: Executor, until: Date | 'stopped', now: Date): Promise<void> {
  const expiresAt = until === 'stopped' ? NEVER : until;
  await db
    .insert(registrySearches)
    .values({ word: QUEUE_ROW, foundCount: 0, fetchedAt: now, expiresAt })
    .onConflictDoUpdate({ target: registrySearches.word, set: { fetchedAt: now, expiresAt: sql`greatest(${registrySearches.expiresAt}, excluded.expires_at)` } });
}

/**
 * DET-006 item 10: a stopped queue starts again and the worker looks at once. A wait after `429` or `5xx` is not cut short.
 */
export async function nudgeQueue(tx: Executor): Promise<void> {
  await tx.delete(registrySearches).where(and(eq(registrySearches.word, QUEUE_ROW), eq(registrySearches.expiresAt, NEVER)));
  await wakeWorker(tx, NUDGE);
}

/** The waiting players in the order they are served. The ones who may not be checked any more are taken out of the queue. */
export type WaitingPlayer = Awaited<ReturnType<typeof waitingPlayers>>[number];

export async function waitingPlayers(db: Db) {
  const rows = await db
    .select({
      id: players.id,
      tournamentId: players.tournamentId,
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
  if (refused.length > 0) await db.transaction((tx) => unqueue(tx as unknown as Db, inArray(playerDetections.playerId, refused)));
  return rows.filter((row) => row.ok);
}

