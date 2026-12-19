/**
 * Group table and ranking rules (RUL-008).
 */

import { calculateMatchPoints, StandingsPointsConfig } from './standings.js';
import { FinishedSet } from './matchState.js';
import { playerMatchResult } from './matchResult.js';

export type { FinishedSet };

export interface FinishedMatch {
  readonly player1Id: string;
  readonly player2Id: string;
  readonly winnerId?: string | null;
  readonly isWalkover?: boolean;
  readonly isRetirement?: boolean;
  readonly retiredPlayerId?: string | null;
  readonly sets: readonly FinishedSet[];
}

export interface GroupTableRow {
  readonly playerId: string;
  readonly played: number;
  readonly won: number;
  readonly lost: number;
  readonly points: number;
  readonly setsFor: number;
  readonly setsAgainst: number;
  readonly setsDiff: number;
  readonly pointsFor: number;
  readonly pointsAgainst: number;
  readonly pointsDiff: number;
}

/**
 * Computes the group table rows (RUL-007 points, matches, sets and points for and against) from players and finished
 * matches. The rows are only the figures: the group's order is `rankGroup` (RUL-008), never this function's row order.
 */
export function groupTable(
  playerIds: readonly string[],
  matches: readonly FinishedMatch[],
  config: StandingsPointsConfig = {}
): readonly GroupTableRow[] {
  const map = new Map<string, {
    played: number;
    won: number;
    lost: number;
    points: number;
    setsFor: number;
    setsAgainst: number;
    pointsFor: number;
    pointsAgainst: number;
  }>();

  for (const id of playerIds) {
    map.set(id, {
      played: 0,
      won: 0,
      lost: 0,
      points: 0,
      setsFor: 0,
      setsAgainst: 0,
      pointsFor: 0,
      pointsAgainst: 0,
    });
  }

  for (const match of matches) {
    const p1 = map.get(match.player1Id);
    const p2 = map.get(match.player2Id);
    if (!p1 || !p2) continue;
    const r1 = playerMatchResult(match, match.player1Id);
    const r2 = playerMatchResult(match, match.player2Id);
    if (!r1 || !r2) continue; // no winner: not a finished match

    p1.setsFor += r1.setsFor;
    p1.setsAgainst += r1.setsAgainst;
    p2.setsFor += r2.setsFor;
    p2.setsAgainst += r2.setsAgainst;

    p1.pointsFor += r1.pointsFor;
    p1.pointsAgainst += r1.pointsAgainst;
    p2.pointsFor += r2.pointsFor;
    p2.pointsAgainst += r2.pointsAgainst;

    p1.played++;
    p2.played++;

    const loss = match.isWalkover ? 'walkover_loss' : 'played_loss';
    if (r1.won) {
      p1.won++;
      p2.lost++;
      p1.points += calculateMatchPoints('win', config);
      p2.points += calculateMatchPoints(loss, config);
    } else if (r2.won) {
      p2.won++;
      p1.lost++;
      p2.points += calculateMatchPoints('win', config);
      p1.points += calculateMatchPoints(loss, config);
    }
  }

  const rows: GroupTableRow[] = [];
  for (const [playerId, stats] of map.entries()) {
    rows.push({
      playerId,
      played: stats.played,
      won: stats.won,
      lost: stats.lost,
      points: stats.points,
      setsFor: stats.setsFor,
      setsAgainst: stats.setsAgainst,
      setsDiff: stats.setsFor - stats.setsAgainst,
      pointsFor: stats.pointsFor,
      pointsAgainst: stats.pointsAgainst,
      pointsDiff: stats.pointsFor - stats.pointsAgainst,
    });
  }

  rows.sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (b.setsDiff !== a.setsDiff) return b.setsDiff - a.setsDiff;
    if (b.pointsDiff !== a.pointsDiff) return b.pointsDiff - a.pointsDiff;
    return a.playerId.localeCompare(b.playerId, 'sk');
  });

  return rows;
}
