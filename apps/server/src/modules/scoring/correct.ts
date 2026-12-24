import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { setsNeededToWin, validateScore, type FinishedSet } from '@tournaments/rules';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import type { DbTransaction } from '../../lib/events.js';
import { auditService } from '../audit/service.js';
import { divisions } from '../divisions/schema.js';
import { lockDivisions } from '../divisions/service.js';
import { emitBracketChanged, emitMatchFinished, emitStandingsChanged } from '../live/service.js';
import { lockQueuesForDeciders, lockTableQueues, refillTableQueues } from '../tables/service.js';
import { advanceBracket } from './advance-bracket.js';
import { applyKnockOn, guardKnockOn, knockOnAudit, previewKnockOn } from './knock-on-guard.js';
import { isLockTimeout } from './live-guard.js';
import { MatchBusyError, START_LOCK_TIMEOUT_MS } from './lock-constants.js';
import type { KnockOnPreview } from '../playoffs/service.js';
import { MatchConflictError, matchVersionSchema, runMatchMutation, runStoredMatchMutation, updateMatchGuarded, type StoredReplyScope } from './match-version.js';
import { games, matches } from './schema.js';

/** The points of one set as the referee taps them: whole numbers, far above any real set (RUL-001 AC3 checks the rest). */
const setSchema = z.object({
  pointsA: z.number().int().min(0).max(99),
  pointsB: z.number().int().min(0).max(99),
});

/**
 * Body of `POST /matches/:id/correct` (SCO-012 AC1, PLT-001 AC1). The whole list of set scores replaces the stored one;
 * `version` is the match's version the referee saw (PLT-001 AC3); `refereeName` is the typed name of the corrector, kept
 * in the audit entry only (SCO-012 AC2): the match keeps the name of the referee who scored it. The request id travels in the `x-request-id` header.
 */
export const correctionBodySchema = z.object({
  version: matchVersionSchema,
  refereeName: z.string().trim().min(1).max(40),
  sets: z.array(setSchema).min(1).max(7),
  /** SCO-012 item 3 (#415): the referee has seen the knock-on preview and applies a change that alters who advances. */
  confirm: z.boolean().optional(),
});
export type CorrectionBody = z.infer<typeof correctionBodySchema>;

/** The reply of a correction: the winner side, the sets won by each side and the stored sets. No names, no ids. */
export interface CorrectionResult {
  version: number;
  status: 'completed';
  winner: 'A' | 'B';
  sets: [number, number];
  games: { index: number; pointsA: number; pointsB: number }[];
}

/**
 * The stage a completed match belongs to, and whether it is still open for a referee's correction (SCO-012 AC1): a group
 * match (and a tie decider, which is played inside the group stage) while the division is at `group_stage`; a playoff
 * match while it is at `playoffs`. Once the admin finishes the stage (the division has moved on), only the admin can
 * change the result, so the referee is refused.
 */
function stageOpenFor(matchStage: string): 'group_stage' | 'playoffs' {
  return matchStage === 'playoff' ? 'playoffs' : 'group_stage';
}

/**
 * Corrects the set scores of a completed match (SCO-012 AC1, AC2). Runs in the caller's transaction; every conflict is
 * raised before the first write (`runStoredMatchMutation` keeps what was written before a conflict).
 *
 * Checks, in order, on the locked match row: the match exists (404); its version is the one sent (409 STALE_VERSION);
 * it is `completed` with both players and a best-of of 3, 5 or 7, and its division is still at the stage it belongs to
 * (409 INVALID_STATE otherwise). A division lock (`lockDivisions`, the one `updateDivisionStage` takes) is taken before
 * the match is read, so a stage change cannot commit between the stage check and the write. The new sets must be valid under RUL-001 (`validateScore`) and must finish the match:
 * one side reaches the sets needed (400 VALIDATION_ERROR otherwise, nothing written). Then the knock-on (SCO-012 item 3,
 * #415, `guardKnockOn`): a correction that alters who advances needs `confirm` (409 KNOCK_ON_CONFIRM_REQUIRED), and one
 * that needs later matches reset or replayed is refused with 409 CORRECTION_WINNER_BLOCKED until the reset exists
 * (BRK-005 item 3, #429).
 * A stage that is over is 409 INVALID_STATE, so the phone can tell the two apart. A group match's standings otherwise
 * follow the new result.
 *
 * Writes: the set rows are replaced (the old start and end stamps are kept by index), the winner is set, the version is
 * raised (one guarded UPDATE). The match keeps the name of the referee who scored it. Then the table's `match` refresh (when the match
 * had a table) and the standings or bracket refresh go out, as a finish does, and one audit entry `match.correct` records
 * who (`referee: <typed name>`), when (its `createdAt`), the old and the new sets and the winner (SCO-012 AC2). The audit
 * entry holds no player names.
 */
async function planCorrection(tx: DbTransaction, matchId: string, input: CorrectionBody) {
  // Unlocked read, only to find the division whose group lock comes first (the lock order of divisions/service.ts).
  const [scope] = await tx
    .select({ divisionId: matches.divisionId, stage: matches.stage, tournamentId: divisions.tournamentId })
    .from(matches)
    .innerJoin(divisions, eq(divisions.id, matches.divisionId))
    .where(eq(matches.id, matchId))
    .limit(1);
  if (!scope) throw new AppError(404, ERROR_CODES.NOT_FOUND);
  // SCO-012 AC1: the same division lock updateDivisionStage takes, so a stage change either commits before this
  // read (and the correction is refused) or waits for this transaction to finish.
  await lockDivisions(tx as unknown as Db, [scope.divisionId]);
  // A bracket match's correction may reset later matches and their queues (BRK-005 item 3, #429): the queue lock is
  // taken before the match row, in the order a withdrawal takes them.
  // The same for a division with deciders to play: the new result may open or close their tie (BRK-003, #1557).
  let deciders = false;
  if (scope.stage === 'playoff') await lockTableQueues(tx, scope.tournamentId);
  else deciders = await lockQueuesForDeciders(tx, scope.tournamentId, scope.divisionId);

  const [m] = await tx.select().from(matches).where(eq(matches.id, matchId)).for('update').limit(1);
  if (!m) throw new AppError(404, ERROR_CODES.NOT_FOUND);
  if (m.version !== input.version) throw new MatchConflictError(matchId, ERROR_CODES.STALE_VERSION);
  if (m.status !== 'completed' || !m.playerAId || !m.playerBId) throw new MatchConflictError(matchId, ERROR_CODES.INVALID_STATE);
  if (m.bestOf !== 3 && m.bestOf !== 5 && m.bestOf !== 7) throw new MatchConflictError(matchId, ERROR_CODES.INVALID_STATE);

  const [div] = await tx
    .select({ stage: divisions.stage, tournamentId: divisions.tournamentId })
    .from(divisions)
    .where(eq(divisions.id, m.divisionId))
    .limit(1);
  if (!div || div.stage !== stageOpenFor(m.stage)) throw new MatchConflictError(matchId, ERROR_CODES.INVALID_STATE);

  // RUL-001 AC3: every set is finished and valid, and no set follows the win.
  const sets: FinishedSet[] = input.sets.map((s) => ({ player1Points: s.pointsA, player2Points: s.pointsB }));
  if (validateScore(sets, m.bestOf) !== null) throw new AppError(400, ERROR_CODES.VALIDATION_ERROR);
  const wins: [number, number] = [sets.filter((s) => s.player1Points > s.player2Points).length, sets.filter((s) => s.player2Points > s.player1Points).length];
  const needed = setsNeededToWin(m.bestOf);
  if (wins[0] < needed && wins[1] < needed) throw new AppError(400, ERROR_CODES.VALIDATION_ERROR);
  const winner: 'A' | 'B' = wins[0] >= needed ? 'A' : 'B';
  const winnerId = winner === 'A' ? m.playerAId : m.playerBId;
  const change = { matchId, status: 'completed', winnerId, games: sets.map((g, i) => ({ index: i + 1, pointsA: g.player1Points, pointsB: g.player2Points })) };
  return { m, div, sets, wins, winner, winnerId, change, deciders };
}

/**
 * SCO-012 item 3 (#415): the knock-on effect of a correction, before it is made. The same checks and locks as the
 * correction, then a read-only preview; nothing is written.
 */
export async function previewCorrectionInTx(tx: DbTransaction, matchId: string, input: CorrectionBody): Promise<KnockOnPreview> {
  const plan = await planCorrection(tx, matchId, input);
  return previewKnockOn(tx, plan.change);
}

export async function correctMatchInTx(tx: DbTransaction, matchId: string, input: CorrectionBody): Promise<CorrectionResult> {
  const { m, div, sets, wins, winner, winnerId, change, deciders } = await planCorrection(tx, matchId, input);
  // SCO-012 item 3 (#415): raised before the first write.
  const knock = await guardKnockOn(tx, change, input.confirm, 'referee');

  // Writes from here on. The old sets are kept for the audit; each set keeps its old start and end stamps by index,
  // so a set that was already finished keeps the time it was confirmed (a set with no old row is stamped now).
  const oldGames = await tx.select().from(games).where(eq(games.matchId, matchId));
  await tx.delete(games).where(eq(games.matchId, matchId));
  const now = new Date();
  await tx.insert(games).values(
    sets.map((s, i) => {
      const old = oldGames.find((g) => g.index === i + 1);
      return {
        id: randomUUID(),
        matchId,
        index: i + 1,
        pointsA: s.player1Points,
        pointsB: s.player2Points,
        startedAt: old?.startedAt ?? now,
        endedAt: old?.endedAt ?? now,
      };
    }),
  );

  // The match keeps the name of the referee who scored it; who made the correction is in the audit entry (SCO-012 AC2).
  const updated = await updateMatchGuarded(tx, matchId, input.version, { winnerId });

  // The result changed: the table's match refresh (when it had one) and the standings or bracket, as a finish sends them.
  const target = m.tableId ? m.tableId : { tournamentId: div.tournamentId };
  if (m.tableId) await emitMatchFinished(tx, m.tableId);
  if (m.stage === 'playoff') {
    // BRK-005 item 3 (#429): the later matches a new winner affects (none started: `guardKnockOn`) are reset first.
    await applyKnockOn(tx, knock, { matchId, tournamentId: div.tournamentId, actor: `referee: ${input.refereeName}` });
    await advanceBracket(tx, div.tournamentId); // BRK-005/BRK-006: the bracket and its placings follow the result
    await emitBracketChanged(tx, target);
  } else await emitStandingsChanged(tx, target);
  if (deciders) await refillTableQueues(tx, { tournamentId: div.tournamentId, actorWho: `referee: ${input.refereeName}` });

  const storedGames = sets.map((s, i) => ({ index: i + 1, pointsA: s.player1Points, pointsB: s.player2Points }));
  await auditService.record(tx as unknown as Db, {
    who: `referee: ${input.refereeName}`,
    what: 'match.correct',
    matchId,
    playerId: winnerId,
    before: {
      version: m.version,
      status: m.status,
      winnerId: m.winnerId,
      games: oldGames.map((g) => ({ index: g.index, pointsA: g.pointsA, pointsB: g.pointsB })),
    },
    after: { version: updated.version, status: 'completed', winner, sets: wins, games: storedGames, knockOn: knockOnAudit(knock) },
  });

  return { version: updated.version, status: 'completed', winner, sets: wins, games: storedGames };
}

/**
 * Corrects a completed match from the referee's phone (SCO-012 AC1, AC2). With `options.stored` the reply is stored in the
 * mutation's transaction (PLT-001 AC2, #362); a repeat of the request id answers the first reply and writes nothing.
 */
export async function correctMatch(db: Db, matchId: string, input: CorrectionBody, options: { stored?: StoredReplyScope } = {}) {
  const mutate = async (tx: DbTransaction): Promise<{ correct: CorrectionResult }> => ({ correct: await correctMatchInTx(tx, matchId, input) });
  return options.stored ? runStoredMatchMutation(db, options.stored, mutate) : runMatchMutation(db, mutate);
}

/**
 * The knock-on preview of a referee's correction (SCO-012 item 3, #415), in its own transaction with bounded lock waits.
 * Read only: a conflict answers 409 with the match's current state, as the correction would.
 */
export async function previewCorrection(db: Db, matchId: string, input: CorrectionBody) {
  const read = async (tx: DbTransaction): Promise<{ preview: KnockOnPreview }> => {
    await tx.execute(sql`SELECT set_config('lock_timeout', ${`${START_LOCK_TIMEOUT_MS}ms`}, true)`);
    return { preview: await previewCorrectionInTx(tx, matchId, input) };
  };
  try {
    return await runMatchMutation(db, read);
  } catch (err) {
    if (isLockTimeout(err)) throw new MatchBusyError();
    throw err;
  }
}
