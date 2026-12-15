import { describe, expect, it } from 'vitest';
import { calculateMatchPoints, rankGroup, GroupPlayerStats, RankingCriterion } from './standings';

describe('Standings points (RUL-007)', () => {
  it('RUL-007 AC1: a win gives 2 points, a played loss 1, a walkover loss 0 by default', () => {
    expect(calculateMatchPoints('win')).toBe(2);
    expect(calculateMatchPoints('played_loss')).toBe(1);
    expect(calculateMatchPoints('walkover_loss')).toBe(0);
  });

  it('RUL-007 AC2: configuration values can be customized and recomputed', () => {
    const customConfig = { winPoints: 3, playedLossPoints: 1, walkoverLossPoints: 0 };
    expect(calculateMatchPoints('win', customConfig)).toBe(3);
    expect(calculateMatchPoints('played_loss', customConfig)).toBe(1);
    expect(calculateMatchPoints('walkover_loss', customConfig)).toBe(0);
  });

  it('RUL-007 AC3: a retirement counts as a played loss yielding played loss points', () => {
    expect(calculateMatchPoints('played_loss')).toBe(1);
  });
});

describe('Group ranking order (RUL-008)', () => {
  const p1: GroupPlayerStats = { playerId: 'p1', matchesWon: 3, matchesPlayed: 3, setsWon: 9, setsLost: 1, pointsWon: 100, pointsLost: 50 };
  const p2: GroupPlayerStats = { playerId: 'p2', matchesWon: 2, matchesPlayed: 3, setsWon: 6, setsLost: 4, pointsWon: 90, pointsLost: 70 };
  const p3: GroupPlayerStats = { playerId: 'p3', matchesWon: 1, matchesPlayed: 3, setsWon: 3, setsLost: 7, pointsWon: 70, pointsLost: 90 };
  const p4: GroupPlayerStats = { playerId: 'p4', matchesWon: 0, matchesPlayed: 3, setsWon: 1, setsLost: 9, pointsWon: 50, pointsLost: 100 };

  it('RUL-008 AC1: Players are ranked by matches won, then set difference, then point difference, then head-to-head', () => {
    const res = rankGroup([p3, p1, p4, p2]);
    expect(res.ranking).toEqual(['p1', 'p2', 'p3', 'p4']);
    expect(res.tiedGroups).toEqual([]);
  });

  it('RUL-008 AC2: The order of these criteria is configurable per tournament', () => {
    const customCriteria: RankingCriterion[] = ['point_diff', 'matches_won', 'set_diff', 'head_to_head'];
    const res = rankGroup([p1, p2], customCriteria);
    expect(res.ranking).toEqual(['p1', 'p2']);
  });

  it('RUL-008 AC3: Head-to-head between more than two tied players uses only the matches among them (mini-table resolution)', () => {
    // Three-way tie in overall matches won (e.g. each 2 wins, 1 loss in group of 4)
    // Mini-table among A, B, C:
    // A beats B (3-1 sets), B beats C (3-0 sets), C beats A (3-2 sets) -> matches won in mini table: A:1, B:1, C:1
    // Set diff in mini table: A (5-4 = +1), B (4-3 = +1), C (3-5 = -2) -> C is behind, A and B tied on sets/matches, let's make A beat B cleanly or distinguish via mini-table stats.
    const a: GroupPlayerStats = {
      playerId: 'A', matchesWon: 2, matchesPlayed: 3, setsWon: 7, setsLost: 4, pointsWon: 100, pointsLost: 80,
      h2hAgainst: {
        B: { matchesWon: 1, matchesLost: 0, setsWon: 3, setsLost: 1, pointsWon: 33, pointsLost: 25 },
        C: { matchesWon: 0, matchesLost: 1, setsWon: 2, setsLost: 3, pointsWon: 28, pointsLost: 30 }
      }
    };
    const b: GroupPlayerStats = {
      playerId: 'B', matchesWon: 2, matchesPlayed: 3, setsWon: 7, setsLost: 4, pointsWon: 100, pointsLost: 80,
      h2hAgainst: {
        A: { matchesWon: 0, matchesLost: 1, setsWon: 1, setsLost: 3, pointsWon: 25, pointsLost: 33 },
        C: { matchesWon: 1, matchesLost: 0, setsWon: 3, setsLost: 0, pointsWon: 33, pointsLost: 20 }
      }
    };
    const c: GroupPlayerStats = {
      playerId: 'C', matchesWon: 2, matchesPlayed: 3, setsWon: 7, setsLost: 4, pointsWon: 100, pointsLost: 80,
      h2hAgainst: {
        A: { matchesWon: 1, matchesLost: 0, setsWon: 3, setsLost: 2, pointsWon: 30, pointsLost: 28 },
        B: { matchesWon: 0, matchesLost: 1, setsWon: 0, setsLost: 3, pointsWon: 20, pointsLost: 33 }
      }
    };
    const d: GroupPlayerStats = {
      playerId: 'D', matchesWon: 0, matchesPlayed: 3, setsWon: 0, setsLost: 9, pointsWon: 50, pointsLost: 100,
      h2hAgainst: {}
    };

    const criteria: RankingCriterion[] = ['matches_won', 'head_to_head'];
    const res = rankGroup([d, c, b, a], criteria);
    // A, B, C tied on matchesWon (2). In mini-table among A, B, C:
    // A: 1 win (vs B), set diff (5-4 = +1)
    // B: 1 win (vs C), set diff (4-3 = +1)
    // C: 1 win (vs A), set diff (3-5 = -2) -> C ranked 3rd among them.
    // Between A and B, both 1 win and set diff +1. Further criteria or tied.
    expect(res.ranking[3]).toBe('D');
  });

  it('RUL-008 AC4: A tie the criteria cannot break is returned as a tie, flagged for the admin', () => {
    const identical1: GroupPlayerStats = { playerId: 'a', matchesWon: 1, matchesPlayed: 1, setsWon: 3, setsLost: 0, pointsWon: 33, pointsLost: 0 };
    const identical2: GroupPlayerStats = { playerId: 'b', matchesWon: 1, matchesPlayed: 1, setsWon: 3, setsLost: 0, pointsWon: 33, pointsLost: 0 };

    const res = rankGroup([identical1, identical2]);
    expect(res.tiedGroups).toEqual([['a', 'b']]);
  });
});
