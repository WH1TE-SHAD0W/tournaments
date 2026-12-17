import { eq, sql } from 'drizzle-orm';
import { walkoverResult } from '@tournaments/rules';
import { z } from 'zod';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import type { DbTransaction } from '../../lib/events.js';
import { auditService } from '../audit/service.js';
import { divisions } from '../divisions/schema.js';
import { emitBracketChanged, emitMatchFinished, emitQueueChanged, emitStandingsChanged } from '../live/service.js';
import { endMatchAtTable, lockTableQueues } from '../tables/service.js';
import { deviceIdSchema } from './device-id.js';
import { isLockTimeout } from './live-guard.js';
import { liveMatchStates } from './live-schema.js';
import { MatchConflictError, matchVersionSchema, runMatchMutation, updateMatchGuarded, type MatchMutationResult } from './match-version.js';
import { MatchBusyError, START_LOCK_TIMEOUT_MS } from './lock-constants.js';
import { games, matches } from './schema.js';

/**
 * Body of `POST /matches/:id/walkover` (SCO-010 item 1, PLT-001 AC1). The request id travels in the `x-request-id` header.
 * The referee's name is the typed one, as for start (SCO-003); the winner is the side, never a player id.
 */
export const walkoverBodySchema = z.object({
  version: matchVersionSchema,
  refereeName: z.string().trim().min(1).max(40),
  deviceId: deviceIdSchema,
  winner: z.enum(['A', 'B']),
});
export type WalkoverBody = z.infer<typeof walkoverBodySchema>;

/** The reply of a recorded walkover: no names and no ids (the idempotency table stores the reply). */
export interface WalkoverResult {
  /** The raised version (PLT-001 AC3). */
  version: number;
  status: 'walkover';
  winner: 'A' | 'B';
  /** Sets credited to each side: the sets needed for the winner (RUL-014 AC3, flagged default), none for the loser. */
  sets: [number, number];
}

/** What the core needs: the version the caller saw, the winner side, the audit actor and the optional referee name. */
export interface WalkoverCoreInput {
  version: number;
  winner: 'A' | 'B';
  /** The audit `who`, given by the caller (`referee: <name> (<device>)` from the route; another string from #292). */
  actor: string;
  /** Stored on the match when given (the referee who recorded it). Not overwritten when absent. */
  refereeName?: string;
}

/**
 * Records a walkover on a match that has not started (SCO-010 item 1, RUL-014 AC1, AC3). The CORE: it runs in the
 * caller's transaction and assumes the caller has already taken the tournament's queue lock (`lockTableQueues`),
 * before it locks the match row. #292 (a withdrawn player's matches) reuses it in its own transaction, so it
 * works for a match with no table and takes the actor from the caller.
 *
 * Checks, after the match row is locked (`FOR UPDATE`): the match exists (404); the version is the one sent
 * (409 STALE_VERSION); the status is `called` or `scheduled` (a match in play, finished, retired or cancelled is
 * 409 INVALID_STATE; a retirement is SCO-010 item 2, not this); both players are known and the division is at
 * `group_stage` or `playoffs` (as start, SCO-003); the best-of is 3, 5 or 7. A table that is out of service does
 * not block a walkover. A conflict is a `MatchConflictError`, so `runMatchMutation` rolls back and answers with the
 * current state.
 *
 * Writes: status `walkover`, the winner (`winnerId`), the referee's name when given, no lock holder (lock device and
 * expiry cleared), the version raised (one guarded UPDATE). No set rows and no points are stored: the result is the
 * flagged default of `walkoverResult` (sets needed, 0:0 each), which the public and admin readers compute. Any
 * leftover live state or set rows of the match are removed, so the stored result is exactly the flagged walkover.
 *
 * Then, in the same transaction: the table is freed and the queue moves on (`endMatchAtTable`, called after the final
 * status is set, as finish does); events on the table's channel (`match`, then `bracket` for a playoff match or
 * `standings` otherwise); with no table, the bracket or standings refresh goes to every table of the tournament (the
 * `{ tournamentId }` target), since there is no `match` event for a match on no table; one audit entry `match.walkover`
 * with the match id, the winner's player id, and before/after states (no names).
 *
 * Each call runs the queue refill (`endMatchAtTable`), which can call another match and raise its version, and it
 * changes the queue of this match's table. A caller with several matches on one table must read each version just
 * before its call, or (#292) end all of them first and refill once. The free-and-refill step is not split out here:
 * `endMatchAtTable` does both in one function (tables/service.ts), so a split would change that module.
 */
export async function recordWalkoverInTx(tx: DbTransaction, matchId: string, input: WalkoverCoreInput): Promise<WalkoverResult> {
  const [m] = await tx.select().from(matches).where(eq(matches.id, matchId)).for('update').limit(1);
  if (!m) throw new AppError(404, ERROR_CODES.NOT_FOUND);
  if (m.version !== input.version) throw new MatchConflictError(matchId, ERROR_CODES.STALE_VERSION);
  if (!['called', 'scheduled'].includes(m.status) || !m.playerAId || !m.playerBId) {
    throw new MatchConflictError(matchId, ERROR_CODES.INVALID_STATE);
  }
  if (m.bestOf !== 3 && m.bestOf !== 5 && m.bestOf !== 7) {
    throw new MatchConflictError(matchId, ERROR_CODES.INVALID_STATE);
  }
  const [div] = await tx
    .select({ stage: divisions.stage, tournamentId: divisions.tournamentId })
    .from(divisions)
    .where(eq(divisions.id, m.divisionId))
    .limit(1);
  if (!div || !['group_stage', 'playoffs'].includes(div.stage)) {
    throw new MatchConflictError(matchId, ERROR_CODES.INVALID_STATE);
  }

  const winnerId = input.winner === 'A' ? m.playerAId : m.playerBId;
  // The flagged default (RUL-014 AC3): the sets needed to win, no points. The stored result has no set rows.
  const sets = walkoverResult(input.winner === 'A' ? 1 : 2, m.bestOf as 3 | 5 | 7);
  const credited: [number, number] = input.winner === 'A' ? [sets.length, 0] : [0, sets.length];

  const oldGames = await tx.select().from(games).where(eq(games.matchId, matchId));
  const [oldLive] = await tx.select().from(liveMatchStates).where(eq(liveMatchStates.matchId, matchId)).limit(1);
  await tx.delete(games).where(eq(games.matchId, matchId));
  await tx.delete(liveMatchStates).where(eq(liveMatchStates.matchId, matchId));

  const updated = await updateMatchGuarded(tx, matchId, input.version, {
    status: 'walkover',
    winnerId,
    lockDeviceId: null,
    lockExpiry: null,
    ...(input.refereeName !== undefined ? { refereeName: input.refereeName } : {}),
  });

  // The queue move-up, after the final status is set (endMatchAtTable's doc comment). A match with no table has nothing to free.
  const end = await endMatchAtTable(tx, matchId, { actorWho: input.actor });

  if (m.tableId) await emitMatchFinished(tx, m.tableId);
  // The table's queue changed (the walkover match left it). A refill that did not touch this table sends no queue
  // event for it, so send one here (as start, relocate and merge do).
  if (m.tableId && !end.affectedTableIds.includes(m.tableId)) await emitQueueChanged(tx, m.tableId);
  const target = m.tableId ? m.tableId : { tournamentId: div.tournamentId };
  // A playoff match changes the bracket, not the group standings (as finish).
  if (m.stage === 'playoff') await emitBracketChanged(tx, target);
  else await emitStandingsChanged(tx, target);

  await auditService.record(tx as unknown as Db, {
    who: input.actor,
    what: 'match.walkover',
    matchId,
    playerId: winnerId,
    before: {
      version: m.version,
      status: m.status,
      games: oldGames.map((g) => ({ index: g.index, pointsA: g.pointsA, pointsB: g.pointsB })),
      live: oldLive ? { currentSet: oldLive.currentSet, pointsA: oldLive.pointsA, pointsB: oldLive.pointsB } : null,
    },
    after: { version: updated.version, status: 'walkover', winner: input.winner, sets: credited, tableFreed: end.freed },
  });

  return { version: updated.version, status: 'walkover', winner: input.winner, sets: credited };
}

/**
 * Records a walkover for either player, from the referee's phone (SCO-010 item 1). Takes the tournament's queue lock
 * FIRST, bounded by `START_LOCK_TIMEOUT_MS` (a busy queue answers 503 SERVER_BUSY and writes nothing), then runs the
 * core in one transaction. Lock order as finish and start: queue lock, then the match row.
 */
export async function recordWalkover(
  db: Db,
  matchId: string,
  input: WalkoverBody,
  options: { lockTimeoutMs?: number } = {},
): Promise<MatchMutationResult<WalkoverResult>> {
  const timeoutMs = Math.max(1, Math.floor(options.lockTimeoutMs ?? START_LOCK_TIMEOUT_MS));
  // Unlocked read, only to find the tournament whose queue lock comes first (match -> division -> tournament).
  const [scope] = await db
    .select({ tournamentId: divisions.tournamentId })
    .from(matches)
    .innerJoin(divisions, eq(divisions.id, matches.divisionId))
    .where(eq(matches.id, matchId))
    .limit(1);
  if (!scope) throw new AppError(404, ERROR_CODES.NOT_FOUND);

  try {
    return await runMatchMutation<WalkoverResult>(db, async (tx) => {
      await tx.execute(sql`SELECT set_config('lock_timeout', ${`${timeoutMs}ms`}, true)`);
      await lockTableQueues(tx, scope.tournamentId);
      return recordWalkoverInTx(tx, matchId, {
        version: input.version,
        winner: input.winner,
        refereeName: input.refereeName,
        actor: `referee: ${input.refereeName} (${input.deviceId})`,
      });
    });
  } catch (err) {
    if (isLockTimeout(err)) throw new MatchBusyError();
    throw err;
  }
}
