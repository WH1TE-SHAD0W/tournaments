import { randomUUID } from 'node:crypto';
import { and, eq, ne } from 'drizzle-orm';
import { z } from 'zod';
import { setsNeededToWin, validateScore, type FinishedSet } from '@tournaments/rules';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import type { DbTransaction } from '../../lib/events.js';
import { auditService } from '../audit/service.js';
import { divisions } from '../divisions/schema.js';
import { lockDivisions } from '../divisions/service.js';
import { emitBracketChanged, emitMatchFinished, emitStandingsChanged } from '../live/service.js';
import { advanceBracket } from './advance-bracket.js';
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
 * one side reaches the sets needed (400 VALIDATION_ERROR otherwise, nothing written). A correction that changes the
 * winner of a playoff or decider match, and a group match's winner change once the division has a playoff or decider
 * match, is refused with 409 CORRECTION_WINNER_BLOCKED: the knock-on preview of SCO-012 item 3 is not built yet (#415).
 * A stage that is over is 409 INVALID_STATE, so the phone can tell the two apart. A group match's standings otherwise
 * follow the new result.
 *
 * Writes: the set rows are replaced (the old start and end stamps are kept by index), the winner is set, the version is
 * raised (one guarded UPDATE). The match keeps the name of the referee who scored it. Then the table's `match` refresh (when the match
 * had a table) and the standings or bracket refresh go out, as a finish does, and one audit entry `match.correct` records
 * who (`referee: <typed name>`), when (its `createdAt`), the old and the new sets and the winner (SCO-012 AC2). The audit
 * entry holds no player names.
 */
export async function correctMatchInTx(tx: DbTransaction, matchId: string, input: CorrectionBody): Promise<CorrectionResult> {
  // Unlocked read, only to find the division whose group lock comes first (the lock order of divisions/service.ts).
  const [scope] = await tx.select({ divisionId: matches.divisionId }).from(matches).where(eq(matches.id, matchId)).limit(1);
  if (!scope) throw new AppError(404, ERROR_CODES.NOT_FOUND);
  // SCO-012 AC1: the same division lock updateDivisionStage takes, so a stage change either commits before this
  // read (and the correction is refused) or waits for this transaction to finish.
  await lockDivisions(tx as unknown as Db, [scope.divisionId]);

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
  // A winner change moves a result that the bracket or the tie decider already depends on: refused until the
  // knock-on preview exists (#415). A group match is refused the same way once any decider or playoff match of the
  // division exists, as playoffBegun(anyDecider) does for the advance rule (RUL-006).
  if (winnerId !== m.winnerId) {
    if (m.stage !== 'group') throw new MatchConflictError(matchId, ERROR_CODES.CORRECTION_WINNER_BLOCKED);
    const [later] = await tx
      .select({ id: matches.id })
      .from(matches)
      .where(and(eq(matches.divisionId, m.divisionId), ne(matches.stage, 'group')))
      .limit(1);
    if (later) throw new MatchConflictError(matchId, ERROR_CODES.CORRECTION_WINNER_BLOCKED);
  }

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
    await advanceBracket(tx, div.tournamentId); // BRK-005/BRK-006: the bracket and its placings follow the result
    await emitBracketChanged(tx, target);
  } else await emitStandingsChanged(tx, target);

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
    after: { version: updated.version, status: 'completed', winner, sets: wins, games: storedGames },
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
