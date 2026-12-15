import { describe, expect, it } from 'vitest';
import { createMulberry32 } from './rng';
import { drawGroups } from './draw';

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

  it('RUL-006 AC3 & AC4: pinned and pre-assigned players stay where they were placed', () => {
    const players = ['p1', 'p2', 'p3', 'p4'];
    const sizes = [2, 2];
    const existing = [
      { playerId: 'p1', groupId: 'group-1', pinned: true },
    ];

    const rng = createMulberry32(42);
    const result = drawGroups(players, sizes, rng, { existingAssignments: existing });

    const p1Assignment = result.find((a) => a.playerId === 'p1');
    expect(p1Assignment).toEqual({ playerId: 'p1', groupId: 'group-1', pinned: true });
  });
});
