import { and, asc, eq, isNotNull, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES, type ErrorCode } from '../../lib/errors.js';
import type { DbTransaction } from '../../lib/events.js';
import type { IdempotencyService } from '../idempotency/service.js';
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
 * - locked: only whether a lock is held and unexpired. The holder's device id is never exposed.
 * - live: the set, points, first server, timeout end and last tap sequence, so the phone re-renders the score.
 * - games: the finished sets only (no point history, ADR 0006).
 * Never included: player age, sex, contact, any token hash, lockDeviceId, undoHistory (it holds the other
 * device's taps), timestamps, refereeName (the 409 body is stored by the idempotency table and no
 * requirement asks for the name there).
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
  /** SCO-015: the player on the referee's left at the start; null before the start or for an older match (read as 'A'). */
  startLeft: 'A' | 'B' | null;
  locked: boolean;
  live: {
    currentSet: number;
    pointsA: number;
    pointsB: number;
    firstServer: 'A' | 'B';
    timeoutEnd: string | null;
    /** SCO-009 item 1: whose timeout runs; null when none does. */
    timeoutPlayer: 'A' | 'B' | null;
    lastTapSeq: number;
  } | null;
  games: { index: number; pointsA: number; pointsB: number }[];
}

export interface MatchConflictBody {
  code: ErrorCode;
  match: RefereeMatchState;
}

/**
 * A 409 on one match: a stale version (STALE_VERSION), another device holds the lock (MATCH_LOCKED),
 * an out-of-order tap, and so on. It is an AppError, so a route that does not use `runMatchMutation`
 * still answers 409 with the code (without the state). `runMatchMutation` answers with the current state.
 */
export class MatchConflictError extends AppError {
  constructor(readonly matchId: string, code: ErrorCode = ERROR_CODES.STALE_VERSION) {
    super(409, code);
    this.name = 'MatchConflictError';
  }
}

/** Read the referee-safe current state of a match, or `null` when it does not exist. */
export async function readRefereeMatchStateIn(db: Db | DbTransaction, matchId: string): Promise<RefereeMatchState | null> {
  // The lock state is decided by the database's clock, the same one the takeover and the lock expiry use (SCO-004 AC1).
  const [row] = await db
    .select({ m: matches, lockedNow: sql<boolean>`${matches.lockExpiry} > clock_timestamp()` })
    .from(matches)
    .where(eq(matches.id, matchId))
    .limit(1);
  if (!row) return null;
  const m = row.m;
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
    startLeft: m.startLeft ?? null,
    locked: row.lockedNow === true,
    live: live
      ? {
          currentSet: live.currentSet,
          pointsA: live.pointsA,
          pointsB: live.pointsB,
          firstServer: live.firstServer,
          timeoutEnd: live.timeoutEnd ? live.timeoutEnd.toISOString() : null,
          timeoutPlayer: live.timeoutEnd ? (live.timeoutPlayer ?? null) : null,
          lastTapSeq: live.lastTapSeq,
        }
      : null,
    games: finished.map((g) => ({ index: g.index, pointsA: g.pointsA, pointsB: g.pointsB })),
  };
}

/** Read the state as ONE snapshot (repeatable read, read only), so match, live state and sets agree. */
export async function readRefereeMatchState(db: Db, matchId: string): Promise<RefereeMatchState | null> {
  return db.transaction((tx) => readRefereeMatchStateIn(tx as unknown as Db, matchId), {
    isolationLevel: 'repeatable read',
    accessMode: 'read only',
  });
}

type MatchChanges = Partial<Omit<Match, 'id' | 'version' | 'createdAt' | 'updatedAt' | 'lockExpiry'>> & {
  /** A date, or an SQL expression such as `lockExpirySql()` (the database's clock). */
  lockExpiry?: Date | SQL | null;
};

/**
 * The guarded UPDATE. Run it inside the caller's transaction (`DbTransaction`; a bare `db` does not
 * type-check, because a guard outside a transaction would not roll back the caller's other writes).
 * Applies `changes`, raises the version by one and stamps `updatedAt` in a single statement and returns
 * the new row. Throws `MatchConflictError` (409 STALE_VERSION) when the version no longer matches and
 * AppError 404 when the match does not exist.
 *
 * Order of checks in a mutation: check the lock first (MATCH_LOCKED / takeover), then the version here.
 * Call the guard ONCE per match per callback: the first call raises the version, so a second call with
 * the same expected version conflicts with itself.
 */
export async function updateMatchGuarded(
  tx: DbTransaction,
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
  throw new MatchConflictError(matchId, ERROR_CODES.STALE_VERSION);
}

export type MatchMutationResult<T> =
  | { ok: true; value: T }
  | { ok: false; status: 409; body: MatchConflictBody };

/**
 * Run a match mutation in one transaction. `mutate` receives the transaction handle and must call
 * `updateMatchGuarded` (or a service that does). On any `MatchConflictError` everything the callback
 * wrote is rolled back and the result carries the 409 body: the conflict's code and the committed current state.
 */
export async function runMatchMutation<T>(
  db: Db,
  mutate: (tx: DbTransaction) => Promise<T>,
): Promise<MatchMutationResult<T>> {
  try {
    const value = await db.transaction((tx) => mutate(tx));
    return { ok: true, value };
  } catch (err) {
    if (err instanceof MatchConflictError) {
      const match = await readRefereeMatchState(db, err.matchId);
      if (!match) throw new AppError(404, ERROR_CODES.NOT_FOUND);
      return { ok: false, status: 409, body: { code: err.code, match } };
    }
    throw err;
  }
}

/** Where a mutation's reply is stored: the request's idempotency service, its request id and its route (PLT-001 AC2). */
export interface StoredReplyScope {
  service: IdempotencyService;
  requestId: string;
  route: string;
}

/**
 * `runMatchMutation`, but the reply is stored INSIDE the mutation's transaction (LIV-003 AC3, PLT-001 AC2, #362): the
 * stored answer and the change commit together, so a repeat of the request id never finds a change without its answer.
 * A conflict is an answer too: it is stored as the 409 with the committed state. `mutate` must therefore raise its
 * conflicts before its first write, because a conflict keeps what was written before it. Any other error rolls
 * everything back and stores nothing, so the phone can retry with the same request id.
 */
export async function runStoredMatchMutation<T>(
  db: Db,
  scope: StoredReplyScope,
  mutate: (tx: DbTransaction) => Promise<T>,
): Promise<MatchMutationResult<T>> {
  return db.transaction(async (tx) => {
    const txDb = tx as unknown as Db;
    const answer = await scope.service.checkAndStore(
      scope.requestId,
      scope.route,
      async () => {
        try {
          return { status: 200, body: await mutate(tx) };
        } catch (err) {
          if (!(err instanceof MatchConflictError)) throw err;
          const match = await readRefereeMatchStateIn(txDb, err.matchId);
          if (!match) throw new AppError(404, ERROR_CODES.NOT_FOUND);
          return { status: 409, body: { code: err.code, match } satisfies MatchConflictBody };
        }
      },
      txDb,
    );
    if (answer.status === 409) return { ok: false, status: 409, body: answer.body as MatchConflictBody };
    return { ok: true, value: answer.body as T };
  });
}
