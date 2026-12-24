import { describe, expect, it } from 'vitest';
import { groupPlacings, oneGroupAdvancing, skipsBracket, type OneGroupPlayoff } from './groupPlacings.js';

const row = (playerId: string, position: number, eligible = true) => ({ playerId, position, eligible });

describe('groupPlacings', () => {
  it('BRK-006 AC4: the standings order gives places 1 to 4; a fifth player gets none', () => {
    expect(groupPlacings([row('a', 1), row('b', 2), row('c', 3), row('d', 4), row('e', 5)])).toEqual([
      { place: 1, playerId: 'a' },
      { place: 2, playerId: 'b' },
      { place: 3, playerId: 'c' },
      { place: 4, playerId: 'd' },
    ]);
  });

  it('BRK-006 AC4: players the ranking cannot separate share the place, and the next one skips it', () => {
    expect(groupPlacings([row('a', 1), row('b', 2), row('c', 2), row('d', 4)])).toEqual([
      { place: 1, playerId: 'a' },
      { place: 2, playerId: 'b' },
      { place: 2, playerId: 'c' },
      { place: 4, playerId: 'd' },
    ]);
  });

  it('BRK-006 AC3: an ineligible player gets no place and the next eligible player moves up', () => {
    expect(groupPlacings([row('a', 1, false), row('b', 2), row('c', 3)])).toEqual([
      { place: 1, playerId: 'b' },
      { place: 2, playerId: 'c' },
    ]);
  });

  it('BRK-006 AC4: an empty group has no placings', () => {
    expect(groupPlacings([])).toEqual([]);
  });
});

describe('skipsBracket', () => {
  const oneGroup = (players: number, choice: OneGroupPlayoff | null, eligible = players) =>
    skipsBracket({ groupCount: 1, players, eligible, choice });

  it.each([
    // players, automatic, on, off: true = no bracket
    [3, true, true, true],
    [4, true, false, true],
    [5, true, false, true],
    [6, false, false, true],
    [8, false, false, true],
  ])('DIV-005 AC5, AC6: one group of %i players skips the bracket: automatic %s, on %s, off %s', (players, automatic, on, off) => {
    expect(oneGroup(players, null)).toBe(automatic);
    expect(oneGroup(players, 'on')).toBe(on);
    expect(oneGroup(players, 'off')).toBe(off);
  });

  it('DIV-005 AC6: 6 players of whom 3 are club players leave 3 eligible: no bracket, whatever is chosen', () => {
    expect(oneGroup(6, null, 3)).toBe(true);
    expect(oneGroup(6, 'on', 3)).toBe(true);
    // The automatic choice counts the players, the minimum counts the eligible ones.
    expect(oneGroup(6, null, 4)).toBe(false);
  });

  it('DIV-005 AC4: two or more groups keep their bracket whatever is chosen and however few are left; no group skips nothing', () => {
    for (const choice of [null, 'on', 'off'] as const) {
      expect(skipsBracket({ groupCount: 2, players: 6, eligible: 6, choice })).toBe(false);
      expect(skipsBracket({ groupCount: 2, players: 5, eligible: 3, choice })).toBe(false);
      expect(skipsBracket({ groupCount: 0, players: 0, eligible: 0, choice })).toBe(false);
    }
  });
});

describe('oneGroupAdvancing', () => {
  it('BRK-002 AC4: a number from 4 up to the eligible players advances; under 4 or above them everyone does', () => {
    expect(oneGroupAdvancing(4, 8)).toBe(4);
    expect(oneGroupAdvancing(7, 8)).toBe(7);
    expect(oneGroupAdvancing(2, 8)).toBe(8);
    expect(oneGroupAdvancing(3, 8)).toBe(8);
    expect(oneGroupAdvancing(8, 8)).toBe(8);
    expect(oneGroupAdvancing(12, 8)).toBe(8);
    expect(oneGroupAdvancing(4, 4)).toBe(4);
  });
});
