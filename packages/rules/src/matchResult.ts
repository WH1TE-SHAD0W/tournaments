/**
 * One finished match seen from one player: the single place that turns a match into won, sets and
 * points, shared by the group table (RUL-008) and the cross-group comparison (RUL-009).
 */

import type { FinishedMatch } from './groupTable.js';

export interface PlayerMatchResult {
  readonly won: boolean;
  readonly setsFor: number;
  readonly setsAgainst: number;
  readonly pointsFor: number;
  readonly pointsAgainst: number;
}

/**
 * The result of `match` for `playerId`, or null when the match does not count for them: the player is
 * not in it, or it has no winner among the two players (a match that is not finished is not played; RUL scoring keeps
 * finished matches only).
 *
 * - Sets: a set goes to the higher score. A walkover credits the winner with the sets needed
 *   (`sets.length`, as `walkoverResult` records them: 2-0, 3-0 or 4-0) and the loser with none
 *   (RUL-014 AC1, AC3), whatever the recorded points.
 * - Points: as recorded. A flagged walkover records none; the 11-0 mode records 11 per set.
 * - A retirement keeps the sets and points played (RUL-014 AC2); an unfinished set counts for the
 *   one who led, by its points.
 */
export function playerMatchResult(match: FinishedMatch, playerId: string): PlayerMatchResult | null {
  const first = match.player1Id === playerId;
  if (!first && match.player2Id !== playerId) return null;
  if (match.winnerId !== match.player1Id && match.winnerId !== match.player2Id) return null;
  const won = match.winnerId === playerId;
  let setsFor = 0;
  let setsAgainst = 0;
  let pointsFor = 0;
  let pointsAgainst = 0;
  for (const s of match.sets) {
    const a = first ? s.player1Points : s.player2Points;
    const b = first ? s.player2Points : s.player1Points;
    pointsFor += a;
    pointsAgainst += b;
    if (!match.isWalkover) {
      if (a > b) setsFor++;
      else if (b > a) setsAgainst++;
    }
  }
  if (match.isWalkover) {
    if (won) setsFor = match.sets.length;
    else setsAgainst = match.sets.length;
  }
  return { won, setsFor, setsAgainst, pointsFor, pointsAgainst };
}
