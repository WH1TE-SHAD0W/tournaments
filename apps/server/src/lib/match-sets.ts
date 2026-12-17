/**
 * The one place that counts the sets each side won in a stored match, for the CSV export (ADM-007)
 * and the public pages (DSH-003, via results.ts). It works by side: A and B are the two sides of the
 * match, not player ids, so a player who was deleted on request (their id is set to null, RUL/PRV)
 * does not blank the other side's count. The rules package (playerMatchResult, RUL-014) does the
 * counting; this helper only turns the stored match into its input.
 */

import { isSetFinished, playerMatchResult, walkoverResult, type FinishedMatch } from '@tournaments/rules';

export type Side = 'A' | 'B';

export interface StoredMatchForSets {
  status: string;
  bestOf: number;
  playerAId: string | null;
  playerBId: string | null;
  winnerId: string | null;
}

export interface StoredSetForSets {
  pointsA: number;
  pointsB: number;
}

export interface SetsWonBySide {
  a: number | null;
  b: number | null;
}

const NONE: SetsWonBySide = { a: null, b: null };

function isBestOf(value: number): value is 3 | 5 | 7 {
  return value === 3 || value === 5 || value === 7;
}

/** The side that won, or null when the winner is not one of the match's players (gone, or not set). */
export function winnerSide(match: StoredMatchForSets): Side | null {
  if (match.winnerId === null) return null;
  if (match.winnerId === match.playerAId) return 'A';
  if (match.winnerId === match.playerBId) return 'B';
  return null;
}

/** Sets won by A and by B among the given sets, a set going to the higher score (no winner needed). */
function countSides(sets: readonly StoredSetForSets[]): SetsWonBySide {
  let a = 0;
  let b = 0;
  for (const s of sets) {
    if (s.pointsA > s.pointsB) a += 1;
    else if (s.pointsB > s.pointsA) b += 1;
  }
  return { a, b };
}

/**
 * Sets for both sides from playerMatchResult, the match given by side. Without a winner the rules
 * return no result, so the sets are counted directly (a retirement needs no winner to count its sets).
 */
function countByRules(
  winner: Side | null,
  sets: readonly StoredSetForSets[],
  flags: { isWalkover?: boolean; isRetirement?: boolean },
): SetsWonBySide {
  if (winner === null) return countSides(sets);
  const finished: FinishedMatch = {
    player1Id: 'A',
    player2Id: 'B',
    winnerId: winner,
    isWalkover: flags.isWalkover,
    isRetirement: flags.isRetirement,
    sets: sets.map((s) => ({ player1Points: s.pointsA, player2Points: s.pointsB })),
  };
  const a = playerMatchResult(finished, 'A');
  const b = playerMatchResult(finished, 'B');
  return { a: a ? a.setsFor : null, b: b ? b.setsFor : null };
}

/**
 * Sets won by side A and side B for one stored match, shared by the export and the public pages:
 * - a walkover counts only through its winner's side: the sets needed (`walkoverResult`, 2-0, 3-0, 4-0)
 *   unless 11-0 points were stored; with no winner side it counts nothing (RUL-014 AC1, AC3);
 * - a completed or retired match counts its sets as played, the unfinished set of a retirement for the
 *   one who led; it needs no winner (RUL-014 AC2);
 * - a live match counts its finished sets so far;
 * - a scheduled, called or cancelled match counts no sets (DSH-003 default: cancelled matches are not
 *   played).
 */
export function setsWonBySide(match: StoredMatchForSets, sets: readonly StoredSetForSets[]): SetsWonBySide {
  const winner = winnerSide(match);
  switch (match.status) {
    case 'walkover': {
      if (winner === null) return NONE;
      const hasPoints = sets.some((s) => s.pointsA !== 0 || s.pointsB !== 0);
      if (hasPoints) return countByRules(winner, sets, { isWalkover: true });
      if (!isBestOf(match.bestOf)) return NONE;
      return countByRules(winner, walkoverResult(winner === 'A' ? 1 : 2, match.bestOf).map((s) => ({
        pointsA: s.player1Points,
        pointsB: s.player2Points,
      })), { isWalkover: true });
    }
    case 'completed':
      return countByRules(winner, sets, {});
    case 'retired':
      return countByRules(winner, sets, { isRetirement: true });
    case 'in_play': {
      const finished = sets.filter((s) => isSetFinished(s.pointsA, s.pointsB));
      return countSides(finished);
    }
    default:
      return NONE;
  }
}
