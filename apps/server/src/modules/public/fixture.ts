import type { PublicFixture } from './schemas.js';
import { setsToShow, setsWon, type GameRow, type MatchRow } from './results.js';

export interface FixtureRow extends MatchRow {
  stage: 'group' | 'playoff' | 'decider';
  round: number;
  playerAName: string | null;
  playerBName: string | null;
  tableLabel: string | null;
}

/** One public match, built field by field: names, scores, table label, status and called state only. */
export function buildFixture(row: FixtureRow, games: readonly GameRow[]): PublicFixture {
  const won = setsWon(row, games);
  return {
    id: row.id,
    stage: row.stage,
    round: row.round,
    status: row.status,
    called: row.status === 'called',
    playerA: row.playerAId && row.playerAName !== null ? { id: row.playerAId, name: row.playerAName } : null,
    playerB: row.playerBId && row.playerBName !== null ? { id: row.playerBId, name: row.playerBName } : null,
    sets: setsToShow(row, games),
    setsWonA: won.a,
    setsWonB: won.b,
    winnerId: row.winnerId,
    tableLabel: row.tableLabel,
  };
}

export function groupGames(rows: readonly GameRow[]): Map<string, GameRow[]> {
  const byMatch = new Map<string, GameRow[]>();
  for (const g of rows) {
    const list = byMatch.get(g.matchId) ?? [];
    list.push(g);
    byMatch.set(g.matchId, list);
  }
  return byMatch;
}
