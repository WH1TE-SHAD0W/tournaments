import { randomUUID } from 'node:crypto';
import { asc, eq, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { isSetFinished, setsNeededToWin, validateScore, type FinishedSet } from '@tournaments/rules';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import type { DbTransaction } from '../../lib/events.js';
import { auditService } from '../audit/service.js';
import { divisions } from '../divisions/schema.js';
import { lockDivisions } from '../divisions/service.js';
import { emitBracketChanged, emitMatchFinished, emitQueueChanged, emitStandingsChanged } from '../live/service.js';
import { endMatchAtTable, lockQueuesForDeciders, lockTableQueues, refillTableQueues } from '../tables/service.js';
import { advanceBracket } from './advance-bracket.js';
import { isLockTimeout } from './live-guard.js';
import { liveMatchStates } from './live-schema.js';
import { MatchBusyError, START_LOCK_TIMEOUT_MS } from './lock-constants.js';
import { applyKnockOn, guardKnockOn, knockOnAudit, previewKnockOn } from './knock-on-guard.js';
import type { KnockOnPreview } from '../playoffs/service.js';
import { MatchConflictError, matchVersionSchema, runMatchMutation, runStoredMatchMutation, updateMatchGuarded, type StoredReplyScope } from './match-version.js';
import { games, matches } from './schema.js';
import { players } from '../registration/schema.js';

/** The points of one set: whole numbers, far above any real set (RUL-001 AC3 checks the rest). */
const setSchema = z.object({
  pointsA: z.number().int().min(0).max(99),
  pointsB: z.number().int().min(0).max(99),
});

/**
 * Body of `POST /api/admin/t/:tournamentId/matches/:id/edit` (ADM-006 items 1 and 3, PLT-001 AC1). The admin sets the
 * match's result: its status, its set scores and, where the sets do not decide it, the winner side.
 * - `completed`: the sets finish the match under RUL-001; the winner follows from them (a `winner` that differs is refused).
 * - `walkover`: no sets; `winner` is required; the stored result is the flagged default (RUL-014 AC3).
 * - `retired`: the sets played (every set but the last finished, the last may be unfinished); `winner` is required.
 * `version` is the match's version the admin saw (PLT-001 AC3). The request id travels in the `x-request-id` header.
 */
export const adminEditBodySchema = z.object({
  version: matchVersionSchema,
  status: z.enum(['completed', 'walkover', 'retired']),
  winner: z.enum(['A', 'B']).optional(),
  sets: z.array(setSchema).max(7),
  /** ADM-006 item 2 (#415): the admin has seen the knock-on preview and applies a change that alters who advances. */
  confirm: z.boolean().optional(),
});
export type AdminEditBody = z.infer<typeof adminEditBodySchema>;

/** The reply of an admin edit: the winner side, the sets won by each side and the stored sets. No names, no ids. */
export interface AdminEditResult {
  version: number;
  status: 'completed' | 'walkover' | 'retired';
  winner: 'A' | 'B';
  sets: [number, number];
  games: { index: number; pointsA: number; pointsB: number }[];
}

/** Statuses of a match that has not ended: an edit ends it, so its table is freed and its queue moves on. */
const NOT_ENDED = new Set(['scheduled', 'called', 'in_play']);

function invalid(field: string): AppError {
  return new AppError(400, ERROR_CODES.VALIDATION_ERROR, field);
}

/**
 * Checks the requested result against RUL-001 and RUL-014 and returns the winner side and the sets to store.
 * Every refusal is a 400 with the field at fault; nothing has been written yet.
 */
function resolveResult(input: AdminEditBody, bestOf: 3 | 5 | 7): { winner: 'A' | 'B'; stored: FinishedSet[]; unfinishedLast: boolean } {
  const sets: FinishedSet[] = input.sets.map((s) => ({ player1Points: s.pointsA, player2Points: s.pointsB }));
  const needed = setsNeededToWin(bestOf);
  const wins = (list: FinishedSet[]): [number, number] => [
    list.filter((s) => s.player1Points > s.player2Points).length,
    list.filter((s) => s.player2Points > s.player1Points).length,
  ];

  if (input.status === 'walkover') {
    if (!input.winner) throw invalid('winner');
    if (sets.length > 0) throw invalid('sets');
    return { winner: input.winner, stored: [], unfinishedLast: false };
  }

  if (input.status === 'completed') {
    // RUL-001: every set finished and valid, no set after the win, and the match is won.
    if (sets.length === 0 || validateScore(sets, bestOf) !== null) throw invalid('sets');
    const [a, b] = wins(sets);
    if (a < needed && b < needed) throw invalid('sets');
    const winner: 'A' | 'B' = a >= needed ? 'A' : 'B';
    if (input.winner && input.winner !== winner) throw invalid('winner');
    return { winner, stored: sets, unfinishedLast: false };
  }

  // Retired (RUL-014 AC2): the finished sets are valid and have not already won the match; the last set may be
  // unfinished (a retirement mid-set). The winner is the side that did not retire.
  if (!input.winner) throw invalid('winner');
  const last = sets[sets.length - 1];
  const unfinishedLast = last !== undefined && !isSetFinished(last.player1Points, last.player2Points);
  const finished = unfinishedLast ? sets.slice(0, -1) : sets;
  if (finished.length > 0 && validateScore(finished, bestOf) !== null) throw invalid('sets');
  const [a, b] = wins(finished);
  if (a >= needed || b >= needed) throw invalid('sets');
  if (sets.length > bestOf) throw invalid('sets');
  return { winner: input.winner, stored: sets, unfinishedLast };
}

/** The checks of an admin edit, in the lock order `editMatchAsAdminInTx` describes, and the result it would store. Writes nothing. */
async function planAdminEdit(tx: DbTransaction, matchId: string, input: AdminEditBody) {
  const [scope] = await tx
    .select({ divisionId: matches.divisionId, tournamentId: divisions.tournamentId })
    .from(matches)
    .innerJoin(divisions, eq(divisions.id, matches.divisionId))
    .where(eq(matches.id, matchId))
    .limit(1);
  if (!scope) throw new AppError(404, ERROR_CODES.NOT_FOUND);
  await lockDivisions(tx as unknown as Db, [scope.divisionId]);
  await lockTableQueues(tx, scope.tournamentId);

  const [m] = await tx.select().from(matches).where(eq(matches.id, matchId)).for('update').limit(1);
  if (!m) throw new AppError(404, ERROR_CODES.NOT_FOUND);
  if (m.version !== input.version) throw new MatchConflictError(matchId, ERROR_CODES.STALE_VERSION);
  if (m.status === 'cancelled' || !m.playerAId || !m.playerBId) throw new MatchConflictError(matchId, ERROR_CODES.INVALID_STATE);
  if (m.bestOf !== 3 && m.bestOf !== 5 && m.bestOf !== 7) throw new MatchConflictError(matchId, ERROR_CODES.INVALID_STATE);
  const [div] = await tx.select({ stage: divisions.stage }).from(divisions).where(eq(divisions.id, m.divisionId)).limit(1);
  const wasOpen = NOT_ENDED.has(m.status);
  if (!div || (wasOpen && !['group_stage', 'playoffs'].includes(div.stage))) throw new MatchConflictError(matchId, ERROR_CODES.INVALID_STATE);

  const result = resolveResult(input, m.bestOf);
  const winnerId = result.winner === 'A' ? m.playerAId : m.playerBId;

  const change = {
    matchId,
    status: input.status,
    winnerId,
    games: result.stored.map((g, i) => ({ index: i + 1, pointsA: g.player1Points, pointsB: g.player2Points })),
  };
  const bestOf = m.bestOf as 3 | 5 | 7; // checked above
  return { scope, m, bestOf, wasOpen, result, winnerId, change };
}

/**
 * ADM-006 item 2, SCO-012 item 3 (#415): the knock-on effect of an edit, before it is made. The same checks as the edit
 * (404, 409 STALE_VERSION and INVALID_STATE, 400 for a result outside RUL-001) and the same locks, then a read-only
 * preview; nothing is written.
 */
export async function previewAdminEditInTx(tx: DbTransaction, matchId: string, input: AdminEditBody): Promise<KnockOnPreview> {
  const plan = await planAdminEdit(tx, matchId, input);
  return previewKnockOn(tx, plan.change);
}

/**
 * The admin sets any match's result (ADM-006 items 1 and 3). Runs in the caller's transaction.
 *
 * Lock order, as a withdrawal takes them (`withdrawPlayer`): the division lock (`lockDivisions`, the one a stage change
 * takes), then the tournament's queue lock (`lockTableQueues`), then the match row `FOR UPDATE`. The division and the
 * tournament are found with an unlocked read first (a match's division never changes).
 *
 * Checks, before the first write: the match exists (404); its version is the one sent (409 STALE_VERSION); it has both
 * players, a best-of of 3, 5 or 7 and is not `cancelled` (409 INVALID_STATE); a match that has not ended (`scheduled`,
 * `called`, `in_play`) belongs to a division at `group_stage` or `playoffs` (409 INVALID_STATE otherwise); the result is
 * valid (400 VALIDATION_ERROR with the field). Then the knock-on (ADM-006 item 2, #415, `guardKnockOn`): a change that
 * alters who advances needs `confirm` (409 KNOCK_ON_CONFIRM_REQUIRED), and one that needs later matches reset or replayed
 * is refused with 409 CORRECTION_WINNER_BLOCKED until the reset exists (BRK-005 item 3, #429).
 *
 * Writes: the set rows are replaced (old start and end stamps kept by index; an unfinished last set has no end), the
 * match gets the status, the winner, no lock holder and the raised version (one guarded UPDATE), and any live row is
 * removed, so a referee's phone that still scores it is refused by the new version (SCO-013 item 3). A match that had
 * not ended leaves its table and queue (`endMatchAtTable`). Then the table's `match` refresh (and a `queue` refresh the
 * refill did not send), the bracket (after `advanceBracket`) or standings refresh, and one audit entry `match.edit` with
 * the admin, the old and the new values (and, when it was confirmed, the qualifiers it moved, as ids). The audit entry holds no player names.
 */
export async function editMatchAsAdminInTx(tx: DbTransaction, matchId: string, input: AdminEditBody, admin: string): Promise<AdminEditResult> {
  const { scope, m, bestOf, wasOpen, result, winnerId, change } = await planAdminEdit(tx, matchId, input);
  // ADM-006 item 2 (#415): a change that alters who advances needs `confirm`; one that needs later matches reset is
  // refused until the reset exists (#429). Raised before the first write.
  const knock = await guardKnockOn(tx, change, input.confirm, 'admin');

  // Writes from here on. The old sets and live row are kept for the audit.
  const oldGames = await tx.select().from(games).where(eq(games.matchId, matchId));
  const [oldLive] = await tx.select().from(liveMatchStates).where(eq(liveMatchStates.matchId, matchId)).limit(1);
  await tx.delete(games).where(eq(games.matchId, matchId));
  await tx.delete(liveMatchStates).where(eq(liveMatchStates.matchId, matchId));
  const now = new Date();
  if (result.stored.length > 0) {
    await tx.insert(games).values(
      result.stored.map((s, i) => {
        const old = oldGames.find((g) => g.index === i + 1);
        const isUnfinished = result.unfinishedLast && i === result.stored.length - 1;
        return {
          id: randomUUID(),
          matchId,
          index: i + 1,
          pointsA: s.player1Points,
          pointsB: s.player2Points,
          startedAt: old?.startedAt ?? now,
          endedAt: isUnfinished ? null : (old?.endedAt ?? now),
        };
      }),
    );
  }

  const updated = await updateMatchGuarded(tx, matchId, input.version, {
    status: input.status,
    winnerId,
    lockDeviceId: null,
    lockExpiry: null,
  });

  // A match that had not ended leaves its table and queue, after the final status is set (endMatchAtTable's doc comment).
  const end = wasOpen ? await endMatchAtTable(tx, matchId, { actorWho: admin }) : { freed: false, affectedTableIds: [] as string[] };
  if (m.tableId) {
    await emitMatchFinished(tx, m.tableId);
    if (wasOpen && !end.affectedTableIds.includes(m.tableId)) await emitQueueChanged(tx, m.tableId);
  }
  const target = m.tableId ? m.tableId : { tournamentId: scope.tournamentId };
  if (m.stage === 'playoff') {
    // BRK-005 item 3 (#429): the later matches a new winner affects are reset first, then the bracket moves on.
    await applyKnockOn(tx, knock, { matchId, tournamentId: scope.tournamentId, actor: admin });
    await advanceBracket(tx, scope.tournamentId); // BRK-005/BRK-006: the bracket and its placings follow the result
    await emitBracketChanged(tx, target);
  } else {
    await emitStandingsChanged(tx, target);
    // The new result may open or close the tie of deciders still to play (BRK-003, #1557).
    if (await lockQueuesForDeciders(tx, scope.tournamentId, m.divisionId)) await refillTableQueues(tx, { tournamentId: scope.tournamentId, actorWho: admin });
  }

  // The sets each side won: a walkover counts the sets needed (RUL-014 AC3), otherwise the stored sets that ended.
  const needed = setsNeededToWin(bestOf);
  const ended = result.unfinishedLast ? result.stored.slice(0, -1) : result.stored;
  const sets: [number, number] =
    input.status === 'walkover'
      ? result.winner === 'A' ? [needed, 0] : [0, needed]
      : [ended.filter((s) => s.player1Points > s.player2Points).length, ended.filter((s) => s.player2Points > s.player1Points).length];
  const storedGames = result.stored.map((s, i) => ({ index: i + 1, pointsA: s.player1Points, pointsB: s.player2Points }));

  // ADM-006 item 3: who, when (createdAt), the old and the new values.
  await auditService.record(tx as unknown as Db, {
    who: admin,
    what: 'match.edit',
    matchId,
    playerId: winnerId,
    before: {
      version: m.version,
      status: m.status,
      winnerId: m.winnerId,
      games: oldGames.map((g) => ({ index: g.index, pointsA: g.pointsA, pointsB: g.pointsB })),
      live: oldLive ? { currentSet: oldLive.currentSet, pointsA: oldLive.pointsA, pointsB: oldLive.pointsB } : null,
    },
    after: { version: updated.version, status: input.status, winnerId, winner: result.winner, sets, games: storedGames, tableFreed: end.freed, knockOn: knockOnAudit(knock) },
  });

  return { version: updated.version, status: input.status, winner: result.winner, sets, games: storedGames };
}

/**
 * Sets a match's result from the admin console (ADM-006 items 1 and 3). The lock waits are bounded by
 * `START_LOCK_TIMEOUT_MS` (a busy queue answers 503 SERVER_BUSY and writes nothing). With `options.stored` the reply is
 * stored in the mutation's transaction (PLT-001 AC2, #362); a repeat of the request id answers the first reply.
 */
export async function editMatchAsAdmin(db: Db, matchId: string, input: AdminEditBody, admin: string, options: { stored?: StoredReplyScope } = {}) {
  const mutate = async (tx: DbTransaction): Promise<{ edit: AdminEditResult }> => {
    await tx.execute(sql`SELECT set_config('lock_timeout', ${`${START_LOCK_TIMEOUT_MS}ms`}, true)`);
    return { edit: await editMatchAsAdminInTx(tx, matchId, input, admin) };
  };
  try {
    return options.stored ? await runStoredMatchMutation(db, options.stored, mutate) : await runMatchMutation(db, mutate);
  } catch (err) {
    if (isLockTimeout(err)) throw new MatchBusyError();
    throw err;
  }
}

/**
 * The knock-on preview of an admin edit (ADM-006 item 2, #415), in its own transaction with the edit's bounded lock
 * waits. Read only: a conflict answers 409 with the match's current state, as the edit would.
 */
export async function previewAdminEdit(db: Db, matchId: string, input: AdminEditBody) {
  const read = async (tx: DbTransaction): Promise<{ preview: KnockOnPreview }> => {
    await tx.execute(sql`SELECT set_config('lock_timeout', ${`${START_LOCK_TIMEOUT_MS}ms`}, true)`);
    return { preview: await previewAdminEditInTx(tx, matchId, input) };
  };
  try {
    return await runMatchMutation(db, read);
  } catch (err) {
    if (isLockTimeout(err)) throw new MatchBusyError();
    throw err;
  }
}

/** What the admin's match editor shows (ADM-006, #427): the match as it is, its players' ids and full names and its stored sets. */
export interface AdminMatchView {
  id: string;
  version: number;
  stage: 'group' | 'playoff' | 'decider';
  status: string;
  bestOf: number;
  playerA: { id: string; name: string; nickname: string | null } | null;
  playerB: { id: string; name: string; nickname: string | null } | null;
  winner: 'A' | 'B' | null;
  sets: { pointsA: number; pointsB: number }[];
}

/** `GET /api/admin/t/:tournamentId/matches/:id` (ADM-006, #427): one match for the editor, or null when unknown. No age, sex or contact. */
export async function readMatchForEdit(db: Db, matchId: string): Promise<AdminMatchView | null> {
  const pa = alias(players, 'player_a');
  const pb = alias(players, 'player_b');
  const [row] = await db
    .select({
      id: matches.id, version: matches.version, stage: matches.stage, status: matches.status, bestOf: matches.bestOf, winnerId: matches.winnerId,
      aId: matches.playerAId, aName: pa.name, aNickname: pa.nickname, bId: matches.playerBId, bName: pb.name, bNickname: pb.nickname,
    })
    .from(matches)
    .leftJoin(pa, eq(pa.id, matches.playerAId))
    .leftJoin(pb, eq(pb.id, matches.playerBId))
    .where(eq(matches.id, matchId));
  if (!row) return null;
  const sets = await db.select({ pointsA: games.pointsA, pointsB: games.pointsB }).from(games).where(eq(games.matchId, matchId)).orderBy(asc(games.index));
  const winner = row.winnerId === null ? null : row.winnerId === row.aId ? 'A' : row.winnerId === row.bId ? 'B' : null;
  return {
    id: row.id, version: row.version, stage: row.stage, status: row.status, bestOf: row.bestOf,
    playerA: row.aId && row.aName !== null ? { id: row.aId, name: row.aName, nickname: row.aNickname } : null,
    playerB: row.bId && row.bName !== null ? { id: row.bId, name: row.bName, nickname: row.bNickname } : null,
    winner, sets,
  };
}
