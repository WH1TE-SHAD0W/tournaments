import { describe, expect, it } from 'vitest';
import { calculateMatchPoints, rankGroup, resolveRankingCriteria, DEFAULT_RANKING_CRITERIA, GroupPlayerStats, RankingCriterion } from './standings';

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

  it('RUL-008 AC1: a clear group is ranked best first with no tie', () => {
    const res = rankGroup([p3, p1, p4, p2]);
    expect(res.ranking).toEqual(['p1', 'p2', 'p3', 'p4']);
    expect(res.tiedGroups).toEqual([]);
  });

  it('RUL-008 AC2: The order of these criteria is configurable per tournament', () => {
    const customCriteria: RankingCriterion[] = ['point_diff', 'matches_won', 'set_diff', 'head_to_head'];
    const res = rankGroup([p1, p2], customCriteria);
    expect(res.ranking).toEqual(['p1', 'p2']);
  });

  it('RUL-008 AC3: Head-to-head between more than two tied players uses only the matches among them', () => {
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
    expect(res.ranking[3]).toBe('D');
  });

  it('RUL-008 AC4: A tie the criteria cannot break is returned as a tie, flagged for the admin and never broken silently', () => {
    const identical1: GroupPlayerStats = { playerId: 'a', matchesWon: 1, matchesPlayed: 1, setsWon: 3, setsLost: 0, pointsWon: 33, pointsLost: 0 };
    const identical2: GroupPlayerStats = { playerId: 'b', matchesWon: 1, matchesPlayed: 1, setsWon: 3, setsLost: 0, pointsWon: 33, pointsLost: 0 };

    const res = rankGroup([identical1, identical2], ['matches_won', 'set_diff', 'point_diff', 'head_to_head']);
    expect(res.tiedGroups).toEqual([['a', 'b']]);
    expect(res.ranking).toEqual(['a', 'b']);
  });
});

describe('Group ranking tie-breaks, owner order of 2026-12-19 (RUL-008)', () => {
  type Rec = { matchesWon: number; matchesLost: number; setsWon: number; setsLost: number; pointsWon: number; pointsLost: number };
  const stat = (
    playerId: string,
    o: { pts?: number; won?: number; played?: number; sets?: [number, number]; points?: [number, number]; h2h?: Record<string, Rec> },
  ): GroupPlayerStats => ({
    playerId,
    standingsPoints: o.pts ?? 0,
    matchesWon: o.won ?? 0,
    matchesPlayed: o.played ?? 0,
    setsWon: o.sets?.[0] ?? 0,
    setsLost: o.sets?.[1] ?? 0,
    pointsWon: o.points?.[0] ?? 0,
    pointsLost: o.points?.[1] ?? 0,
    h2hAgainst: o.h2h ?? {},
  });
  const rec = (won: boolean, sets: [number, number], points: [number, number]): Rec => ({
    matchesWon: won ? 1 : 0, matchesLost: won ? 0 : 1, setsWon: sets[0], setsLost: sets[1], pointsWon: points[0], pointsLost: points[1],
  });

  it('RUL-008 AC1: the default order is standings points, set difference, point difference, head-to-head, points ratio', () => {
    expect(DEFAULT_RANKING_CRITERIA).toEqual(['standings_points', 'set_diff', 'point_diff', 'head_to_head', 'point_ratio']);
  });

  it('RUL-008 AC1: standings points come first, so more points ranks higher than an equal number of wins', () => {
    // Both won once; A also lost a played match (2 + 1 = 3 points), B has played one match (2 points).
    const a = stat('A', { pts: 3, won: 1, played: 2, sets: [2, 2], points: [40, 40] });
    const b = stat('B', { pts: 2, won: 1, played: 1, sets: [2, 0], points: [22, 10] });
    expect(rankGroup([b, a]).ranking).toEqual(['A', 'B']);
    expect(rankGroup([b, a]).tiedGroups).toEqual([]);
  });

  it('RUL-008 AC1: a walkover loss (0 points) ranks below a played loss (1 point) with the same wins', () => {
    const played = stat('A', { pts: 3, won: 1, played: 2, sets: [3, 2], points: [50, 50] });
    const walkover = stat('B', { pts: 2, won: 1, played: 2, sets: [3, 2], points: [50, 50] });
    expect(rankGroup([walkover, played]).ranking).toEqual(['A', 'B']);
  });

  it('RUL-008 AC1: equal points, sets and point difference are separated by the points ratio', () => {
    // +2 both: 22:20 (1.1) and 12:10 (1.2); they have not played each other yet.
    const a = stat('A', { pts: 2, won: 1, played: 1, sets: [2, 1], points: [22, 20] });
    const b = stat('B', { pts: 2, won: 1, played: 1, sets: [2, 1], points: [12, 10] });
    const res = rankGroup([a, b]);
    expect(res.ranking).toEqual(['B', 'A']);
    expect(res.tiedGroups).toEqual([]);
  });

  it('RUL-008 AC1: head-to-head comes before the points ratio', () => {
    const a = stat('A', { pts: 3, won: 1, played: 2, sets: [3, 3], points: [60, 58], h2h: { B: rec(true, [2, 1], [30, 28]) } });
    const b = stat('B', { pts: 3, won: 1, played: 2, sets: [3, 3], points: [32, 30], h2h: { A: rec(false, [1, 2], [28, 30]) } });
    // B has the better ratio (32/30 > 60/58) but A won their match.
    expect(rankGroup([b, a]).ranking).toEqual(['A', 'B']);
  });

  it('RUL-008 AC1 Default: x:0 is above every finite ratio, more won first between two; 0:0 counts as 1', () => {
    const only: RankingCriterion[] = ['point_ratio'];
    const big = stat('A', { points: [22, 0] });
    const small = stat('B', { points: [11, 0] });
    const finite = stat('C', { points: [30, 1] });
    const none = stat('D', { points: [0, 0] });
    const even = stat('E', { points: [10, 10] });
    const res = rankGroup([none, finite, small, even, big], only);
    expect(res.ranking).toEqual(['A', 'B', 'C', 'D', 'E']);
    expect(res.tiedGroups).toEqual([['D', 'E']]);
  });

  it('RUL-008 AC1 Default: ratios are compared exactly, with no rounding', () => {
    const only: RankingCriterion[] = ['point_ratio'];
    // 1000001/1000000 and 1000002/1000001 differ only in the 13th decimal.
    const a = stat('A', { points: [1000001, 1000000] });
    const b = stat('B', { points: [1000002, 1000001] });
    expect(rankGroup([b, a], only).ranking).toEqual(['A', 'B']);
    expect(rankGroup([a, stat('C', { points: [2000002, 2000000] })], only).tiedGroups).toEqual([['A', 'C']]);
  });

  it('RUL-008 AC2: matches won stays a criterion the admin can choose', () => {
    const a = stat('A', { pts: 3, won: 1, played: 2 });
    const b = stat('B', { pts: 2, won: 1, played: 1 });
    expect(rankGroup([b, a], ['matches_won']).tiedGroups).toEqual([['B', 'A']]);
  });

  it('RUL-008 AC2 Default: the earlier default order or nothing stored is item 1\'s order with matches won last; a shorter order is completed', () => {
    const full = [...DEFAULT_RANKING_CRITERIA, 'matches_won'];
    expect(resolveRankingCriteria(['matches_won', 'set_diff', 'point_diff', 'head_to_head'])).toEqual(full);
    expect(resolveRankingCriteria(null)).toEqual(full);
    expect(resolveRankingCriteria([])).toEqual(full);
    expect(resolveRankingCriteria(['head_to_head', 'matches_won'])).toEqual(['head_to_head', 'matches_won', 'standings_points', 'set_diff', 'point_diff', 'point_ratio']);
    expect(resolveRankingCriteria(['set_diff', 'point_diff', 'head_to_head', 'matches_won'])).toEqual(['set_diff', 'point_diff', 'head_to_head', 'matches_won', 'standings_points', 'point_ratio']);
    // A full order is kept as it is.
    const mine: RankingCriterion[] = ['matches_won', 'point_ratio', 'head_to_head', 'point_diff', 'set_diff', 'standings_points'];
    expect(resolveRankingCriteria(mine)).toEqual(mine);
  });

  it('RUL-008 AC3: players the mini-table leaves level are compared again on their own match', () => {
    // A beat B, B beat C, C beat A; all level overall (best of 5). In the mini-table C is best on sets (+2); A and B are level
    // (-1 sets, -3 points each), and A beat B, so A is second.
    const a = stat('A', { pts: 5, won: 2, played: 3, sets: [6, 4], points: [100, 90], h2h: { B: rec(true, [3, 1], [40, 35]), C: rec(false, [0, 3], [25, 33]) } });
    const b = stat('B', { pts: 5, won: 2, played: 3, sets: [6, 4], points: [100, 90], h2h: { A: rec(false, [1, 3], [35, 40]), C: rec(true, [3, 2], [50, 48]) } });
    const c = stat('C', { pts: 5, won: 2, played: 3, sets: [6, 4], points: [100, 90], h2h: { A: rec(true, [3, 0], [33, 25]), B: rec(false, [2, 3], [48, 50]) } });
    const d = stat('D', { pts: 3, won: 0, played: 3, sets: [0, 6], points: [40, 66] });
    const res = rankGroup([d, b, a, c], ['standings_points', 'set_diff', 'point_diff', 'head_to_head']);
    expect(res.ranking).toEqual(['C', 'A', 'B', 'D']);
    expect(res.tiedGroups).toEqual([]);
  });

  it('RUL-008 AC3: while the group is being played, only the matches played so far among them count', () => {
    // A and B are level and have not met; C lost to A. In a three-way tie only A has a mini-table win.
    const a = stat('A', { pts: 3, won: 1, played: 2, sets: [3, 3], points: [50, 50], h2h: { C: rec(true, [2, 1], [25, 22]) } });
    const b = stat('B', { pts: 3, won: 1, played: 2, sets: [3, 3], points: [50, 50], h2h: {} });
    const c = stat('C', { pts: 3, won: 1, played: 2, sets: [3, 3], points: [50, 50], h2h: { A: rec(false, [1, 2], [22, 25]) } });
    const res = rankGroup([b, c, a], ['standings_points', 'set_diff', 'point_diff', 'head_to_head']);
    expect(res.ranking).toEqual(['A', 'B', 'C']);
    expect(res.tiedGroups).toEqual([]);
  });

  it('RUL-008 AC4: a cycle that every criterion leaves level is returned as a tie, never broken by order', () => {
    const r = (won: boolean): Rec => rec(won, won ? [2, 1] : [1, 2], won ? [30, 30] : [30, 30]);
    const a = stat('A', { pts: 4, won: 1, played: 2, sets: [3, 3], points: [60, 60], h2h: { B: r(true), C: r(false) } });
    const b = stat('B', { pts: 4, won: 1, played: 2, sets: [3, 3], points: [60, 60], h2h: { C: r(true), A: r(false) } });
    const c = stat('C', { pts: 4, won: 1, played: 2, sets: [3, 3], points: [60, 60], h2h: { A: r(true), B: r(false) } });
    const res = rankGroup([c, a, b]);
    expect(res.tiedGroups).toEqual([['C', 'A', 'B']]);
    expect(res.ranking).toEqual(['C', 'A', 'B']);
  });
});
