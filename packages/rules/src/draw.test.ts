import { describe, expect, it } from 'vitest';
import { createMulberry32 } from './rng';
import { checkSeeds, drawGroups, fitGroupSizes, InvalidSeedsError, snakeSeedGroups } from './draw';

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

describe('Seeded group draw (RUL-006 AC5, DIV-011)', () => {
  const players = Array.from({ length: 12 }, (_, i) => `p${i + 1}`);
  const groupOf = (result: readonly { playerId: string; groupId: string }[], id: string) =>
    result.find((a) => a.playerId === id)?.groupId;

  it('RUL-006 AC5: seeded players are placed first in snake order, then the draw fills the rest at random', () => {
    const seeds = ['p7', 'p3', 'p11', 'p1', 'p5', 'p9'];
    const result = drawGroups(players, [4, 4, 4], createMulberry32(7), { seeds });
    expect(seeds.map((id) => groupOf(result, id))).toEqual([
      'group-1', 'group-2', 'group-3', 'group-3', 'group-2', 'group-1',
    ]);
    expect(result).toHaveLength(12);
    expect(new Set(result.map((a) => a.playerId)).size).toBe(12);
    for (const g of ['group-1', 'group-2', 'group-3']) {
      expect(result.filter((a) => a.groupId === g)).toHaveLength(4);
    }
  });

  it('RUL-006 AC5: pinned and pre-assigned players stay; a seed skips a group with no free place', () => {
    const existing = [
      { playerId: 'p10', groupId: 'group-1', pinned: true },
      { playerId: 'p11', groupId: 'group-1', pinned: true },
      { playerId: 'p12', groupId: 'group-1' },
    ];
    // Group 1 has 3 places and all are fixed: seeds go to groups 2 and 3 only.
    const result = drawGroups(players.slice(0, 12), [3, 3, 3, 3], createMulberry32(1), {
      existingAssignments: existing,
      seeds: ['p1', 'p2', 'p3', 'p4'],
    });
    expect(['p1', 'p2', 'p3', 'p4'].map((id) => groupOf(result, id))).toEqual([
      'group-2', 'group-3', 'group-4', 'group-4',
    ]);
    expect(result.find((a) => a.playerId === 'p10')).toEqual(existing[0]);
    expect(result.find((a) => a.playerId === 'p12')).toEqual(existing[2]);
  });

  it('RUL-006 AC1: a seeded draw with the same random seed gives the same result', () => {
    const opts = { seeds: ['p4', 'p8'] };
    expect(drawGroups(players, [4, 4, 4], createMulberry32(55), opts)).toEqual(
      drawGroups(players, [4, 4, 4], createMulberry32(55), opts)
    );
  });

  it('DIV-011 AC1: picking no seeds draws exactly as before', () => {
    expect(drawGroups(players, [4, 4, 4], createMulberry32(9), { seeds: [] })).toEqual(
      drawGroups(players, [4, 4, 4], createMulberry32(9))
    );
  });

  it('DIV-011 AC2: only picked players are seeded; everyone else is drawn at random', () => {
    const seeds = ['p1', 'p2', 'p3'];
    const results = [1, 2, 3, 4, 5, 6].map((s) => drawGroups(players, [4, 4, 4], createMulberry32(s), { seeds }));
    for (const r of results) {
      expect(seeds.map((id) => groupOf(r, id))).toEqual(['group-1', 'group-2', 'group-3']);
      expect(r.filter((a) => a.seeded).map((a) => a.playerId)).toEqual(seeds);
    }
    const others = results.map((r) => players.slice(3).map((id) => groupOf(r, id)).join());
    expect(new Set(others).size).toBeGreaterThan(1);
  });

  it('DIV-011 AC3: seeds snake across the groups, at most one seed per group per round', () => {
    const groups = Array.from({ length: 5 }, () => 6);
    expect(snakeSeedGroups(10, groups)).toEqual([0, 1, 2, 3, 4, 4, 3, 2, 1, 0]);
    expect(snakeSeedGroups(7, [4, 4, 4])).toEqual([0, 1, 2, 2, 1, 0, 0]);
    expect(snakeSeedGroups(0, [4, 4])).toEqual([]);
    expect(snakeSeedGroups(3, [1, 1])).toBeNull();
  });

  it('DIV-011 AC4: a pinned or pre-assigned player cannot be a seed (the pin wins)', () => {
    const existing = [
      { playerId: 'p1', groupId: 'group-1', pinned: true },
      { playerId: 'p2', groupId: 'group-2' },
    ];
    for (const seed of ['p1', 'p2']) {
      try {
        drawGroups(players, [4, 4, 4], createMulberry32(1), { existingAssignments: existing, seeds: [seed] });
        expect.unreachable();
      } catch (e) {
        expect(e).toBeInstanceOf(InvalidSeedsError);
        expect((e as InvalidSeedsError).problem).toBe('pinned');
        expect((e as InvalidSeedsError).playerId).toBe(seed);
      }
    }
    expect(checkSeeds(['p3', 'p1'], players, ['p1'])).toEqual({ problem: 'pinned', playerId: 'p1' });
    expect(checkSeeds(['p3', 'p3'], players)).toEqual({ problem: 'duplicate', playerId: 'p3' });
    expect(checkSeeds(['x'], players)).toEqual({ problem: 'unknown-player', playerId: 'x' });
    expect(checkSeeds(['p3', 'p4'], players, ['p1'])).toBeNull();
  });

  it('DIV-011 AC7: in each group the seeds come first, by seed order, then the drawn players', () => {
    const seeds = ['p9', 'p2', 'p5', 'p12', 'p6'];
    const result = drawGroups(players, [4, 4, 4], createMulberry32(3), { seeds });
    const inGroup = (g: string) => result.filter((a) => a.groupId === g).map((a) => a.playerId);
    expect(inGroup('group-1').slice(0, 1)).toEqual(['p9']);
    expect(inGroup('group-2').slice(0, 2)).toEqual(['p2', 'p6']);
    expect(inGroup('group-3').slice(0, 2)).toEqual(['p5', 'p12']);
    expect(result.slice(0, 5).map((a) => a.playerId)).toEqual(seeds);
  });

  it('DIV-011 AC7: a seed comes before a pinned or pre-assigned player in the same group', () => {
    const existing = [
      { playerId: 'p10', groupId: 'group-1', pinned: true },
      { playerId: 'p11', groupId: 'group-1' },
    ];
    const result = drawGroups(players, [4, 4, 4], createMulberry32(2), { existingAssignments: existing, seeds: ['p4'] });
    expect(result.filter((a) => a.groupId === 'group-1').map((a) => a.playerId).slice(0, 3)).toEqual(['p4', 'p10', 'p11']);
  });
});
