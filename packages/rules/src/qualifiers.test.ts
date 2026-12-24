import { describe, expect, it } from 'vitest';
import { qualifiers, type QualifiersResult, type RankedGroup } from './qualifiers';
import type { FinishedMatch } from './groupTable';
import { createSeededRng } from './rng';
import { rankGroup, type GroupPlayerStats } from './standings';

/** A finished best-of-5 match won 3-0; `loserPoints` per set. */
function win(winner: string, loser: string, loserPoints = 5): FinishedMatch {
  return {
    player1Id: winner,
    player2Id: loser,
    winnerId: winner,
    sets: [0, 1, 2].map(() => ({ player1Points: 11, player2Points: loserPoints })),
  };
}

/** A group whose players are named `<id>1`, `<id>2`, ...; the better ranked always wins unless `results` says otherwise. */
function group(groupId: string, size: number, results: FinishedMatch[] | 'round-robin' = 'round-robin', loserPoints = 5): RankedGroup {
  const ranking = Array.from({ length: size }, (_, i) => `${groupId}${i + 1}`);
  const matches: FinishedMatch[] = [];
  if (results === 'round-robin') {
    for (let i = 0; i < size; i++) for (let j = i + 1; j < size; j++) matches.push(win(ranking[i], ranking[j], loserPoints));
  } else {
    matches.push(...results);
  }
  return { groupId, ranking, matches, unresolvedTies: [] };
}

/** A best-of-5 match: the winner takes 3 sets, the loser `loserSets`. */
function five(winner: string, loser: string, loserSets: number): FinishedMatch {
  return {
    player1Id: winner,
    player2Id: loser,
    winnerId: winner,
    sets: [
      ...Array.from({ length: 3 }, () => ({ player1Points: 11, player2Points: 5 })),
      ...Array.from({ length: loserSets }, () => ({ player1Points: 5, player2Points: 11 })),
    ],
  };
}

function ok(r: ReturnType<typeof qualifiers>): QualifiersResult {
  if (!r.ok) throw new Error(`unexpected error ${r.error}`);
  return r;
}
const ids = (r: QualifiersResult) => r.qualifiers.map((q) => q.playerId);

describe('qualifiers (RUL-009)', () => {
  it('RUL-009 AC1: 5 groups, top 2 per group gives 10 qualifiers', () => {
    const r = ok(qualifiers(['A', 'B', 'C', 'D', 'E'].map((g) => group(g, 4)), { perGroup: 2 }));
    expect(r.qualifiers).toHaveLength(10);
    expect(r.qualifiers.filter((x) => x.position === 1)).toHaveLength(5);
    expect(r.qualifiers.filter((x) => x.position === 2)).toHaveLength(5);
  });

  it('RUL-009 AC1: 3 groups, top 2 per group gives 6 qualifiers, winners before runners-up', () => {
    const r = ok(qualifiers(['A', 'B', 'C'].map((g) => group(g, 4)), { perGroup: 2 }));
    expect(ids(r)).toEqual(['A1', 'B1', 'C1', 'A2', 'B2', 'C2']);
  });

  it('RUL-009 AC1: 7 groups, top 2 per group gives 14 qualifiers', () => {
    const r = ok(qualifiers(['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((g) => group(g, 4)), { perGroup: 2 }));
    expect(r.qualifiers).toHaveLength(14);
  });

  it('RUL-009 AC1: a total that divides evenly between equal groups takes whole positions', () => {
    const r = ok(qualifiers(['A', 'B', 'C'].map((g) => group(g, 4)), { total: 6 }));
    expect(ids(r)).toEqual(['A1', 'B1', 'C1', 'A2', 'B2', 'C2']);
    expect(r.lastSpotTie).toBeNull();
  });

  it('RUL-009 AC1: a total larger than the player count returns everyone', () => {
    const r = ok(qualifiers([group('A', 3), group('B', 2)], { total: 50 }));
    expect(r.qualifiers).toHaveLength(5);
  });

  it('RUL-009 AC1: a group smaller than the per-group count gives all its players', () => {
    const r = ok(qualifiers([group('A', 4), group('B', 1)], { perGroup: 2 }));
    expect(r.qualifiers.map((x) => x.groupId)).toEqual(['A', 'B', 'A']);
  });

  it('RUL-009 AC1: rejects a negative or fractional count and repeated groups or players with a typed error', () => {
    expect(qualifiers([group('A', 4)], { perGroup: -1 })).toEqual({ ok: false, error: 'invalid_count' });
    expect(qualifiers([group('A', 4)], { total: 1.5 })).toEqual({ ok: false, error: 'invalid_count' });
    expect(qualifiers([group('A', 4), group('A', 3)], { perGroup: 1 })).toEqual({ ok: false, error: 'invalid_group' });
    const twice: RankedGroup = { groupId: 'A', ranking: ['x', 'x'], matches: [], unresolvedTies: [] };
    expect(qualifiers([twice], { perGroup: 1 })).toEqual({ ok: false, error: 'invalid_group' });
  });

  it('RUL-009 AC3: seeds are numbered from 1 in order and name the group and position', () => {
    const r = ok(qualifiers(['A', 'B', 'C'].map((g) => group(g, 4)), { perGroup: 2 }));
    expect(r.qualifiers.map((x) => x.seed)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(r.qualifiers.map((x) => x.position)).toEqual([1, 1, 1, 2, 2, 2]);
    expect(r.qualifiers[0]).toEqual({ seed: 1, playerId: 'A1', groupId: 'A', position: 1 });
  });

  it('RUL-009 AC2: equal groups are compared too: the stronger winner is seed 1 whatever the group ids', () => {
    // B's winner wins every match by a wider margin than A's; the group ids do not decide.
    const r = ok(qualifiers([group('A', 4, 'round-robin', 10), group('B', 4, 'round-robin', 0)], { perGroup: 2 }));
    expect(ids(r)).toEqual(['B1', 'A1', 'B2', 'A2']);
    expect(r.ties).toEqual([]);
  });

  it('RUL-009 AC2: 3 equal groups, top 2: the best two winners are seeds 1 and 2 whatever their group ids', () => {
    // Winners' point margins: C1 best, A1 second, B1 third (the loser scores 0, 4 and 8 points per set).
    const r = ok(qualifiers([group('A', 4, 'round-robin', 4), group('B', 4, 'round-robin', 8), group('C', 4, 'round-robin', 0)], { perGroup: 2 }));
    expect(r.qualifiers.slice(0, 3).map((q) => q.playerId)).toEqual(['C1', 'A1', 'B1']);
    expect(r.qualifiers.slice(0, 2).map((q) => q.seed)).toEqual([1, 2]);
    expect(r.ties).toEqual([]);
  });

  it('RUL-009 AC2: equal groups with equal results report a tie instead of ordering by group id', () => {
    const r = ok(qualifiers(['A', 'B'].map((g) => group(g, 3)), { perGroup: 1 }));
    expect(r.ties).toEqual([
      { position: 1, players: [{ playerId: 'A1', groupId: 'A' }, { playerId: 'B1', groupId: 'B' }], seedFrom: 1, seedTo: 2 },
    ]);
  });

  it('RUL-009 AC2: the reviewer example: groups of 5, 5 and 3, total 10: X4 qualifies and Y4 does not', () => {
    const x = [five('X4', 'X5', 0), five('X1', 'X4', 2), five('X2', 'X4', 2), five('X3', 'X4', 2)];
    const y = [five('Y4', 'Y1', 2), five('Y2', 'Y4', 0), five('Y3', 'Y4', 0), five('Y5', 'Y4', 2)];
    const r = ok(qualifiers([group('X', 5, x), group('Y', 5, y), group('Z', 3)], { total: 10 }));
    // Positions 1 to 3 take 9 places; for the 10th, X4 (1 of 4, set difference 0) is ahead of Y4 (1 of 4, set difference -6).
    expect(r.qualifiers).toHaveLength(10);
    expect(r.qualifiers[9]).toMatchObject({ playerId: 'X4', position: 4 });
    expect(ids(r)).not.toContain('Y4');
    expect(r.lastSpotTie).toBeNull();
  });

  it('input check: a match with a player outside the group is invalid_group', () => {
    const stray: RankedGroup = { groupId: 'A', ranking: ['a1', 'a2'], matches: [win('a1', 'zz')], unresolvedTies: [] };
    expect(qualifiers([stray], { perGroup: 1 })).toEqual({ ok: false, error: 'invalid_group' });
  });

  it('RUL-009 AC2: uneven groups: results against the last-placed player of the larger group are ignored', () => {
    // A has 4 players, B has 3. A2 beat A3 and A4 and lost to A1; B2 beat B3 (11-0 in every set) and lost to B1.
    const a: FinishedMatch[] = [win('A1', 'A2'), win('A1', 'A3'), win('A1', 'A4'), win('A2', 'A3'), win('A2', 'A4'), win('A3', 'A4')];
    const b: FinishedMatch[] = [win('B1', 'B2'), win('B1', 'B3'), win('B2', 'B3', 0)];
    const r = ok(qualifiers([group('A', 4, a), group('B', 3, b)], { perGroup: 2 }));
    // Without the exclusion A2 (2 of 3) would lead B2 (1 of 2). With A4 left out both are 1 of 2 with equal sets,
    // and B2's 11-0 win gives B2 the better point difference. A1 and B1 are equal and reported as a tie.
    expect(ids(r)).toEqual(['A1', 'B1', 'B2', 'A2']);
    expect(r.ties.map((t) => t.position)).toEqual([1]); // A1 and B1 are equal, and reported as such
  });

  it('RUL-009 AC2: win percentage is compared first, as an exact fraction', () => {
    // Two groups of 6. A1 won 2 of 3 played, B1 won 3 of 5 played: 2/3 is above 3/5.
    const a = [win('A1', 'A2'), win('A1', 'A3'), win('A4', 'A1')];
    const b = [win('B1', 'B2'), win('B1', 'B3'), win('B1', 'B4'), win('B5', 'B1'), win('B6', 'B1')];
    const r = ok(qualifiers([group('A', 6, a), group('B', 6, b)], { total: 3 }));
    expect(ids(r).slice(0, 2)).toEqual(['A1', 'B1']);
    // 1 of 2 and 2 of 4 are the same fraction: tied on percentage and, with equal sets and points, a reported tie.
    const c = [win('C1', 'C2'), win('C3', 'C1')];
    const d = [win('D1', 'D2'), win('D1', 'D3'), win('D4', 'D1'), win('D5', 'D1')];
    const t = ok(qualifiers([group('C', 6, c), group('D', 6, d)], { total: 1 }));
    expect(t.lastSpotTie?.players.map((p) => p.playerId).sort()).toEqual(['C1', 'D1']);
  });

  it('RUL-009 AC2: then set difference, then point difference', () => {
    // Same record (one win in two against the players that stay); B2 lost a set in its win, A2 did not.
    const a = [win('A1', 'A2'), win('A2', 'A3'), win('A1', 'A3'), win('A1', 'A4'), win('A2', 'A4'), win('A3', 'A4')];
    const twoOne: FinishedMatch = { player1Id: 'B2', player2Id: 'B3', winnerId: 'B2', sets: [{ player1Points: 11, player2Points: 5 }, { player1Points: 5, player2Points: 11 }, { player1Points: 11, player2Points: 5 }] };
    const b = [win('B1', 'B2'), win('B1', 'B3'), twoOne];
    const bySets = ok(qualifiers([group('A', 4, a), group('B', 3, b)], { perGroup: 2 }));
    expect(ids(bySets).slice(2)).toEqual(['A2', 'B2']); // A2 3-0 and B2 2-1 in their wins: A2 ahead on set difference
    // Same sets, different points.
    const a2 = [win('A1', 'A2'), win('A2', 'A3', 2), win('A1', 'A3'), win('A1', 'A4'), win('A2', 'A4'), win('A3', 'A4')];
    const b2 = [win('B1', 'B2'), win('B1', 'B3'), win('B2', 'B3', 9)];
    const byPoints = ok(qualifiers([group('A', 4, a2), group('B', 3, b2)], { perGroup: 2 }));
    expect(ids(byPoints).slice(2)).toEqual(['A2', 'B2']);
  });

  it('RUL-009 AC2: a flagged walkover win counts the sets needed and no points; a retirement keeps the sets and points played', () => {
    // Both seconds are 1 won of 2 against the players that stay. A2's win is a flagged walkover (best of 5: 3-0 in sets,
    // no points); B2's win is a normal 3-0 with 11-0 in every set.
    const walkover: FinishedMatch = { player1Id: 'A2', player2Id: 'A3', winnerId: 'A2', isWalkover: true, sets: [{ player1Points: 0, player2Points: 0 }, { player1Points: 0, player2Points: 0 }, { player1Points: 0, player2Points: 0 }] };
    const a = [win('A1', 'A2'), win('A1', 'A3'), win('A1', 'A4'), walkover, win('A2', 'A4'), win('A3', 'A4')];
    const normal = win('B2', 'B3', 0);
    const b = [win('B1', 'B2'), win('B1', 'B3'), normal];
    const w = ok(qualifiers([group('A', 4, a), group('B', 3, b)], { perGroup: 2 }));
    // Equal sets (a 3-0 win and a 0-3 loss on both sides); no points on the walkover, +33 on the normal win: B2 ahead.
    expect(ids(w).slice(2)).toEqual(['B2', 'A2']);
    // A retirement keeps the sets and points played: the retiring A3 led 6-4 in the second set.
    const retirement: FinishedMatch = { player1Id: 'A2', player2Id: 'A3', winnerId: 'A2', isRetirement: true, retiredPlayerId: 'A3', sets: [{ player1Points: 11, player2Points: 9 }, { player1Points: 4, player2Points: 6 }] };
    const a2 = [win('A1', 'A2'), win('A1', 'A3'), win('A1', 'A4'), retirement, win('A2', 'A4'), win('A3', 'A4')];
    const b2 = [win('B1', 'B2'), win('B1', 'B3'), win('B2', 'B3', 9)]; // +6 points, 3-0 in sets
    const x = ok(qualifiers([group('A', 4, a2), group('B', 3, b2)], { perGroup: 2 }));
    // A2's counted results: lost 0-3 to A1, won 1-1 on sets by retirement: set difference -2. B2: lost 0-3, won 3-0: 0. B2 ahead.
    expect(ids(x).slice(2)).toEqual(['B2', 'A2']);
  });

  it('RUL-009 AC2: groups that differ by more than one player lose their last-placed players until all are as big as the smallest', () => {
    // A has 5 players, B has 3. Results against A4 and A5 are ignored, so A2 has only A1 and A3 to count.
    const a = [win('A1', 'A2'), win('A2', 'A3'), win('A2', 'A4'), win('A2', 'A5'), win('A1', 'A3')];
    const b = [win('B1', 'B2'), win('B2', 'B3')];
    const r = ok(qualifiers([group('A', 5, a), group('B', 3, b)], { perGroup: 2 }));
    // A2 counts 1 won of 2 (A4 and A5 are left out); B2 counts 1 won of 2. Equal in sets and points: reported tie.
    expect(r.ties).toEqual([{ position: 2, players: [{ playerId: 'A2', groupId: 'A' }, { playerId: 'B2', groupId: 'B' }], seedFrom: 3, seedTo: 4 }]);
  });

  it('RUL-009 AC2: the last-placed players of larger groups that are compared with each other keep all their results', () => {
    // Groups of 5, 5 and 4: at position 5 only the two big groups meet and they are equal in size, so nothing is left out.
    const a = [win('A5', 'A4'), win('A1', 'A2'), win('A1', 'A3'), win('A1', 'A4'), win('A1', 'A5'), win('A2', 'A3'), win('A2', 'A4'), win('A2', 'A5'), win('A3', 'A4'), win('A3', 'A5')];
    const b = [win('B1', 'B2'), win('B1', 'B3'), win('B1', 'B4'), win('B1', 'B5'), win('B2', 'B3'), win('B2', 'B4'), win('B2', 'B5'), win('B3', 'B4'), win('B3', 'B5'), win('B4', 'B5')];
    const r = ok(qualifiers([group('A', 5, a), group('B', 5, b), group('C', 4)], { perGroup: 5 }));
    // A5 beat A4: 1 of 4 against B5's 0 of 4. If the result against A4 were ignored they would tie.
    const fifth = r.qualifiers.filter((q) => q.position === 5).map((q) => q.playerId);
    expect(fifth).toEqual(['A5', 'B5']);
  });

  it('RUL-009 AC3: a tie that remains is reported with the seeds it covers and not broken by group id', () => {
    const r = ok(qualifiers([group('A', 4), group('B', 3)], { perGroup: 2 }));
    // Both positions are equal on all three criteria (A4 is left out), so both are ties.
    expect(r.ties).toEqual([
      { position: 1, players: [{ playerId: 'A1', groupId: 'A' }, { playerId: 'B1', groupId: 'B' }], seedFrom: 1, seedTo: 2 },
      { position: 2, players: [{ playerId: 'A2', groupId: 'A' }, { playerId: 'B2', groupId: 'B' }], seedFrom: 3, seedTo: 4 },
    ]);
  });

  it('RUL-009 AC3: a tie for the last spot is held back, with the open spots, for the decider', () => {
    const r = ok(qualifiers(['A', 'B', 'C'].map((g) => group(g, 4)), { total: 5 }));
    expect(ids(r)).toEqual(['A1', 'B1', 'C1']);
    expect(r.lastSpotTie).toEqual({
      position: 2,
      spots: 2,
      players: [{ playerId: 'A2', groupId: 'A' }, { playerId: 'B2', groupId: 'B' }, { playerId: 'C2', groupId: 'C' }],
    });
  });

  it('RUL-009 AC2: a total that does not divide evenly takes the best of the same position, not the first groups', () => {
    const r = ok(qualifiers([group('A', 4, 'round-robin', 9), group('B', 4, 'round-robin', 1), group('C', 4, 'round-robin', 5)], { total: 4 }));
    // Position 2 is compared on point difference: B (loses by most) first, then C, then A; one spot is open.
    expect(ids(r)).toEqual(['B1', 'C1', 'A1', 'B2']);
    expect(r.lastSpotTie).toBeNull();
  });

  it('RUL-009 AC1: the result does not change when groups, matches or the sides of a match are shuffled', () => {
    const rng = createSeededRng(316);
    const shuffle = <T,>(xs: readonly T[]): T[] => {
      const out = [...xs];
      for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(rng.next() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
      }
      return out;
    };
    const flip = (m: FinishedMatch): FinishedMatch => ({
      ...m,
      player1Id: m.player2Id,
      player2Id: m.player1Id,
      sets: m.sets.map((s) => ({ player1Points: s.player2Points, player2Points: s.player1Points })),
    });
    for (let iter = 0; iter < 100; iter++) {
      const groups = [group('A', 4, [win('A1', 'A2'), win('A2', 'A3', 3), win('A4', 'A1')]), group('B', 3), group('C', 5, [win('C1', 'C2', 2), win('C2', 'C4', 8)]), group('D', 3)];
      const base = qualifiers(groups, { total: 6 });
      const shuffled = shuffle(groups).map((g) => ({ ...g, matches: shuffle(g.matches).map((m) => (rng.next() < 0.5 ? flip(m) : m)) }));
      expect(qualifiers(shuffled, { total: 6 })).toEqual(base);
    }
  });

  it('RUL-009 AC3: a tie for the last spot across groups names the tied players and the open spots instead of choosing', () => {
    const r = ok(qualifiers(['A', 'B', 'C', 'D'].map((g) => group(g, 4)), { total: 6 }));
    expect(ids(r)).toEqual(['A1', 'B1', 'C1', 'D1']);
    expect(r.lastSpotTie).toEqual({
      position: 2,
      spots: 2,
      players: ['A', 'B', 'C', 'D'].map((g) => ({ playerId: `${g}2`, groupId: g })),
    });
  });

  it('RUL-009 AC3: a tie inside one group that its own ranking could not settle is reported, built with rankGroup', () => {
    const stat = (playerId: string, won: number): GroupPlayerStats => ({ playerId, matchesWon: won, matchesPlayed: 3, setsWon: won * 3, setsLost: 3 - won, pointsWon: 10 * won, pointsLost: 5 });
    const ranked = rankGroup([stat('A1', 3), stat('A2', 1), stat('A3', 1), stat('A4', 0)]);
    expect(ranked.tiedGroups).toHaveLength(1);
    const a: RankedGroup = { groupId: 'A', ranking: ranked.ranking, matches: [], unresolvedTies: ranked.tiedGroups };
    const r = ok(qualifiers([a], { perGroup: 2 }));
    expect(r.groupTies).toEqual([{ groupId: 'A', players: ['A2', 'A3'], positionFrom: 2, positionTo: 3, positionsCompared: 1, qualified: 1, heldBack: true }]);
  });

  it('RUL-009 AC3: a group tie that crosses the cut is held back with its open spots and the result is not final', () => {
    const a: RankedGroup = { ...group('A', 3), unresolvedTies: [['A2', 'A3']] };
    const r = ok(qualifiers([a, group('B', 3)], { perGroup: 2 }));
    expect(r.status).toBe('ties_to_settle');
    expect(r.groupTies).toEqual([{ groupId: 'A', players: ['A2', 'A3'], positionFrom: 2, positionTo: 3, positionsCompared: 1, qualified: 1, heldBack: true }]);
    expect(ids(r)).not.toContain('A2');
    expect(ids(r)).not.toContain('A3');
    expect(ids(r)).toEqual(expect.arrayContaining(['A1', 'B1', 'B2']));
    expect(r.qualifiers.map((q) => q.seed)).toEqual([1, 2, 3]);
  });

  it('RUL-009 AC3: a tie inside one group above the last spot is reported too, because it decides seeds', () => {
    const a: RankedGroup = { ...group('A', 4), unresolvedTies: [['A1', 'A2']] };
    const r = ok(qualifiers([a, group('B', 4)], { perGroup: 3 }));
    expect(r.groupTies).toEqual([{ groupId: 'A', players: ['A1', 'A2'], positionFrom: 1, positionTo: 2, positionsCompared: 2, qualified: 2, heldBack: false }]);
    expect(r.status).toBe('ties_to_settle');
    expect(ids(r)).toEqual(expect.arrayContaining(['A1', 'A2']));
  });

  it('RUL-009 AC3: a group tie wholly below the last position compared, away from the left-out line, is not reported', () => {
    const a: RankedGroup = { ...group('A', 4), unresolvedTies: [['A3', 'A4']] };
    const r = ok(qualifiers([a, group('B', 4)], { perGroup: 2 }));
    expect(r.groupTies).toEqual([]);
    expect(r.status).toBe('seed_ties'); // the qualifiers are final, the seeds across the groups are not
  });

  it('RUL-009 AC3: two groups of 4, total 3: a circle of ties behind the winner names every player who has the claim', () => {
    const circle = (g: string): FinishedMatch[] => [
      five(`${g}1`, `${g}2`, 0), five(`${g}1`, `${g}3`, 0), five(`${g}1`, `${g}4`, 0),
      five(`${g}2`, `${g}3`, 0), five(`${g}3`, `${g}4`, 0), five(`${g}4`, `${g}2`, 0),
    ];
    const make = (g: string): RankedGroup => ({ ...group(g, 4, circle(g)), unresolvedTies: [[`${g}2`, `${g}3`, `${g}4`]] });
    const r = ok(qualifiers([make('A'), make('B')], { total: 3 }));
    expect(r.lastSpotTie?.players.map((p) => p.playerId)).toEqual(['A2', 'B2']);
    expect(r.groupTies.map((t) => [t.groupId, t.players])).toEqual([
      ['A', ['A2', 'A3', 'A4']],
      ['B', ['B2', 'B3', 'B4']],
    ]);
    // A2 and B2 are in the last-spot tie, so no member of these ties is among the qualifiers yet.
    expect(r.groupTies.every((t) => t.positionsCompared === 1 && t.qualified === 0 && !t.heldBack)).toBe(true);
  });

  it('RUL-009 AC3: groups of 5 and 4, total 3: a tie that crosses the left-out line decides who is fifth, and is reported', () => {
    // A2 lost 0-3 to A1, beat A3 3-2 and beat A4 and A5 3-0. B2 lost 0-3 to B1 and beat B3 3-0 and B4 3-1 (set difference +2).
    const a = [five('A1', 'A2', 0), five('A1', 'A3', 0), five('A1', 'A4', 0), five('A1', 'A5', 0), five('A2', 'A3', 2), five('A2', 'A4', 0), five('A2', 'A5', 0), five('A3', 'A4', 0), five('A4', 'A5', 0), five('A5', 'A3', 0)];
    const b = [five('B1', 'B2', 0), five('B1', 'B3', 0), five('B1', 'B4', 0), five('B2', 'B3', 0), five('B2', 'B4', 1), five('B3', 'B4', 0)];
    const run = (order: string[]) =>
      ok(qualifiers([{ ...group('A', 5, a), ranking: order, unresolvedTies: [['A3', 'A4', 'A5']] }, group('B', 4, b)], { total: 3 }));
    const fifthA5 = run(['A1', 'A2', 'A3', 'A4', 'A5']); // A5 is left out: A2 counts -3 +1 +3 = +1, below B2's +2
    expect(fifthA5.groupTies).toEqual([{ groupId: 'A', players: ['A3', 'A4', 'A5'], positionFrom: 3, positionTo: 5, positionsCompared: 0, qualified: 0, heldBack: false }]);
    expect(fifthA5.status).toBe('ties_to_settle');
    expect(ids(fifthA5)).toContain('B2');
    const fifthA3 = run(['A1', 'A2', 'A4', 'A5', 'A3']); // A3 is left out: A2 counts -3 +3 +3 = +3, above B2
    expect(ids(fifthA3)).toContain('A2');
    expect(ids(fifthA3)).not.toContain('B2');
  });

  it('RUL-009 AC3: two groups of 4, total 5, the top three of each in a circle: the tie is held back although the list order would let two in', () => {
    const circle = (g: string): FinishedMatch[] => [
      five(`${g}1`, `${g}2`, 0), five(`${g}2`, `${g}3`, 0), five(`${g}3`, `${g}1`, 0),
      five(`${g}1`, `${g}4`, 0), five(`${g}2`, `${g}4`, 0), five(`${g}3`, `${g}4`, 0),
    ];
    const make = (g: string): RankedGroup => ({ ...group(g, 4, circle(g)), unresolvedTies: [[`${g}1`, `${g}2`, `${g}3`]] });
    const r = ok(qualifiers([make('A'), make('B')], { total: 5 }));
    expect(r.status).toBe('ties_to_settle');
    expect(r.groupTies.map((t) => [t.groupId, t.qualified, t.heldBack])).toEqual([['A', 2, true], ['B', 2, true]]);
    expect(ids(r)).toEqual([]);
  });

  it('RUL-009 AC3: the status says whether the seeds are final: settled, seed_ties or ties_to_settle', () => {
    const settled = ok(qualifiers([group('A', 4, 'round-robin', 2), group('B', 4, 'round-robin', 6)], { perGroup: 2 }));
    expect(settled.status).toBe('settled');
    const seedTies = ok(qualifiers([group('A', 4), group('B', 4)], { perGroup: 2 }));
    expect(seedTies.status).toBe('seed_ties');
    expect(seedTies.ties.length).toBeGreaterThan(0);
    expect(seedTies.lastSpotTie).toBeNull();
    const open = ok(qualifiers([group('A', 4), group('B', 4), group('C', 4)], { total: 4 }));
    expect(open.status).toBe('ties_to_settle');
  });

  it('RUL-009 AC3: the loop: settle the group tie, run again with the settled ranking, and the result is final', () => {
    const first = ok(qualifiers([{ ...group('A', 3), unresolvedTies: [['A2', 'A3']] }, group('B', 3)], { perGroup: 2 }));
    expect(first.status).toBe('ties_to_settle');
    // The admin decides that A3 stands above A2; the settled order goes into the ranking and the tie is dropped.
    const again = ok(qualifiers([{ ...group('A', 3), ranking: ['A1', 'A3', 'A2'], unresolvedTies: [] }, group('B', 3)], { perGroup: 2 }));
    expect(again.groupTies).toEqual([]);
    expect(ids(again)).toContain('A3');
    expect(ids(again)).not.toContain('A2');
  });

  it('RUL-009 AC3: with no unresolved ties and nothing tied the result is settled, with no group ties and no last-spot tie', () => {
    const r = ok(qualifiers([group('A', 4, 'round-robin', 2), group('B', 4, 'round-robin', 6)], { perGroup: 2 }));
    expect(r.status).toBe('settled');
    expect(r.groupTies).toEqual([]);
    expect(r.lastSpotTie).toBeNull();
  });

  it('input check: a group without the unresolvedTies list is invalid_group, so a tie cannot be forgotten silently', () => {
    const missing = { groupId: 'A', ranking: ['A1', 'A2'], matches: [] } as unknown as RankedGroup;
    expect(qualifiers([missing], { perGroup: 1 })).toEqual({ ok: false, error: 'invalid_group' });
  });

  it('input check: a group tie with a player outside the group, one player, or non-consecutive positions is invalid_group', () => {
    for (const tie of [['A1', 'zz'], ['A1'], ['A1', 'A3']]) {
      const a: RankedGroup = { ...group('A', 4), unresolvedTies: [tie] };
      expect(qualifiers([a], { perGroup: 2 })).toEqual({ ok: false, error: 'invalid_group' });
    }
  });

  it('RUL-009 AC2: property: the order within a position equals an independent calculation from the requirement (seeded)', () => {
    const rng = createSeededRng(335);
    let lastSpotCases = 0;
    let groupTieCases = 0;
    let heldCases = 0;
    const pick = (k: number) => Math.floor(rng.next() * k);
    for (let iter = 0; iter < 300; iter++) {
      const groups: RankedGroup[] = [];
      const withTies = pick(2) === 0;
      const plain = pick(2) === 0; // plain: every match 3-0 to the better ranked, so ties are common
      const count = 2 + pick(3);
      for (let g = 0; g < count; g++) {
        const size = 3 + pick(4);
        const ranking = Array.from({ length: size }, (_, i) => `g${g}p${i + 1}`);
        const matches: FinishedMatch[] = [];
        for (let i = 0; i < size; i++) for (let j = i + 1; j < size; j++) {
          if (plain) {
            matches.push(win(ranking[i], ranking[j]));
            continue;
          }
          if (pick(5) === 0) continue; // not played
          const [w, l] = pick(3) === 0 ? [ranking[j], ranking[i]] : [ranking[i], ranking[j]];
          const kind = pick(6);
          if (kind === 0) {
            matches.push({ player1Id: w, player2Id: l, winnerId: w, isWalkover: true, sets: [0, 1].map(() => ({ player1Points: 0, player2Points: 0 })) });
          } else if (kind === 1) {
            matches.push({ player1Id: w, player2Id: l, winnerId: w, isRetirement: true, retiredPlayerId: l, sets: [{ player1Points: 11, player2Points: pick(10) }, { player1Points: pick(6), player2Points: pick(6) }] });
          } else {
            matches.push({ player1Id: w, player2Id: l, winnerId: w, sets: [0, 1, 2].map(() => (pick(3) === 0 ? { player1Points: pick(10), player2Points: 11 } : { player1Points: 11, player2Points: pick(10) })) });
          }
        }
        const unresolvedTies: string[][] = [];
        if (withTies && pick(2) === 0) {
          const len = 2 + pick(2);
          const from = pick(size - len + 1);
          unresolvedTies.push(ranking.slice(from, from + len));
        }
        groups.push({ groupId: `G${g}`, ranking, matches, unresolvedTies });
      }
      const maxSize = Math.max(...groups.map((g) => g.ranking.length));
      const useTotal = pick(2) === 0;
      const totalPlayers = groups.reduce((n, g) => n + g.ranking.length, 0);
      const total = pick(totalPlayers + 2);
      const r = ok(qualifiers(groups, useTotal ? { total } : { perGroup: maxSize }));

      // Reference, from the words of RUL-009 item 2.
      const expected: string[][] = [];
      for (let pos = 1; pos <= maxSize; pos++) {
        const inTier = groups.filter((g) => g.ranking.length >= pos);
        const smallest = Math.min(...inTier.map((g) => g.ranking.length));
        const rows = inTier.map((g) => {
          const me = g.ranking[pos - 1];
          let wins = 0, played = 0, sets = 0, points = 0;
          for (const m of g.matches) {
            if (m.player1Id !== me && m.player2Id !== me) continue;
            const other = m.player1Id === me ? m.player2Id : m.player1Id;
            if (g.ranking.indexOf(other) >= smallest) continue; // a last-placed player of a larger group
            played++;
            if (m.winnerId === me) wins++;
            const mine = (s: { player1Points: number; player2Points: number }) => (m.player1Id === me ? [s.player1Points, s.player2Points] : [s.player2Points, s.player1Points]);
            if (m.isWalkover) sets += (m.winnerId === me ? 1 : -1) * m.sets.length;
            for (const s of m.sets) {
              const [a, b] = mine(s);
              points += a - b;
              if (!m.isWalkover) sets += a > b ? 1 : b > a ? -1 : 0;
            }
          }
          return { id: me, group: g.groupId, wins, played, sets, points };
        });
        const better = (x: (typeof rows)[number], y: (typeof rows)[number]) => {
          const fx = x.wins * (y.played || 1), fy = y.wins * (x.played || 1);
          if (fx !== fy) return fx > fy ? -1 : 1;
          if (x.sets !== y.sets) return x.sets > y.sets ? -1 : 1;
          if (x.points !== y.points) return x.points > y.points ? -1 : 1;
          return 0;
        };
        rows.sort((x, y) => better(x, y) || (x.group < y.group ? -1 : 1));
        const blocks: string[][] = [];
        let prev: (typeof rows)[number] | null = null;
        for (const row of rows) {
          if (prev && better(prev, row) === 0) blocks[blocks.length - 1].push(row.id);
          else blocks.push([row.id]);
          prev = row;
        }
        expected.push(...blocks.map((b) => b.sort()));
      }
      // Group ties, from the words: reported when they start at or above the last position compared, or when
      // they cross the line below which a larger group's players are left out.
      // The last position compared is read off the same groups without ties (held-back players would hide it).
      const plainRun = ok(qualifiers(groups.map((g) => ({ ...g, unresolvedTies: [] })), useTotal ? { total } : { perGroup: maxSize }));
      const compared = useTotal
        ? Math.max(0, ...plainRun.qualifiers.map((q) => q.position), plainRun.lastSpotTie?.position ?? 0)
        : maxSize;
      const wantTies: string[] = [];
      for (const g of groups) {
        for (const tie of g.unresolvedTies) {
          const from = Math.min(...tie.map((id) => g.ranking.indexOf(id) + 1));
          const to = Math.max(...tie.map((id) => g.ranking.indexOf(id) + 1));
          let crosses = false;
          for (let p = 1; p <= compared; p++) {
            const small = Math.min(...groups.filter((x) => x.ranking.length >= p).map((x) => x.ranking.length));
            if (g.ranking.length > small && from <= small && small < to) crosses = true;
          }
          if (from <= compared || crosses) wantTies.push(`${g.groupId}:${tie.join(',')}`);
        }
      }
      expect(r.groupTies.map((t) => `${t.groupId}:${[...t.players].sort().join(',')}`).sort()).toEqual(
        wantTies.map((t) => { const [g, p] = t.split(':'); return `${g}:${p.split(',').sort().join(',')}`; }).sort(),
      );
      const heldIds = new Set(r.groupTies.filter((t) => t.heldBack).flatMap((t) => t.players));
      for (const id of heldIds) expect(ids(r)).not.toContain(id);
      // heldBack from the words: some but not all of the tied players are among the qualifiers (read off the run without ties).
      const inPlain = new Set(plainRun.qualifiers.map((q) => q.playerId));
      for (const t of r.groupTies) {
        const inCount = t.players.filter((id) => inPlain.has(id)).length;
        expect(t.qualified).toBe(inCount);
        expect(t.heldBack).toBe(inCount > 0 && inCount < t.players.length);
      }
      const wantStatus = r.groupTies.length > 0 || r.lastSpotTie !== null ? 'ties_to_settle' : r.ties.length > 0 ? 'seed_ties' : 'settled';
      expect(r.status).toBe(wantStatus);
      groupTieCases += r.groupTies.length;
      heldCases += r.groupTies.filter((t) => t.heldBack).length;

      // Fill the places block by block; a block that does not fit is the tie for the last spot.
      const limit = useTotal ? total : Infinity;
      const wantBlocks: string[][] = [];
      let wantLast: string[] | null = null;
      let wantSpots = 0;
      let used = 0;
      for (const block of expected) {
        if (used >= limit) break;
        if (block.length > limit - used) {
          wantLast = block;
          wantSpots = limit - used;
          break;
        }
        wantBlocks.push(block);
        used += block.length;
      }
      const actual: string[][] = [];
      let seed = 1;
      while (seed <= r.qualifiers.length) {
        const tie = r.ties.find((t) => t.seedFrom === seed);
        const take = tie ? tie.seedTo - tie.seedFrom + 1 : 1;
        actual.push(r.qualifiers.slice(seed - 1, seed - 1 + take).map((q) => q.playerId).sort());
        seed += take;
      }
      expect(actual).toEqual(wantBlocks.map((b) => b.filter((id) => !heldIds.has(id))).filter((b) => b.length > 0));
      expect(r.lastSpotTie?.players.map((p) => p.playerId).sort() ?? null).toEqual(wantLast);
      if (wantLast) {
        expect(r.lastSpotTie?.spots).toBe(wantSpots);
        lastSpotCases++;
      }
    }
    expect(lastSpotCases).toBeGreaterThan(10);
    expect(groupTieCases).toBeGreaterThan(30);
    expect(heldCases).toBeGreaterThan(10);
  });
});

describe('qualifiers: a withdrawn player takes no place (BRK-002 Default)', () => {
  /** Group `A` of three where A1 is withdrawn: A1 won both matches, so the results against him stand. */
  const withdrawnA = (): RankedGroup => ({
    groupId: 'A',
    ranking: ['A1', 'A2', 'A3'],
    withdrawn: ['A1'],
    matches: [win('A1', 'A2'), win('A1', 'A3'), win('A2', 'A3')],
    unresolvedTies: [],
  });

  it('BRK-002 Default: per group, the next player in the same ranking moves up and the results against the withdrawn player stand', () => {
    const r = ok(qualifiers([withdrawnA(), group('B', 3)], { perGroup: 1 }));
    expect(ids(r)).toEqual(['B1', 'A2']);
    expect(r.qualifiers.find((q) => q.playerId === 'A2')).toMatchObject({ groupId: 'A', position: 1 });
    expect(ids(ok(qualifiers([withdrawnA(), group('B', 3)], { perGroup: 2 })))).toEqual(['B1', 'A2', 'B2', 'A3']);
  });

  it('BRK-002 Default: for a division total the comparison is among the players who can advance, results against the withdrawn player counted', () => {
    // A2 won against A3 only and lost to the withdrawn A1 (that loss stands): 50%. B1 is 100%.
    const r = ok(qualifiers([withdrawnA(), group('B', 3)], { total: 2 }));
    expect(ids(r)).toEqual(['B1', 'A2']);
    expect(r.status).toBe('settled');
    expect(ids(ok(qualifiers([group('A', 3), group('B', 3)], { total: 2 })))).toContain('A1'); // without the withdrawal A1 goes through
  });

  it('BRK-002 Default / RUL-009 AC2: a withdrawn last-placed player still counts for the size of the group: A1 goes through before and after B4 withdraws', () => {
    // A has 3 players, B has 4. A1 wins 11-2 11-2 twice (sets +4, points +36). B1 wins three times 11-5 11-5
    // (sets +6, points +36): without B4's results B1 has sets +4 and points +24, so A1 is first.
    const b: RankedGroup = {
      groupId: 'B', ranking: ['B1', 'B2', 'B3', 'B4'],
      matches: [win('B1', 'B2'), win('B1', 'B3'), win('B1', 'B4'), win('B2', 'B3'), win('B2', 'B4'), win('B3', 'B4')],
      unresolvedTies: [],
    };
    const am: RankedGroup = { groupId: 'A', ranking: ['A1', 'A2', 'A3'], unresolvedTies: [], matches: [win('A1', 'A2', 2), win('A1', 'A3', 2), win('A2', 'A3')] };
    expect(ids(ok(qualifiers([am, b], { total: 1 })))).toEqual(['A1']);
    expect(ids(ok(qualifiers([am, { ...b, withdrawn: ['B4'] }], { total: 1 })))).toEqual(['A1']);
  });

  it('BRK-002 Default / RUL-009 AC2: two groups of 3 with one withdrawal: nothing is left out, the results against the withdrawn player count', () => {
    // A1 wins 11-6 11-6 and 11-1 11-1 (sets +4, points +30). B1 wins 11-6 11-6 twice, the second against the
    // withdrawn last-placed B3 (sets +4, points +20). With sizes 3 and 3 nothing is left out, so A1 is first;
    // counting B as a group of 2 would leave out A1's win against A3 (+10 < +20) and put B1 first.
    const sets = (lp: number) => win('X', 'Y', lp);
    const a: RankedGroup = { groupId: 'A', ranking: ['A1', 'A2', 'A3'], matches: [{ ...sets(6), player1Id: 'A1', player2Id: 'A2', winnerId: 'A1' }, { ...sets(1), player1Id: 'A1', player2Id: 'A3', winnerId: 'A1' }, win('A2', 'A3')], unresolvedTies: [] };
    const b: RankedGroup = { groupId: 'B', ranking: ['B1', 'B2', 'B3'], withdrawn: ['B3'], matches: [{ ...sets(6), player1Id: 'B1', player2Id: 'B2', winnerId: 'B1' }, { ...sets(6), player1Id: 'B1', player2Id: 'B3', winnerId: 'B1' }, win('B2', 'B3')], unresolvedTies: [] };
    expect(ids(ok(qualifiers([a, b], { total: 1 })))).toEqual(['A1']);
  });

  it('BRK-002 Default: a withdrawal can create a tie between players of different groups and can remove one inside a group', () => {
    // A1 withdrew before playing; A2 beat A3 3-0 (5). B1 beat B2 and B3 3-0 (5). A has three players (A1 counts),
    // B has three: nothing is left out, so B1 has 2 wins in 2 and A2 1 in 1: both 100%, but B1 leads on sets.
    // Give B1 one match only to make them level.
    const a: RankedGroup = { groupId: 'A', ranking: ['A1', 'A2', 'A3'], withdrawn: ['A1'], matches: [win('A2', 'A3')], unresolvedTies: [] };
    const b: RankedGroup = { groupId: 'B', ranking: ['B1', 'B2', 'B3'], matches: [win('B1', 'B2')], unresolvedTies: [] };
    const created = ok(qualifiers([a, b], { perGroup: 1 }));
    expect(created.status).toBe('seed_ties');
    expect(ids(created).sort()).toEqual(['A2', 'B1']);
    // a tie [A1, A2] inside the group: A1 withdrawn, so no tie is left among the others
    const tied: RankedGroup = { ...a, matches: [], unresolvedTies: [['A1', 'A2']] };
    expect(ok(qualifiers([tied, b], { perGroup: 1 })).groupTies).toEqual([]);
    // the same tie without the withdrawal is reported
    expect(ok(qualifiers([{ ...tied, withdrawn: [] }, b], { perGroup: 1 })).groupTies).toHaveLength(1);
  });

  it('BRK-002 Default: a group in which everyone is withdrawn sends nobody, and the others are unaffected', () => {
    const gone: RankedGroup = { groupId: 'C', ranking: ['C1', 'C2'], withdrawn: ['C1', 'C2'], matches: [win('C1', 'C2')], unresolvedTies: [] };
    const per = ok(qualifiers([gone, group('B', 3), group('D', 3)], { perGroup: 2 }));
    expect(ids(per).every((id) => !id.startsWith('C'))).toBe(true);
    expect(per.qualifiers).toHaveLength(4);
    const total = ok(qualifiers([gone, group('B', 3), group('D', 3, 'round-robin', 2)], { total: 6 }));
    expect(total.qualifiers).toHaveLength(6);
    expect(ids(total).every((id) => !id.startsWith('C'))).toBe(true);
  });

  it('input check: a withdrawn player who is not in the ranking is invalid_group', () => {
    expect(qualifiers([{ ...withdrawnA(), withdrawn: ['A1', 'X9'] }], { perGroup: 1 })).toEqual({ ok: false, error: 'invalid_group' });
  });
});

describe('qualifiers: ineligible (club) players are ranked but skipped (RUL-009 AC4, ADM-018)', () => {
  it('RUL-009 AC4: per group, a club player who wins the group keeps first place and the next eligible player takes the spot', () => {
    const a: RankedGroup = { ...group('A', 4), ineligible: ['A1'] };
    const r = ok(qualifiers([a, group('B', 4)], { perGroup: 2 }));
    expect(ids(r)).not.toContain('A1');
    expect(r.qualifiers.find((q) => q.playerId === 'A2')).toMatchObject({ groupId: 'A', position: 1 });
    expect(new Set(ids(r))).toEqual(new Set(['A2', 'A3', 'B1', 'B2']));
    expect(a.ranking[0]).toBe('A1'); // the ranking itself is unchanged
  });

  it('RUL-009 AC4: for a total the cross-group comparison runs among eligible players, the results against the club player counted', () => {
    const a: RankedGroup = { ...group('A', 3), ineligible: ['A1'] };
    const r = ok(qualifiers([a, group('B', 3)], { total: 2 }));
    expect(ids(r)).toEqual(['B1', 'A2']);
    expect(ids(ok(qualifiers([group('A', 3), group('B', 3)], { total: 2 })))).toContain('A1');
  });

  it('RUL-009 AC4: a group with fewer eligible players than its spots leaves them empty, not filled from another group', () => {
    const a: RankedGroup = { ...group('A', 3), ineligible: ['A1', 'A2'] };
    const r = ok(qualifiers([a, group('B', 3)], { perGroup: 2 }));
    expect(new Set(ids(r))).toEqual(new Set(['A3', 'B1', 'B2']));
    const none: RankedGroup = { ...group('A', 3), ineligible: ['A1', 'A2', 'A3'] };
    expect(new Set(ids(ok(qualifiers([none, group('B', 3)], { perGroup: 2 }))))).toEqual(new Set(['B1', 'B2']));
  });

  it('RUL-009 AC4 / BRK-003: an unbroken group tie is reported among eligible players only; a club player is never in it', () => {
    // A1, A2 and A3 beat each other in a circle (all 1-1, level on sets and points): one tie of three.
    const a: RankedGroup = {
      groupId: 'A', ranking: ['A1', 'A2', 'A3'], ineligible: ['A1'],
      matches: [win('A1', 'A2'), win('A2', 'A3'), win('A3', 'A1')],
      unresolvedTies: [['A1', 'A2', 'A3']],
    };
    const r = ok(qualifiers([a], { perGroup: 1 }));
    expect(r.groupTies.flatMap((t) => t.players)).not.toContain('A1');
    expect(new Set(r.groupTies.flatMap((t) => t.players))).toEqual(new Set(['A2', 'A3']));
    expect(ids(r)).not.toContain('A1');
  });

  it('RUL-009 AC4: a last-spot tie between groups never names a club player', () => {
    const a: RankedGroup = { ...group('A', 3), ineligible: ['A1'] };
    const b: RankedGroup = { ...group('B', 3), ineligible: ['B1'] };
    const r = ok(qualifiers([a, b], { total: 1 }));
    const named = [...ids(r), ...(r.lastSpotTie?.players.map((p) => p.playerId) ?? [])];
    expect(named).not.toContain('A1');
    expect(named).not.toContain('B1');
  });

  it('RUL-009 AC4: an ineligible player outside the ranking is invalid_group', () => {
    expect(qualifiers([{ ...group('A', 3), ineligible: ['X9'] }], { perGroup: 1 })).toEqual({ ok: false, error: 'invalid_group' });
  });
});

describe('RUL-010 item 4: seed order inside the only group of a bracket (#1525)', () => {
  const oneGroupBracket = { oneGroupBracket: true };
  const tied = (...unresolvedTies: string[][]): RankedGroup => ({ ...group('A', 6), unresolvedTies });

  it('RUL-010 AC4: level players of the only group who all advance are a seed tie, not a group tie', () => {
    const r = ok(qualifiers([tied(['A3', 'A2'])], { perGroup: 6 }, oneGroupBracket));
    expect(r.status).toBe('seed_ties');
    expect(r.groupTies).toEqual([]);
    expect(r.ties).toEqual([{ position: 2, players: [{ playerId: 'A2', groupId: 'A' }, { playerId: 'A3', groupId: 'A' }], seedFrom: 2, seedTo: 3 }]);
    // The two share the place; the player after them keeps their own.
    expect(r.qualifiers.map((q) => q.position)).toEqual([1, 2, 2, 4, 5, 6]);
    expect(r.qualifiers.map((q) => q.seed)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('RUL-010 AC4: every tie is reported on its own, in seed order', () => {
    const r = ok(qualifiers([tied(['A5', 'A6'], ['A1', 'A2', 'A3'])], { total: 6 }, oneGroupBracket));
    expect(r.ties.map((t) => [t.position, t.seedFrom, t.seedTo, t.players.length])).toEqual([[1, 1, 3, 3], [5, 5, 6, 2]]);
  });

  it('RUL-010 AC4: with a smaller number a tie above the cut is a seed tie, one across it is still to settle, one below it does not matter', () => {
    const above = ok(qualifiers([tied(['A1', 'A2'])], { perGroup: 4 }, oneGroupBracket));
    expect([above.status, above.ties.length]).toEqual(['seed_ties', 1]);
    const across = ok(qualifiers([tied(['A1', 'A2'], ['A4', 'A5'])], { perGroup: 4 }, oneGroupBracket));
    expect(across.status).toBe('ties_to_settle');
    expect(across.groupTies.map((t) => [t.players, t.heldBack])).toEqual([[['A4', 'A5'], true]]);
    expect(across.ties).toHaveLength(1);
    expect(ok(qualifiers([tied(['A5', 'A6'])], { perGroup: 4 }, oneGroupBracket)).status).toBe('settled');
  });

  it('RUL-010 AC4: a withdrawn or club player leaves the tie; one player left needs no draw', () => {
    const r = ok(qualifiers([{ ...tied(['A1', 'A2', 'A3']), withdrawn: ['A1'], ineligible: ['A3'] }], { perGroup: 4 }, oneGroupBracket));
    expect(r.status).toBe('settled');
    expect(ids(r)).toEqual(['A2', 'A4', 'A5', 'A6']);
  });

  it('RUL-010 AC4: several groups are unchanged, and so is one group without a bracket', () => {
    const two = [tied(['A1', 'A2']), group('B', 6, 'round-robin', 3)];
    expect(qualifiers(two, { perGroup: 6 }, oneGroupBracket)).toEqual(qualifiers(two, { perGroup: 6 }));
    expect(ok(qualifiers(two, { perGroup: 6 }, oneGroupBracket)).status).toBe('ties_to_settle');
    expect(ok(qualifiers([tied(['A1', 'A2'])], { perGroup: 6 })).status).toBe('ties_to_settle');
  });
});
