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
});
