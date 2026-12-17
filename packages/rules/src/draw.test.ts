import { describe, expect, it } from 'vitest';
import { createMulberry32 } from './rng';
import { drawGroups, fitGroupSizes } from './draw';

describe('Group draw (RUL-006 AC1, AC3, AC4)', () => {
  it('RUL-006 AC1: a random draw places every unpinned player; with the same random seed it gives the same result', () => {
    const players = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'];
    const sizes = [3, 3];

    const rng1 = createMulberry32(123);
    const result1 = drawGroups(players, sizes, rng1);

    const rng2 = createMulberry32(123);
    const result2 = drawGroups(players, sizes, rng2);

    expect(result1).toEqual(result2);
    expect(result1.length).toBe(6);
  });

  it('RUL-006 AC3 & AC4: pinned players, pinned groups, and pre-assigned players stay in place across re-runs of the draw', () => {
    const players = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'];
    const sizes = [3, 3];
    const existing = [
      { playerId: 'p1', groupId: 'group-1', pinned: true },
      { playerId: 'p6', groupId: 'group-2', pinned: true },
      { playerId: 'p2', groupId: 'group-1' }, // pre-assigned
    ];

    const rng1 = createMulberry32(100);
    const result1 = drawGroups(players, sizes, rng1, { existingAssignments: existing });

    // Verify pinned and pre-assigned are in their expected places
    expect(result1.find(a => a.playerId === 'p1')).toEqual({ playerId: 'p1', groupId: 'group-1', pinned: true });
    expect(result1.find(a => a.playerId === 'p6')).toEqual({ playerId: 'p6', groupId: 'group-2', pinned: true });
    expect(result1.find(a => a.playerId === 'p2')).toEqual({ playerId: 'p2', groupId: 'group-1' });

    // Re-run draw multiple times with different seeds or existing assignments to ensure pinned/pre-assigned never move
    for (const seed of [101, 999, 42]) {
      const rngN = createMulberry32(seed);
      const resultN = drawGroups(players, sizes, rngN, { existingAssignments: existing });

      expect(resultN.find(a => a.playerId === 'p1')).toEqual({ playerId: 'p1', groupId: 'group-1', pinned: true });
      expect(resultN.find(a => a.playerId === 'p6')).toEqual({ playerId: 'p6', groupId: 'group-2', pinned: true });
      expect(resultN.find(a => a.playerId === 'p2')).toEqual({ playerId: 'p2', groupId: 'group-1' });
    }
  });
});

describe('Group capacities with pins (RUL-006 AC3)', () => {
  it('RUL-006 AC3: an overfull group gets more places and the others shrink evenly', () => {
    expect(fitGroupSizes([4, 3, 3], 10, [6, 0, 0])).toEqual([6, 2, 2]);
  });

  it('RUL-006 AC3: a pinned group is filled to its normal size like any other', () => {
    expect(fitGroupSizes([4, 4, 3], 11, [2, 0, 0])).toEqual([4, 4, 3]);
    expect(fitGroupSizes([4, 4, 3], 11, [4, 0, 0])).toEqual([4, 4, 3]);
  });

  it('RUL-006 AC3: with every group fully fixed the sizes are the fixed counts', () => {
    expect(fitGroupSizes([4, 3, 3], 10, [3, 4, 3])).toEqual([3, 4, 3]);
  });

  it('RUL-006 AC3: pins that cannot fit return null', () => {
    expect(fitGroupSizes([4, 3], 7, [5, 4])).toBeNull();
    expect(fitGroupSizes([3, 3], 7, [0, 0])).toEqual([4, 3]);
  });
});
