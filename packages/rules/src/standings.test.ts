import { describe, expect, it } from 'vitest';
import { groupTable, type FinishedMatch } from './groupTable';
import { playerMatchResult } from './matchResult';
import { calculateMatchPoints, rankGroup, resolveRankingCriteria, DEFAULT_RANKING_CRITERIA, GroupPlayerStats, RankingCriterion, StoredRankingCriterion } from './standings';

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
    const customCriteria: RankingCriterion[] = ['point_diff', 'win_pct', 'set_diff', 'head_to_head'];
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

    const criteria: RankingCriterion[] = ['win_pct', 'head_to_head'];
    const res = rankGroup([d, c, b, a], criteria);
    expect(res.ranking[3]).toBe('D');
  });

  it('RUL-008 AC4: A tie the criteria cannot break is returned as a tie, flagged for the admin and never broken silently', () => {
    const identical1: GroupPlayerStats = { playerId: 'a', matchesWon: 1, matchesPlayed: 1, setsWon: 3, setsLost: 0, pointsWon: 33, pointsLost: 0 };
    const identical2: GroupPlayerStats = { playerId: 'b', matchesWon: 1, matchesPlayed: 1, setsWon: 3, setsLost: 0, pointsWon: 33, pointsLost: 0 };

    const res = rankGroup([identical1, identical2], ['win_pct', 'set_diff', 'point_diff', 'head_to_head']);
    expect(res.tiedGroups).toEqual([['a', 'b']]);
    expect(res.ranking).toEqual(['a', 'b']);
  });
});

describe('Group ranking tie-breaks, owner revised order of 2026-12-19 (RUL-008)', () => {
  type Rec = { matchesWon: number; matchesLost: number; setsWon: number; setsLost: number; pointsWon: number; pointsLost: number };
  const stat = (
    playerId: string,
    o: { won?: number; played?: number; sets?: [number, number]; points?: [number, number]; h2h?: Record<string, Rec> },
  ): GroupPlayerStats => ({
    playerId,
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

  it('RUL-008 AC1: the default order is win percentage, head-to-head, set difference, point difference', () => {
    expect(DEFAULT_RANKING_CRITERIA).toEqual(['win_pct', 'head_to_head', 'set_diff', 'point_diff']);
  });

  it('RUL-008 AC1: win percentage counts the matches played so far: 2 of 2 is above 2 of 3', () => {
    const a = stat('A', { won: 2, played: 3, sets: [5, 2], points: [80, 60] });
    const b = stat('B', { won: 2, played: 2, sets: [4, 1], points: [50, 45] });
    expect(rankGroup([a, b]).ranking).toEqual(['B', 'A']);
  });

  it('RUL-008 AC1 Default: no counted match is 0%, and percentages are compared exactly (1 of 3 equals 2 of 6)', () => {
    const none = stat('N', { won: 0, played: 0 });
    const lost = stat('L', { won: 0, played: 2, sets: [0, 4], points: [10, 44] });
    // 0% both: set difference decides, and N (0) is above L (-4).
    expect(rankGroup([lost, none], ['win_pct', 'set_diff']).ranking).toEqual(['N', 'L']);
    const third = stat('T', { won: 1, played: 3 });
    const sixth = stat('S', { won: 2, played: 6 });
    expect(rankGroup([third, sixth], ['win_pct']).tiedGroups).toEqual([['T', 'S']]);
  });

  it('RUL-008 AC1: head-to-head comes before set difference', () => {
    // Level on win percentage; B has the better set difference but A won their match.
    const a = stat('A', { won: 1, played: 2, sets: [2, 2], points: [40, 40], h2h: { B: rec(true, [2, 1], [30, 28]) } });
    const b = stat('B', { won: 1, played: 2, sets: [3, 2], points: [50, 40], h2h: { A: rec(false, [1, 2], [28, 30]) } });
    expect(rankGroup([b, a]).ranking).toEqual(['A', 'B']);
  });

  it('RUL-008 AC1: players who have not met are separated by set difference, then point difference', () => {
    const a = stat('A', { won: 1, played: 1, sets: [2, 1], points: [30, 20] });
    const b = stat('B', { won: 1, played: 1, sets: [2, 0], points: [22, 10] });
    const c = stat('C', { won: 1, played: 1, sets: [2, 1], points: [30, 25] });
    const res = rankGroup([c, a, b]);
    expect(res.ranking).toEqual(['B', 'A', 'C']);
    expect(res.tiedGroups).toEqual([]);
  });

  it('RUL-008 AC2: the order is configurable; set difference first puts the better sets on top', () => {
    const a = stat('A', { won: 2, played: 2, sets: [4, 2], points: [44, 30] });
    const b = stat('B', { won: 1, played: 2, sets: [3, 0], points: [33, 20] });
    expect(rankGroup([a, b], ['set_diff', 'win_pct']).ranking).toEqual(['B', 'A']);
  });

  it('RUL-008 AC2 Default: the earlier default list reads as today\'s default, "matches won" as win percentage, a shorter order is completed', () => {
    const full = [...DEFAULT_RANKING_CRITERIA];
    expect(resolveRankingCriteria(['matches_won', 'set_diff', 'point_diff', 'head_to_head'])).toEqual(full);
    expect(resolveRankingCriteria(null)).toEqual(full);
    expect(resolveRankingCriteria([])).toEqual(full);
    const old: StoredRankingCriterion[] = ['set_diff', 'matches_won', 'point_diff', 'head_to_head'];
    expect(resolveRankingCriteria(old)).toEqual(['set_diff', 'win_pct', 'point_diff', 'head_to_head']);
    expect(resolveRankingCriteria(['point_diff'])).toEqual(['point_diff', 'win_pct', 'head_to_head', 'set_diff']);
    expect(resolveRankingCriteria(['matches_won', 'win_pct'])).toEqual(['win_pct', 'head_to_head', 'set_diff', 'point_diff']);
    const mine: RankingCriterion[] = ['point_diff', 'set_diff', 'head_to_head', 'win_pct'];
    expect(resolveRankingCriteria(mine)).toEqual(mine);
  });

  it('RUL-008 AC3: players the mini-table leaves level are compared again on their own match', () => {
    // A beat B, B beat C, C beat A; all level on win percentage (best of 5). In the mini-table C is best on sets (+2); A and B
    // are level (-1 sets, -3 points each), and A beat B, so A is second.
    const a = stat('A', { won: 2, played: 3, sets: [6, 4], points: [98, 95], h2h: { B: rec(true, [3, 1], [40, 35]), C: rec(false, [0, 3], [25, 33]) } });
    const b = stat('B', { won: 2, played: 3, sets: [7, 5], points: [118, 115], h2h: { A: rec(false, [1, 3], [35, 40]), C: rec(true, [3, 2], [50, 48]) } });
    const c = stat('C', { won: 2, played: 3, sets: [8, 3], points: [114, 102], h2h: { A: rec(true, [3, 0], [33, 25]), B: rec(false, [2, 3], [48, 50]) } });
    const d = stat('D', { won: 0, played: 3, sets: [0, 9], points: [81, 99] });
    const res = rankGroup([d, b, a, c]);
    expect(res.ranking).toEqual(['C', 'A', 'B', 'D']);
    expect(res.tiedGroups).toEqual([]);
  });

  it('RUL-008 AC3: while the group is being played, only the matches played so far among them count', () => {
    // A, B and C are level; only A v C is played among them. A has the one mini-table win; B (0) is above C (-1 set).
    const a = stat('A', { won: 1, played: 2, sets: [3, 3], points: [50, 50], h2h: { C: rec(true, [2, 1], [25, 22]) } });
    const b = stat('B', { won: 1, played: 2, sets: [3, 3], points: [50, 50], h2h: {} });
    const c = stat('C', { won: 1, played: 2, sets: [3, 3], points: [50, 50], h2h: { A: rec(false, [1, 2], [22, 25]) } });
    const res = rankGroup([b, c, a]);
    expect(res.ranking).toEqual(['A', 'B', 'C']);
    expect(res.tiedGroups).toEqual([]);
  });

  it('RUL-008 AC4: a cycle that every criterion leaves level is returned as a tie, never broken by order', () => {
    const r = (won: boolean): Rec => rec(won, won ? [2, 1] : [1, 2], [30, 30]);
    const a = stat('A', { won: 1, played: 2, sets: [3, 3], points: [60, 60], h2h: { B: r(true), C: r(false) } });
    const b = stat('B', { won: 1, played: 2, sets: [3, 3], points: [60, 60], h2h: { C: r(true), A: r(false) } });
    const c = stat('C', { won: 1, played: 2, sets: [3, 3], points: [60, 60], h2h: { A: r(true), B: r(false) } });
    const res = rankGroup([c, a, b]);
    expect(res.tiedGroups).toEqual([['C', 'A', 'B']]);
    expect(res.ranking).toEqual(['C', 'A', 'B']);
  });

  /** The stats `rankGroup` takes, from finished matches, counted as the server counts them (groupTable, playerMatchResult). */
  const statsOf = (ids: string[], matches: FinishedMatch[]): GroupPlayerStats[] => {
    const rows = new Map(groupTable(ids, matches).map((r) => [r.playerId, r]));
    return ids.map((id) => {
      const r = rows.get(id)!;
      const h2h: Record<string, Rec> = {};
      for (const m of matches) {
        const mine = playerMatchResult(m, id);
        if (!mine) continue;
        const opp = m.player1Id === id ? m.player2Id : m.player1Id;
        h2h[opp] = rec(mine.won, [mine.setsFor, mine.setsAgainst], [mine.pointsFor, mine.pointsAgainst]);
      }
      return { playerId: id, matchesWon: r.won, matchesPlayed: r.played, setsWon: r.setsFor, setsLost: r.setsAgainst, pointsWon: r.pointsFor, pointsLost: r.pointsAgainst, h2hAgainst: h2h };
    });
  };
  const played = (w: string, l: string): FinishedMatch => ({ player1Id: w, player2Id: l, winnerId: w, sets: [{ player1Points: 11, player2Points: 5 }, { player1Points: 11, player2Points: 5 }] });
  const walkover = (w: string, l: string): FinishedMatch => ({ player1Id: w, player2Id: l, winnerId: w, isWalkover: true, sets: [{ player1Points: 0, player2Points: 0 }, { player1Points: 0, player2Points: 0 }] });

  it('RUL-008 AC1 Default: a walkover counts as a played match for both players and as a win for the one who got it', () => {
    // A got a walkover from B; B beat C; C has played once. Win percentage: A 1/1, B 1/2, C 0/1.
    const stats = statsOf(['C', 'B', 'A'], [walkover('A', 'B'), played('B', 'C')]);
    expect(stats.map((p) => [p.playerId, p.matchesWon, p.matchesPlayed])).toEqual([['C', 0, 1], ['B', 1, 2], ['A', 1, 1]]);
    expect(rankGroup(stats).ranking).toEqual(['A', 'B', 'C']);
  });

  it('RUL-008 AC3: in the mini-table a walkover counts as a won match', () => {
    // A > B by walkover, B > C, C > A: level on win percentage (1/2 each). In the mini-table each has one win; sets are A +0
    // (2-0 walkover, 0-2), B +0 (0-2, 2-0), C +0; points A -12, B +12, C 0 (a walkover counts no points). So B, C, A.
    const stats = statsOf(['A', 'B', 'C'], [walkover('A', 'B'), played('B', 'C'), played('C', 'A')]);
    expect(stats.find((p) => p.playerId === 'A')!.h2hAgainst!.B!.matchesWon).toBe(1);
    expect(rankGroup(stats).ranking).toEqual(['B', 'C', 'A']);
  });
});
