import { and, asc, eq, isNotNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import { liveMatchStates } from './live-schema.js';
import { games, matches, type Match } from './schema.js';

/**
 * Optimistic locking of a match by its version (PLT-001 AC3).
 *
 * Every match mutation carries the version the client last saw. The change and the increase of the
 * version happen in ONE guarded UPDATE (`WHERE id = $1 AND version = $2`), so two concurrent writers
 * holding the same version can never both succeed: Postgres row-locks the row, the second UPDATE
 * re-checks the version after the first commits and matches nothing.
 */

/** `matches.version` is a 32-bit integer column that starts at 1. */
export const MAX_MATCH_VERSION = 2147483647;

/** The version in a request body. Strict: no strings, no decimals, no zero. A missing one is a 400. */
export const matchVersionSchema = z.number().int().min(1).max(MAX_MATCH_VERSION);

/** Body fragment `{ version }` for every match endpoint; extend it with the endpoint's own fields. */
export const matchVersionBodySchema = z.object({ version: matchVersionSchema });

/** Extend `matchVersionBodySchema` with an endpoint's own fields: `withMatchVersion({ pin: z.string() })`. */
export function withMatchVersion<T extends z.ZodRawShape>(shape: T) {
  return matchVersionBodySchema.extend(shape);
}

/** SQL fragment that raises the version by one; use it in every UPDATE of `matches` (also system ones). */
export const nextMatchVersion = sql`${matches.version} + 1`;

/**
 * What a referee's phone may recover from after a 409. Fields and why:
 * - id, version: the version to retry with.
 * - stage, round, status, bestOf: what the match is and whether it is still playable.
 * - tableId, queuePosition: where it is now (a reassignment is a likely cause of the conflict).
 * - playerAId, playerBId, winnerId: which side is which (opaque ids; names come from the public views).
 * - refereeName: the typed name saved on the match (a referee has no record; it is not personal data of a player).
 * - locked: only whether a lock is held and unexpired. The holder's device id is never exposed.
 * - live: the set, points, first server, timeout end and last tap sequence, so the phone re-renders the score.
 * - games: the finished sets only (no point history, ADR 0006).
 * Never included: player age, sex, contact, any token hash, lockDeviceId, undoHistory (it holds the other
 * device's taps), timestamps.
 */
export interface RefereeMatchState {
  id: string;
  version: number;
  stage: Match['stage'];
  round: number;
  status: Match['status'];
  bestOf: number;
  tableId: string | null;
  queuePosition: number | null;
  playerAId: string | null;
  playerBId: string | null;
  winnerId: string | null;
  refereeName: string | null;
  locked: boolean;
  live: {
    currentSet: number;
    pointsA: number;
    pointsB: number;
    firstServer: 'A' | 'B';
    timeoutEnd: string | null;
    lastTapSeq: number;
  } | null;
  games: { index: number; pointsA: number; pointsB: number }[];
}

export interface StaleMatchVersionBody {
  code: typeof ERROR_CODES.STALE_VERSION;
  match: RefereeMatchState;
}

/** Thrown inside the caller's transaction to roll it back; `runMatchMutation` turns it into a result. */
export class StaleMatchVersionError extends Error {
  constructor(readonly matchId: string) {
    super(ERROR_CODES.STALE_VERSION);
    this.name = 'StaleMatchVersionError';
  }
}

/** Read the referee-safe current state of a match, or `null` when it does not exist. */
export async function readRefereeMatchState(db: Db, matchId: string): Promise<RefereeMatchState | null> {
  const [m] = await db.select().from(matches).where(eq(matches.id, matchId)).limit(1);
  if (!m) return null;
  const [live] = await db.select().from(liveMatchStates).where(eq(liveMatchStates.matchId, matchId)).limit(1);
  const finished = await db
    .select()
    .from(games)
    .where(and(eq(games.matchId, matchId), isNotNull(games.endedAt)))
    .orderBy(asc(games.index));
  return {
    id: m.id,
    version: m.version,
    stage: m.stage,
    round: m.round,
    status: m.status,
    bestOf: m.bestOf,
    tableId: m.tableId,
    queuePosition: m.queuePosition,
    playerAId: m.playerAId,
    playerBId: m.playerBId,
    winnerId: m.winnerId,
    refereeName: m.refereeName,
    locked: m.lockExpiry !== null && m.lockExpiry.getTime() > Date.now(),
    live: live
      ? {
          currentSet: live.currentSet,
          pointsA: live.pointsA,
          pointsB: live.pointsB,
          firstServer: live.firstServer,
          timeoutEnd: live.timeoutEnd ? live.timeoutEnd.toISOString() : null,
          lastTapSeq: live.lastTapSeq,
        }
      : null,
    games: finished.map((g) => ({ index: g.index, pointsA: g.pointsA, pointsB: g.pointsB })),
  };
}

type MatchChanges = Partial<
  Omit<Match, 'id' | 'version' | 'createdAt' | 'updatedAt'>
>;

/**
 * The guarded UPDATE. Run it inside the caller's transaction with the transaction handle.
 * Applies `changes`, raises the version by one and stamps `updatedAt` in a single statement and returns
 * the new row. Throws `StaleMatchVersionError` when the version no longer matches, `AppError` 404 when
 * the match does not exist. Pass `extraWhere` for a state guard of the caller (it is ANDed in).
 */
export async function updateMatchGuarded(
  tx: Db,
  matchId: string,
  expectedVersion: number,
  changes: MatchChanges,
): Promise<Match> {
  const [row] = await tx
    .update(matches)
    .set({ ...changes, version: nextMatchVersion, updatedAt: new Date() })
    .where(and(eq(matches.id, matchId), eq(matches.version, expectedVersion)))
    .returning();
  if (row) return row;

  const [exists] = await tx.select({ id: matches.id }).from(matches).where(eq(matches.id, matchId)).limit(1);
  if (!exists) throw new AppError(404, ERROR_CODES.NOT_FOUND);
  throw new StaleMatchVersionError(matchId);
}

export type MatchMutationResult<T> =
  | { ok: true; value: T }
  | { ok: false; status: 409; body: StaleMatchVersionBody };

/**
 * Run a match mutation in one transaction. `mutate` receives the transaction handle and must call
 * `updateMatchGuarded` (or a service that does) first. On a stale version everything the callback wrote
 * is rolled back and the result carries the 409 body with the committed current state.
 */
export async function runMatchMutation<T>(
  db: Db,
  mutate: (tx: Db) => Promise<T>,
): Promise<MatchMutationResult<T>> {
  try {
    const value = await db.transaction((tx) => mutate(tx as unknown as Db));
    return { ok: true, value };
  } catch (err) {
    if (err instanceof StaleMatchVersionError) {
      const match = await readRefereeMatchState(db, err.matchId);
      if (!match) throw new AppError(404, ERROR_CODES.NOT_FOUND);
      return { ok: false, status: 409, body: { code: ERROR_CODES.STALE_VERSION, match } };
    }
    throw err;
  }
}
