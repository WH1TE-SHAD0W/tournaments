/**
 * Group table and ranking rules (RUL-008).
 */

import { calculateMatchPoints, StandingsPointsConfig } from './standings';

export interface FinishedSet {
  readonly player1Points: number;
  readonly player2Points: number;
}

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
 * Computes the group table from players and finished matches (RUL-008 AC1).
 * Ranking order: matches won (points), then set difference, then point difference.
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

    let p1Sets = 0;
    let p2Sets = 0;
    let p1Pts = 0;
    let p2Pts = 0;

    for (const set of match.sets) {
      p1Pts += set.player1Points;
      p2Pts += set.player2Points;
      if (set.player1Points > set.player2Points) {
        p1Sets++;
      } else if (set.player2Points > set.player1Points) {
        p2Sets++;
      }
    }

    p1.setsFor += p1Sets;
    p1.setsAgainst += p2Sets;
    p2.setsFor += p2Sets;
    p2.setsAgainst += p1Sets;

    p1.pointsFor += p1Pts;
    p1.pointsAgainst += p2Pts;
    p2.pointsFor += p2Pts;
    p2.pointsAgainst += p1Pts;

    p1.played++;
    p2.played++;

    const wId = match.winnerId;
    if (wId === match.player1Id) {
      p1.won++;
      p2.lost++;
      p1.points += calculateMatchPoints('win', config);
      p2.points += match.isWalkover ? calculateMatchPoints('walkover_loss', config) : calculateMatchPoints('played_loss', config);
    } else if (wId === match.player2Id) {
      p2.won++;
      p1.lost++;
      p2.points += calculateMatchPoints('win', config);
      p1.points += match.isWalkover ? calculateMatchPoints('walkover_loss', config) : calculateMatchPoints('played_loss', config);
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
