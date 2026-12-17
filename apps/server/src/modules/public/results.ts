import { isSetFinished, playerMatchResult, walkoverResult, type FinishedMatch } from '@tournaments/rules';

export interface GameRow {
  matchId: string;
  index: number;
  pointsA: number;
  pointsB: number;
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

/** Sets won by A and B: from the rules for a counted match, otherwise the finished sets (a live match), null when nothing is known. */
export function setsWon(match: MatchRow, games: readonly GameRow[]): { a: number | null; b: number | null } {
  const finished = toFinishedMatch(match, games);
  if (finished) {
    const a = playerMatchResult(finished, finished.player1Id);
    const b = playerMatchResult(finished, finished.player2Id);
    return { a: a ? a.setsFor : null, b: b ? b.setsFor : null };
  }
  if (match.status === 'cancelled' || match.status === 'scheduled' || match.status === 'called') return { a: null, b: null };
  if (FINAL.has(match.status)) return { a: null, b: null }; // final but a player or the winner is gone
  let a = 0;
  let b = 0;
  for (const g of games) {
    if (!isSetFinished(g.pointsA, g.pointsB)) continue;
    if (g.pointsA > g.pointsB) a++;
    else b++;
  }
  return { a, b };
}

/** Points to show per set: a flagged walkover has none (RUL-014 AC3), so its 0:0 sets are not listed. */
export function setsToShow(match: MatchRow, games: readonly GameRow[]): Array<{ pointsA: number; pointsB: number }> {
  const list = [...games].sort((x, y) => x.index - y.index).map((g) => ({ pointsA: g.pointsA, pointsB: g.pointsB }));
  if (match.status === 'walkover' && list.every((s) => s.pointsA === 0 && s.pointsB === 0)) return [];
  return list;
}
