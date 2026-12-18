import { walkoverResult, type FinishedMatch } from '@tournaments/rules';
import { setsWonBySide } from '../../lib/match-sets.js';

export interface GameRow {
  matchId: string;
  index: number;
  pointsA: number;
  pointsB: number;
  /**
   * When the set was confirmed. Null for the set in play: starting a match or a set stores its open row (start-match.ts,
   * confirm-set.ts) and only finished sets are results (ADR 0006). Left out by readers of final matches only.
   */
  endedAt?: Date | null;
}

export interface MatchRow {
  id: string;
  status: 'scheduled' | 'called' | 'in_play' | 'completed' | 'walkover' | 'retired' | 'cancelled';
  bestOf: number;
  playerAId: string | null;
  playerBId: string | null;
  winnerId: string | null;
}

const FINAL = new Set(['completed', 'walkover', 'retired']);

function isBestOf(n: number): n is 3 | 5 | 7 {
  return n === 3 || n === 5 || n === 7;
}

/**
 * The finished match the rules package counts (RUL-008, RUL-014), or null when it does not count:
 * not final, a player or the winner missing. A walkover counts what `walkoverResult` returns (the sets
 * needed and no points) unless 11-0 points were stored; a retirement keeps its sets, unfinished set included.
 */
export function toFinishedMatch(match: MatchRow, games: readonly GameRow[]): FinishedMatch | null {
  if (!FINAL.has(match.status) || !match.playerAId || !match.playerBId || !match.winnerId) return null;
  if (match.winnerId !== match.playerAId && match.winnerId !== match.playerBId) return null;
  const stored = games.map((g) => ({ player1Points: g.pointsA, player2Points: g.pointsB }));
  const isWalkover = match.status === 'walkover';
  let sets: readonly { player1Points: number; player2Points: number }[] = stored;
  if (isWalkover) {
    const hasPoints = stored.some((s) => s.player1Points !== 0 || s.player2Points !== 0);
    if (!hasPoints) {
      if (!isBestOf(match.bestOf)) return null;
      sets = walkoverResult(match.winnerId === match.playerAId ? 1 : 2, match.bestOf);
    }
  }
  return {
    player1Id: match.playerAId,
    player2Id: match.playerBId,
    winnerId: match.winnerId,
    isWalkover,
    isRetirement: match.status === 'retired',
    retiredPlayerId: null,
    sets,
  };
}

/**
 * The stored sets that are results: the open set of a match in play is left out (#999), so a public match lists only
 * its finished sets and the live points of the set in play come from the live feed. A retirement keeps its unfinished
 * set, which is part of its result.
 */
export function resultGames(match: MatchRow, games: readonly GameRow[]): readonly GameRow[] {
  if (match.status === 'retired') return games;
  return games.filter((g) => g.endedAt !== null);
}

/** Sets won by A and B, counted by the one shared helper (lib/match-sets.ts, DSH-003, RUL-014): a deleted player does not blank the other side. */
export function setsWon(match: MatchRow, games: readonly GameRow[]): { a: number | null; b: number | null } {
  return setsWonBySide(match, resultGames(match, games).map((g) => ({ pointsA: g.pointsA, pointsB: g.pointsB })));
}

/** Points to show per set: a flagged walkover has none (RUL-014 AC3), so its 0:0 sets are not listed. */
export function setsToShow(match: MatchRow, games: readonly GameRow[]): Array<{ pointsA: number; pointsB: number }> {
  const list = [...resultGames(match, games)].sort((x, y) => x.index - y.index).map((g) => ({ pointsA: g.pointsA, pointsB: g.pointsB }));
  if (match.status === 'walkover' && list.every((s) => s.pointsA === 0 && s.pointsB === 0)) return [];
  return list;
}
