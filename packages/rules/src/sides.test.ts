import { describe, expect, it } from 'vitest';
import { playerOnLeft } from './sides.js';

describe('playerOnLeft', () => {
  it('SCO-015 AC5: the first set keeps the sides the referee set at the start', () => {
    expect(playerOnLeft(1, 0)).toBe(1);
    expect(playerOnLeft(2, 0)).toBe(2);
  });

  it('SCO-015 AC5: the players change ends after each finished set', () => {
    expect([0, 1, 2, 3, 4, 5, 6].map((i) => playerOnLeft(1, i))).toEqual([1, 2, 1, 2, 1, 2, 1]);
    expect([0, 1, 2, 3, 4].map((i) => playerOnLeft(2, i))).toEqual([2, 1, 2, 1, 2]);
  });

  it('SCO-015 AC5: an invalid side or set index is refused', () => {
    expect(() => playerOnLeft(3 as 1, 0)).toThrow();
    expect(() => playerOnLeft(1, -1)).toThrow();
    expect(() => playerOnLeft(1, 1.5)).toThrow();
  });

  it('SCO-015 AC5: in the deciding set the players change ends once more when either player first reaches 5 points', () => {
    // Best of 3: the deciding set is the third (index 2); player A started on the left, so A is left at 0:0.
    expect(playerOnLeft(1, 2, { bestOf: 3, points: [4, 4] })).toBe(1);
    expect(playerOnLeft(1, 2, { bestOf: 3, points: [5, 3] })).toBe(2);
    expect(playerOnLeft(1, 2, { bestOf: 3, points: [2, 5] })).toBe(2);
    expect(playerOnLeft(1, 2, { bestOf: 3, points: [10, 9] })).toBe(2);
    // Best of 5 (index 4) and 7 (index 6), started with B on the left.
    expect(playerOnLeft(2, 4, { bestOf: 5, points: [0, 5] })).toBe(1);
    expect(playerOnLeft(2, 6, { bestOf: 7, points: [5, 0] })).toBe(1);
  });

  it('SCO-015 AC5: an undo below 5 in the deciding set changes the ends back; other sets never change ends at 5', () => {
    expect(playerOnLeft(1, 2, { bestOf: 3, points: [5, 4] })).toBe(2);
    expect(playerOnLeft(1, 2, { bestOf: 3, points: [4, 4] })).toBe(1);
    expect(playerOnLeft(1, 0, { bestOf: 3, points: [7, 5] })).toBe(1);
    expect(playerOnLeft(1, 1, { bestOf: 3, points: [9, 6] })).toBe(2);
    expect(playerOnLeft(1, 2, { bestOf: 5, points: [6, 2] })).toBe(1);
  });
});
