import { and, eq, inArray, or, sql } from 'drizzle-orm';
import { walkoverResult } from '@tournaments/rules';
import { z } from 'zod';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import type { DbTransaction } from '../../lib/events.js';
import { auditService } from '../audit/service.js';
import { divisions } from '../divisions/schema.js';
import { emitBracketChanged, emitMatchFinished, emitQueueChanged, emitStandingsChanged } from '../live/service.js';
import { endMatchAtTable, endMatchesAtTables, lockTableQueues } from '../tables/service.js';
import { advanceBracket } from './advance-bracket.js';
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

/** The walkover core's checks on a match row that the caller has locked (`FOR UPDATE`). Returns the tournament id. */
async function assertWalkoverable(tx: DbTransaction, m: typeof matches.$inferSelect, version: number): Promise<string> {
  if (m.version !== version) throw new MatchConflictError(m.id, ERROR_CODES.STALE_VERSION);
  if (!['called', 'scheduled'].includes(m.status) || !m.playerAId || !m.playerBId) {
    throw new MatchConflictError(m.id, ERROR_CODES.INVALID_STATE);
  }
  if (m.bestOf !== 3 && m.bestOf !== 5 && m.bestOf !== 7) {
    throw new MatchConflictError(m.id, ERROR_CODES.INVALID_STATE);
  }
  const [div] = await tx
    .select({ stage: divisions.stage, tournamentId: divisions.tournamentId })
    .from(divisions)
    .where(eq(divisions.id, m.divisionId))
    .limit(1);
  if (!div || !['group_stage', 'playoffs'].includes(div.stage)) {
    throw new MatchConflictError(m.id, ERROR_CODES.INVALID_STATE);
  }
  return div.tournamentId;
}

/**
 * The row writes of a walkover, and nothing else: the games and live row of the match are removed, the match gets
 * status `walkover`, the winner, the referee's name when given, no lock holder, and the raised version (one guarded
 * UPDATE). The caller has checked the match (`assertWalkoverable`), takes the queue lock, and does the end of the
 * match, the events and the audit.
 */
async function applyWalkoverRow(tx: DbTransaction, m: typeof matches.$inferSelect, input: { version: number; winner: 'A' | 'B'; refereeName?: string }) {
  const winnerId = input.winner === 'A' ? m.playerAId! : m.playerBId!;
  // The flagged default (RUL-014 AC3): the sets needed to win, no points. The stored result has no set rows.
  const sets = walkoverResult(input.winner === 'A' ? 1 : 2, m.bestOf as 3 | 5 | 7);
  const credited: [number, number] = input.winner === 'A' ? [sets.length, 0] : [0, sets.length];

  const oldGames = await tx.select().from(games).where(eq(games.matchId, m.id));
  const [oldLive] = await tx.select().from(liveMatchStates).where(eq(liveMatchStates.matchId, m.id)).limit(1);
  await tx.delete(games).where(eq(games.matchId, m.id));
  await tx.delete(liveMatchStates).where(eq(liveMatchStates.matchId, m.id));

  const updated = await updateMatchGuarded(tx, m.id, input.version, {
    status: 'walkover',
    winnerId,
    lockDeviceId: null,
    lockExpiry: null,
    ...(input.refereeName !== undefined ? { refereeName: input.refereeName } : {}),
  });
  return { winnerId, credited, updated, oldGames, oldLive };
}

/**
 * Records a walkover on a match that has not started (SCO-010 item 1, RUL-014 AC1, AC3). The CORE: it runs in the
 * caller's transaction and assumes the caller has already taken the tournament's queue lock (`lockTableQueues`),
 * before it locks the match row.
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
 * Each call runs the queue refill (`endMatchAtTable`), which can call another match and raise its version. A caller
 * with several matches must use `recordWithdrawalWalkovers` (#292), which ends them all and refills once.
 */
export async function recordWalkoverInTx(tx: DbTransaction, matchId: string, input: WalkoverCoreInput): Promise<WalkoverResult> {
  const [m] = await tx.select().from(matches).where(eq(matches.id, matchId)).for('update').limit(1);
  if (!m) throw new AppError(404, ERROR_CODES.NOT_FOUND);
  const tournamentId = await assertWalkoverable(tx, m, input.version);
  const row = await applyWalkoverRow(tx, m, { version: input.version, winner: input.winner, refereeName: input.refereeName });

  // The queue move-up, after the final status is set (endMatchAtTable's doc comment). A match with no table has nothing to free.
  const end = await endMatchAtTable(tx, matchId, { actorWho: input.actor });

  if (m.tableId) await emitMatchFinished(tx, m.tableId);
  // The table's queue changed (the walkover match left it). A refill that did not touch this table sends no queue
  // event for it, so send one here (as start, relocate and merge do).
  if (m.tableId && !end.affectedTableIds.includes(m.tableId)) await emitQueueChanged(tx, m.tableId);
  const target = m.tableId ? m.tableId : { tournamentId };
  // A playoff match changes the bracket, not the group standings (as finish); the winner advances first (BRK-005).
  if (m.stage === 'playoff') {
    await advanceBracket(tx, tournamentId);
    await emitBracketChanged(tx, target);
  } else await emitStandingsChanged(tx, target);

  await auditService.record(tx as unknown as Db, {
    who: input.actor,
    what: 'match.walkover',
    matchId,
    playerId: row.winnerId,
    before: {
      version: m.version,
      status: m.status,
      games: row.oldGames.map((g) => ({ index: g.index, pointsA: g.pointsA, pointsB: g.pointsB })),
      live: row.oldLive ? { currentSet: row.oldLive.currentSet, pointsA: row.oldLive.pointsA, pointsB: row.oldLive.pointsB } : null,
    },
    after: { version: row.updated.version, status: 'walkover', winner: input.winner, sets: row.credited, tableFreed: end.freed },
  });

  return { version: row.updated.version, status: 'walkover', winner: input.winner, sets: row.credited };
}

/** What a withdrawal did to the player's matches (DIV-009 AC2, #292). Counts only: no ids and no names. */
export interface WithdrawalWalkoverCounts {
  /** Matches that became walkovers to their opponent. */
  walkovers: number;
  /** Matches of the player that are in play: left alone, the referee finishes them. */
  matchesInPlay: number;
  /** Unplayed matches whose opponent is not known yet (a playoff slot): left alone. */
  matchesWithoutOpponent: number;
  /** Unplayed matches of a division that is no longer in its group or playoff stage (e.g. `completed`): left alone. */
  matchesInClosedDivision: number;
}

/**
 * DIV-009 AC2 / DIV-003 (#292): a match created by a move into a locked group, against a member who is already withdrawn.
 * It is written at once as the flagged walkover to the moved player (`winner`), with no queue and no table: the
 * relocation calls it before the refill, so the match never reaches a queue. One audit entry `match.walkover`, no names.
 * The caller emits the standings refresh once for the relocation.
 */
export async function recordWalkoverOnNewMatchInTx(tx: DbTransaction, matchId: string, winner: 'A' | 'B', actor: string): Promise<void> {
  const [m] = await tx.select().from(matches).where(eq(matches.id, matchId)).for('update').limit(1);
  if (!m) throw new AppError(404, ERROR_CODES.NOT_FOUND);
  const row = await applyWalkoverRow(tx, m, { version: m.version, winner });
  await auditService.record(tx as unknown as Db, {
    who: actor,
    what: 'match.walkover',
    matchId,
    playerId: row.winnerId,
    before: { version: m.version, status: m.status, games: [], live: null },
    after: { version: row.updated.version, status: 'walkover', winner, sets: row.credited, tableFreed: false },
  });
}

/**
 * DIV-009 AC2 (#292): turns a withdrawn player's unplayed matches into walkovers to their opponents, in the caller's
 * transaction. The caller has taken the locks in the order of `withdrawPlayer` (registration, division locks, queue
 * lock) and has read the player FOR UPDATE.
 *
 * Remaining = `scheduled` or `called` matches of the player (any stage). A remaining match with no opponent is left
 * alone and counted. A match in play is left alone and counted. A remaining match of a division past its group or
 * playoff stage is left alone and counted (`matchesInClosedDivision`); the withdrawal still succeeds. Every other remaining
 * match is written as the
 * flagged walkover of `recordWalkoverInTx` (the opponent wins, the sets needed, no points; no referee name is set).
 *
 * All matches are written first; then their tables are freed and the queues refilled ONCE (`endMatchesAtTables`), so
 * no match of the withdrawn player is called in the middle of the withdrawal. Events, once each: one `match` refresh
 * per table that did not call a match (a table that did gets its `match` event from the refill), one `queue` refresh
 * per table the refill did not touch, then `standings` (group matches) and `bracket` (playoff matches), each to the
 * tables of those matches, or to every table of the tournament when one of them has no table. One audit entry
 * `match.walkover` per walkover, with the actor, the match id and the winner's player id; no names.
 *
 * Any failure throws, so the caller's transaction rolls back every walkover, every table and every event.
 */
export async function recordWithdrawalWalkovers(tx: DbTransaction, playerId: string, actor: string): Promise<WithdrawalWalkoverCounts> {
  const involving = or(eq(matches.playerAId, playerId), eq(matches.playerBId, playerId));
  const inPlay = await tx.select({ id: matches.id }).from(matches).where(and(involving, eq(matches.status, 'in_play')));
  const remaining = await tx
    .select()
    .from(matches)
    .where(and(involving, inArray(matches.status, ['scheduled', 'called'])))
    .orderBy(matches.id)
    .for('update');

  const counts: WithdrawalWalkoverCounts = { walkovers: 0, matchesInPlay: inPlay.length, matchesWithoutOpponent: 0, matchesInClosedDivision: 0 };
  const done: Array<{
    m: typeof matches.$inferSelect;
    winner: 'A' | 'B';
    tournamentId: string;
    winnerId: string;
    credited: [number, number];
    updated: { version: number };
    oldGames: (typeof games.$inferSelect)[];
    oldLive: typeof liveMatchStates.$inferSelect | undefined;
  }> = [];
  for (const m of remaining) {
    if (!m.playerAId || !m.playerBId) {
      counts.matchesWithoutOpponent += 1;
      continue;
    }
    const [div] = await tx.select({ stage: divisions.stage }).from(divisions).where(eq(divisions.id, m.divisionId)).limit(1);
    if (!div || !['group_stage', 'playoffs'].includes(div.stage)) {
      counts.matchesInClosedDivision += 1;
      continue;
    }
    const winner: 'A' | 'B' = m.playerAId === playerId ? 'B' : 'A';
    const tournamentId = await assertWalkoverable(tx, m, m.version);
    const row = await applyWalkoverRow(tx, m, { version: m.version, winner });
    done.push({ m, winner, tournamentId, ...row, oldLive: row.oldLive });
  }
  counts.walkovers = done.length;
  if (done.length === 0) return counts;

  const end = await endMatchesAtTables(tx, done.map((d) => d.m.id), { actorWho: actor });

  const tableIds = [...new Set(done.map((d) => d.m.tableId).filter((t): t is string => t !== null))].sort();
  const refilledTables = new Set(end.called.map((c) => c.tableId));
  for (const tableId of tableIds) {
    if (!refilledTables.has(tableId)) await emitMatchFinished(tx, tableId);
  }
  const quiet = tableIds.filter((t) => !end.affectedTableIds.includes(t));
  if (quiet.length > 0) await emitQueueChanged(tx, quiet);

  const refreshTarget = (list: typeof done): string[] | { tournamentId: string } => {
    if (list.some((d) => d.m.tableId === null)) return { tournamentId: list[0].tournamentId };
    return [...new Set(list.map((d) => d.m.tableId as string))].sort();
  };
  const groupWalkovers = done.filter((d) => d.m.stage !== 'playoff');
  const playoffWalkovers = done.filter((d) => d.m.stage === 'playoff');
  if (groupWalkovers.length > 0) await emitStandingsChanged(tx, refreshTarget(groupWalkovers));
  if (playoffWalkovers.length > 0) {
    // The winners advance (BRK-005) once for all the walkovers, before the bracket refresh.
    for (const tournamentId of new Set(playoffWalkovers.map((d) => d.tournamentId))) await advanceBracket(tx, tournamentId);
    await emitBracketChanged(tx, refreshTarget(playoffWalkovers));
  }

  const seenFreedTables = new Set<string>();
  for (const d of done) {
    const tableId = d.m.tableId;
    let tableFreed = false;
    if (tableId && end.freedTableIds.includes(tableId) && !seenFreedTables.has(tableId)) {
      seenFreedTables.add(tableId);
      tableFreed = true;
    }
    await auditService.record(tx as unknown as Db, {
      who: actor,
      what: 'match.walkover',
      matchId: d.m.id,
      playerId: d.winnerId,
      before: {
        version: d.m.version,
        status: d.m.status,
        games: d.oldGames.map((g) => ({ index: g.index, pointsA: g.pointsA, pointsB: g.pointsB })),
        live: d.oldLive ? { currentSet: d.oldLive.currentSet, pointsA: d.oldLive.pointsA, pointsB: d.oldLive.pointsB } : null,
      },
      after: { version: d.updated.version, status: 'walkover', winner: d.winner, sets: d.credited, tableFreed },
    });
  }
  return counts;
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
