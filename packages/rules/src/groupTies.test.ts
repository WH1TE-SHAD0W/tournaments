import { describe, expect, it } from 'vitest';
import { applyDecidedOrders, cutPositions, eligibleTiesOnly, groupTieSide, orderGroupTie, type Ranks } from './groupTies.js';
import type { FinishedMatch } from './groupTable.js';
import { qualifiers, type RankedGroup } from './qualifiers.js';

const SETS: FinishedMatch['sets'] = [{ player1Points: 11, player2Points: 5 }, { player1Points: 11, player2Points: 5 }];
const beat = (winner: string, loser: string): FinishedMatch => ({
  player1Id: winner, player2Id: loser, winnerId: winner,
  sets: SETS,
});

const group = (groupId: string, ranking: string[], ties: string[][] = [], matches: FinishedMatch[] = []): RankedGroup => ({
  groupId, ranking, matches, unresolvedTies: ties,
});
const numbered = (letter: string, n: number) => Array.from({ length: n }, (_, i) => `${letter}${i + 1}`);

describe('RUL-010 item 5: the decided order inside a group', () => {
  it('RUL-010 AC5: the order takes the places the players shared, and nobody else moves', () => {
    const tie = ['b', 'c', 'd'];
    const g = orderGroupTie(group('A', ['a', 'b', 'c', 'd', 'e'], [tie]), tie, [['d'], ['b'], ['c']]);
    expect(g.ranking).toEqual(['a', 'd', 'b', 'c', 'e']);
    expect(g.unresolvedTies).toEqual([]);
  });

  it('RUL-010 AC5: ranks for other players than the tie change nothing', () => {
    const tie = ['a', 'b'];
    const g = group('A', ['a', 'b', 'c'], [tie]);
    for (const ranks of [[['a'], ['c']], [['a']], [['a'], ['a']]] as Ranks[]) expect(orderGroupTie(g, tie, ranks)).toBe(g);
  });

  it('RUL-010 AC5: players a decider left level are a new, smaller tie, settled by its own record', () => {
    const records: Record<string, Ranks> = { 'a,b,c,d,e': [['e'], ['a', 'b', 'c'], ['d']], 'a,b,c': [['c'], ['a'], ['b']] };
    const g = group('A', ['a', 'b', 'c', 'd', 'e'], [['a', 'b', 'c', 'd', 'e']]);
    const only = (keys: string[]) => applyDecidedOrders(g, (players) => {
      const key = players.map((p) => p.playerId).sort().join();
      return keys.includes(key) ? records[key]! : null;
    });
    expect(only(['a,b,c,d,e'])).toMatchObject({ ranking: ['e', 'a', 'b', 'c', 'd'], unresolvedTies: [['a', 'b', 'c']] });
    expect(only(['a,b,c,d,e', 'a,b,c'])).toMatchObject({ ranking: ['e', 'c', 'a', 'b', 'd'], unresolvedTies: [] });
  });

  it('RUL-010 AC5: a mini round-robin that separated nobody leaves the same tie', () => {
    const g = group('A', ['a', 'b', 'c'], [['a', 'b', 'c']]);
    expect(applyDecidedOrders(g, () => [['a', 'b', 'c']])).toEqual(g);
  });

  it('RUL-010 AC5: with a club player out of a circle, head-to-head separates the other two', () => {
    const g = { ...group('A', ['z', 'y', 'x'], [['z', 'y', 'x']], [beat('x', 'y'), beat('y', 'z'), beat('z', 'x')]), ineligible: ['z'] };
    expect(eligibleTiesOnly(g, 'head_to_head')).toMatchObject({ ranking: ['x', 'y', 'z'], unresolvedTies: [] });
    // The point difference does not separate them, so the two stay a tie, next to each other.
    const level = eligibleTiesOnly({ ...g, ranking: ['x', 'z', 'y'], unresolvedTies: [['x', 'z', 'y']] }, 'points_diff');
    expect(level).toMatchObject({ ranking: ['x', 'y', 'z'], unresolvedTies: [['x', 'y']] });
    expect(qualifiers([level], { perGroup: 1 }).ok).toBe(true);
  });
});

describe('RUL-010 item 5: the criterion among the eligible players', () => {
  it('RUL-010 AC5: it is repeated for the players it leaves level, until it separates no one more', () => {
    // Five level players, each beats the next two; without c, d and e are level at the top and a and b below them.
    const ids = ['a', 'b', 'c', 'd', 'e'];
    const matches = ids.flatMap((id, i) => [beat(id, ids[(i + 1) % 5]!), beat(id, ids[(i + 2) % 5]!)]);
    const g = eligibleTiesOnly({ ...group('A', ids, [ids], matches), ineligible: ['c'] }, 'head_to_head');
    expect(g).toMatchObject({ ranking: ['d', 'e', 'a', 'b', 'c'], unresolvedTies: [] }); // d beat e, a beat b
  });

  it('RUL-010 AC5: a finished decider comes before it, and it is tried again only on the players the decider left level', () => {
    const ids = ['a', 'b', 'c', 'd', 'e'];
    const matches = ids.flatMap((id, i) => [beat(id, ids[(i + 1) % 5]!), beat(id, ids[(i + 2) % 5]!)]);
    const g = { ...group('A', ids, [ids], matches), ineligible: ['c'] };
    const decided = (players: ReadonlyArray<{ playerId: string }>) => (players.length === 4 ? [['b'], ['a', 'd', 'e']] : null);
    // d beat e and a, e beat a.
    expect(eligibleTiesOnly(g, 'head_to_head', decided)).toMatchObject({ ranking: ['b', 'd', 'e', 'a', 'c'], unresolvedTies: [] });
    expect(eligibleTiesOnly(g, 'points_diff', decided)).toMatchObject({ ranking: ['b', 'a', 'd', 'e', 'c'], unresolvedTies: [['a', 'd', 'e']] });
    // Players with a decider of their own stay a tie for it, before the criterion.
    const own = (players: ReadonlyArray<{ playerId: string }>, leftLevel: boolean) => (leftLevel ? [players.map((x) => x.playerId)] : decided(players));
    expect(eligibleTiesOnly(g, 'head_to_head', own)).toMatchObject({ ranking: ['b', 'a', 'd', 'e', 'c'], unresolvedTies: [['a', 'd', 'e']] });
  });
});

describe('RUL-010 item 5: which side of the cut a tie is on', () => {
  const groups = [group('A', numbered('a', 5)), group('B', numbered('b', 5)), group('C', numbered('c', 3))];

  it.each([
    [{ perGroup: 2 }, 2, 2],
    [{ total: 6 }, 2, 2], // three groups, two full positions
    [{ total: 8 }, 2, 3], // two of the three third places
    [{ total: 9 }, 3, 3],
    [{ total: 10 }, 3, 4], // only A and B have a fourth player
    [{ total: 99 }, 5, 5],
  ])('RUL-010 AC5: %j: positions up to %i all go through, up to %i can', (rule, allThrough, lastPossible) => {
    expect(cutPositions(groups, rule)).toEqual({ allThrough, lastPossible });
  });

  it('RUL-010 AC5: only eligible players count for the positions', () => {
    const [a, b, c] = groups as [RankedGroup, RankedGroup, RankedGroup];
    expect(cutPositions([a, b, { ...c, ineligible: ['c1', 'c2'] }], { total: 6 })).toEqual({ allThrough: 2, lastPossible: 3 });
  });

  it('RUL-010 AC5: above when all go through in any order, below when none can, else across with the open spots', () => {
    const exact = { allThrough: 2, lastPossible: 2 };
    expect(groupTieSide({ positionFrom: 1, positionTo: 2 }, exact)).toEqual({ side: 'above', spots: 2 });
    expect(groupTieSide({ positionFrom: 1, positionTo: 3 }, exact)).toEqual({ side: 'across', spots: 2 });
    expect(groupTieSide({ positionFrom: 3, positionTo: 5 }, exact)).toEqual({ side: 'below', spots: 0 });
    const shared = { allThrough: 2, lastPossible: 3 };
    expect(groupTieSide({ positionFrom: 1, positionTo: 3 }, shared)).toEqual({ side: 'across', spots: null });
    expect(groupTieSide({ positionFrom: 3, positionTo: 5 }, shared)).toEqual({ side: 'across', spots: null });
    expect(groupTieSide({ positionFrom: 4, positionTo: 5 }, shared)).toEqual({ side: 'below', spots: 0 });
  });
});
