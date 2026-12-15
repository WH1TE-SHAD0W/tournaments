import { describe, expect, it } from 'vitest';
import { groupSizes, getSmallDivisionOptions } from './groups';

describe('Balanced group sizes (RUL-005 AC1, AC2, AC4)', () => {
  it('RUL-005 AC1: group sizes differ by at most one, e.g. 14 players with target 4 give [4, 4, 3, 3]', () => {
    const sizes = groupSizes(14, { targetSize: 4 });
    expect(sizes).toEqual([4, 4, 3, 3]);
    
    // Check sizes differ by at most one
    const max = Math.max(...sizes);
    const min = Math.min(...sizes);
    expect(max - min).toBeLessThanOrEqual(1);
    
    const total = sizes.reduce((a, b) => a + b, 0);
    expect(total).toBe(14);
  });

  it('RUL-005 AC2: no group has fewer than 3 players unless whole division has fewer than 3', () => {
    // 8 players with target 2 would give 4 groups of 2. But min group size is 3.
    // Should adjust group count / sizes to avoid groups of < 3.
    const sizes = groupSizes(8, { targetSize: 2 });
    for (const size of sizes) {
      expect(size).toBeGreaterThanOrEqual(3);
    }
    expect(sizes.reduce((a, b) => a + b, 0)).toBe(8);

    // Division with fewer than 3 players
    expect(groupSizes(2)).toEqual([2]);
    expect(groupSizes(1)).toEqual([1]);
    expect(groupSizes(0)).toEqual([]);
  });

  it('RUL-005 AC3: a division with fewer than 6 players gets one group or straight to bracket options', () => {
    // Under 6 players (e.g. 3, 4, 5 players) offers ['one_group', 'straight_to_bracket']
    expect(getSmallDivisionOptions(3)).toEqual(['one_group', 'straight_to_bracket']);
    expect(getSmallDivisionOptions(4)).toEqual(['one_group', 'straight_to_bracket']);
    expect(getSmallDivisionOptions(5)).toEqual(['one_group', 'straight_to_bracket']);

    // 6 or more players or fewer than 3 players return no small division options
    expect(getSmallDivisionOptions(6)).toEqual([]);
    expect(getSmallDivisionOptions(10)).toEqual([]);
    expect(getSmallDivisionOptions(2)).toEqual([]);
    expect(getSmallDivisionOptions(1)).toEqual([]);
  });
  it('RUL-005 AC4: sizes are recalculated from current player count each time', () => {
    expect(groupSizes(10, { targetSize: 4 })).toEqual([4, 3, 3]);
    expect(groupSizes(11, { targetSize: 4 })).toEqual([4, 4, 3]);
    expect(groupSizes(12, { targetSize: 4 })).toEqual([4, 4, 4]);
  });

  it('supports explicit groupCount option', () => {
    expect(groupSizes(10, { groupCount: 3 })).toEqual([4, 3, 3]);
  });
});
