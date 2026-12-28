import { describe, expect, it } from 'vitest';
import { groupTable, playerMatchResult, rankGroup, type FinishedMatch, type GroupPlayerStats, type RankingCriterion } from './index.js';

/** The stats `rankGroup` takes, from finished matches, counted as the server counts them. */
function statsOf(ids: readonly string[], matches: readonly FinishedMatch[]): GroupPlayerStats[] {
  const rows = new Map(groupTable(ids, matches).map((r) => [r.playerId, r]));
  return ids.map((id) => {
    const r = rows.get(id)!;
    const h2hAgainst = Object.fromEntries(matches.flatMap((m) => {
      const mine = playerMatchResult(m, id);
      if (!mine) return [];
      return [[m.player1Id === id ? m.player2Id : m.player1Id, {
        matchesWon: mine.won ? 1 : 0, matchesLost: mine.won ? 0 : 1, setsWon: mine.setsFor, setsLost: mine.setsAgainst,
        pointsWon: mine.pointsFor, pointsLost: mine.pointsAgainst,
      }]];
    }));
    return { playerId: id, matchesWon: r.won, matchesPlayed: r.played, setsWon: r.setsFor, setsLost: r.setsAgainst, pointsWon: r.pointsFor, pointsLost: r.pointsAgainst, h2hAgainst };
  });
}
/** `won` beat `lost` with these sets, from the winner's side. */
const beat = (won: string, lost: string, ...sets: Array<[number, number]>): FinishedMatch => ({
  player1Id: won, player2Id: lost, winnerId: won, sets: sets.map(([player1Points, player2Points]) => ({ player1Points, player2Points })),
});
const straight = (won: string, lost: string) => beat(won, lost, [11, 5], [11, 5], [11, 5]);
const rank = (ids: string, matches: readonly FinishedMatch[], criteria?: readonly RankingCriterion[]) => rankGroup(statsOf([...ids], matches), criteria);
const names = (rows: ReadonlyArray<{ playerId: string }>) => rows.map((r) => r.playerId).join('');

/** #1650's example: A, C and E have 3 wins each; C has better sets in the group than E. */
const EXAMPLE = [
  beat('A', 'C', [11, 4], [11, 4], [11, 3]),
  beat('E', 'A', [11, 5], [11, 5], [9, 11], [10, 12], [11, 6]),
  beat('C', 'E', [11, 5], [11, 5], [3, 11], [11, 5]),
  beat('A', 'B', [11, 5], [5, 11], [5, 11], [11, 5], [11, 5]), beat('A', 'D', [11, 5], [5, 11], [5, 11], [11, 5], [11, 5]),
  straight('C', 'B'), beat('C', 'D', [11, 5], [5, 11], [11, 5], [11, 5]),
  beat('E', 'B', [11, 5], [5, 11], [11, 5], [11, 5]), beat('E', 'D', [11, 5], [5, 11], [5, 11], [11, 5], [11, 5]),
  straight('B', 'D'),
];

describe('RUL-008 AC6: the ranking returns the small tables it used', () => {
  it('RUL-008 AC3, AC6: the example of #1650 ranks A, E, C and returns their one small table, sets then points deciding', () => {
    const stats = statsOf([...'ABCDE'], EXAMPLE);
    const setDiff = (id: string) => stats.filter((p) => p.playerId === id).map((p) => p.setsWon - p.setsLost)[0];
    expect([setDiff('C'), setDiff('E')]).toEqual([4, 2]);
    const res = rankGroup(stats);
    expect(res.ranking).toEqual(['A', 'E', 'C', 'B', 'D']);
    expect(res.smallTables).toEqual([{
      rows: [
        { playerId: 'A', played: 2, won: 1, lost: 1, setsFor: 5, setsAgainst: 3, pointsFor: 72, pointsAgainst: 63 },
        { playerId: 'E', played: 2, won: 1, lost: 1, setsFor: 4, setsAgainst: 5, pointsFor: 78, pointsAgainst: 75 },
        { playerId: 'C', played: 2, won: 1, lost: 1, setsFor: 3, setsAgainst: 4, pointsFor: 47, pointsAgainst: 59 },
      ],
      steps: [{ by: 'sets', playerIds: ['A', 'E', 'C'] }, { by: 'points', playerIds: ['E', 'C'] }],
      level: false,
    }]);
  });

  it('RUL-008 AC3, AC6: five level on wins, three of them then level on sets and points: a second table with only their matches', () => {
    // Everyone wins 2 of 4; only D v E goes to a third set.
    const res = rank('ABCDE', [
      beat('A', 'B', [11, 5], [11, 5]), beat('B', 'C', [11, 5], [11, 5]), beat('C', 'A', [11, 5], [11, 5]),
      beat('A', 'D', [11, 5], [11, 5]), beat('E', 'A', [11, 5], [11, 5]),
      beat('B', 'D', [11, 5], [11, 5]), beat('E', 'B', [11, 5], [11, 5]),
      beat('D', 'C', [11, 5], [11, 5]), beat('C', 'E', [11, 5], [11, 5]),
      beat('D', 'E', [11, 5], [5, 11], [11, 5]),
    ]);
    // Sets among all five: A, B and C level (0), E +1 (5-4), D -1 (4-5).
    expect(res.smallTables.map((t) => [names(t.rows), t.level])).toEqual([['EABCD', false], ['ABC', true]]);
    expect(res.smallTables[0]!.steps).toEqual([{ by: 'sets', playerIds: ['E', 'A', 'B', 'C', 'D'] }]);
    expect(res.smallTables[1]!.rows.map((r) => [r.played, r.won, r.setsFor, r.setsAgainst, r.pointsFor, r.pointsAgainst])).toEqual([
      [2, 1, 2, 2, 32, 32], [2, 1, 2, 2, 32, 32], [2, 1, 2, 2, 32, 32],
    ]);
    expect(res.tiedGroups).toEqual([['A', 'B', 'C']]);
  });

  it('RUL-008 AC6: two players a small table leaves level are returned as a table of their one match', () => {
    // C is +2 on sets; A and B are both -1 and level on points, and A beat B.
    const res = rank('BAC', [
      beat('A', 'B', [11, 9], [11, 9], [7, 11], [11, 6]),
      beat('B', 'C', [11, 9], [11, 9], [9, 11], [8, 11], [11, 8]),
      beat('C', 'A', [11, 8], [11, 8], [11, 9]),
    ]);
    expect(res.ranking).toEqual(['C', 'A', 'B']);
    expect(res.smallTables.map((t) => names(t.rows))).toEqual(['CAB', 'AB']);
    expect(res.smallTables[1]).toMatchObject({ level: false, rows: [{ won: 1, setsFor: 3, setsAgainst: 1 }, { won: 0 }] });
  });

  it('RUL-008 AC3, AC6: one point of difference separates the last step', () => {
    const res = rank('ABC', [beat('A', 'B', [11, 5], [11, 5]), beat('B', 'C', [11, 5], [11, 5]), beat('C', 'A', [11, 5], [11, 6])]);
    expect(res.ranking).toEqual(['A', 'B', 'C']);
    expect(res.smallTables[0]!.steps.map((s) => s.by)).toEqual(['points']);
  });

  it('RUL-008 AC4, AC6: a table that separates nobody says so, and the tie stays a tie', () => {
    const res = rank('ABC', [straight('A', 'B'), straight('B', 'C'), straight('C', 'A')]);
    expect(res.smallTables).toMatchObject([{ level: true, steps: [] }]);
    expect(res.tiedGroups).toEqual([['A', 'B', 'C']]);
  });

  it('RUL-008 AC6: a plain tie of two players returns no small table', () => {
    const res = rank('ABC', [straight('A', 'B'), straight('B', 'C')]);
    expect(rank('AB', [straight('A', 'B')], ['head_to_head']).smallTables).toEqual([]);
    expect(res.smallTables).toEqual([]);
  });

  it('RUL-008 AC2, AC6: with sets before head-to-head only the players still level after sets get a small table', () => {
    const order: RankingCriterion[] = ['win_pct', 'set_diff', 'head_to_head', 'point_diff'];
    // A and C are +4 on the group's sets, E +2: only A and C are still level (A beat C), so there is no table of three.
    const pair = rank('ABCDE', EXAMPLE, order);
    expect(pair.ranking.slice(0, 3)).toEqual(['A', 'C', 'E']);
    expect(pair.smallTables).toEqual([]);
    const cycle = rank('ABCD', [straight('A', 'B'), straight('B', 'C'), beat('C', 'A', [11, 5], [11, 5], [11, 6]), straight('A', 'D'), straight('B', 'D'), straight('C', 'D')], order);
    expect(cycle.smallTables.map((t) => names(t.rows))).toEqual([names(cycle.ranking.slice(0, 3).map((playerId) => ({ playerId })))]);
  });

  it('RUL-008 AC6, RUL-014 AC3: a flagged walkover between tied players counts the sets needed and no points', () => {
    const walkover: FinishedMatch = { player1Id: 'A', player2Id: 'B', winnerId: 'A', isWalkover: true, sets: [{ player1Points: 0, player2Points: 0 }, { player1Points: 0, player2Points: 0 }] };
    const res = rank('ABC', [walkover, beat('B', 'C', [11, 5], [11, 5]), beat('C', 'A', [11, 5], [11, 5])]);
    expect(res.ranking).toEqual(['B', 'C', 'A']);
    expect(res.smallTables[0]!.rows.find((r) => r.playerId === 'A')).toEqual({ playerId: 'A', played: 2, won: 1, lost: 1, setsFor: 2, setsAgainst: 2, pointsFor: 10, pointsAgainst: 22 });
  });
});
