import { describe, expect, it } from 'vitest';
import { groupPlacings, skipsBracket } from './groupPlacings.js';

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
  it('DIV-005 AC4: groups with fewer than 6 players skip the bracket; 6 or more, or no groups, do not', () => {
    expect(skipsBracket(1, 5)).toBe(true);
    expect(skipsBracket(1, 2)).toBe(true);
    expect(skipsBracket(2, 6)).toBe(false);
    // Two groups left with 5 players keep their bracket: several groups do not make one order of places.
    expect(skipsBracket(2, 5)).toBe(false);
    expect(skipsBracket(0, 0)).toBe(false);
  });
});
