import { describe, expect, it } from 'vitest';
import { assignGroupsToTables, nextQueueMatches, tableMatchOrder, GroupForTable, TableForGroups } from './groupTables';
import { bergerRounds } from './fixtures';

const sixTables: TableForGroups[] = ['t1', 't2', 't3', 't4', 't5', 't6'].map((tableId) => ({ tableId }));

/** Matches of a round-robin group of `n` players. */
const matchesOf = (n: number) => (n * (n - 1)) / 2;

function loads(assignments: readonly { groupId: string; tableId: string | null }[], groups: readonly GroupForTable[]) {
  const byGroup = new Map(groups.map((g) => [g.groupId, g.matchCount]));
  const out: Record<string, number> = {};
  for (const a of assignments) if (a.tableId) out[a.tableId] = (out[a.tableId] ?? 0) + byGroup.get(a.groupId)!;
  return out;
}

describe('RUL-012 item 1: each group plays on one table, balanced by match count', () => {
  it('RUL-012 AC9: worked example: 15 groups (5 of 5 players, 10 of 4) on 6 tables give 22, 22, 16, 16, 16 and 18 matches', () => {
    const groups: GroupForTable[] = [
      ...[1, 2, 3, 4, 5].map((n) => ({ groupId: `A${n}`, divisionOrder: 1, groupNumber: n, matchCount: matchesOf(5) })),
      ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => ({ groupId: `B${n}`, divisionOrder: 2, groupNumber: n, matchCount: matchesOf(4) })),
    ];
    expect(groups.reduce((s, g) => s + g.matchCount, 0)).toBe(110);
    const result = assignGroupsToTables(groups, sixTables);

    expect(loads(result, groups)).toEqual({ t1: 22, t2: 22, t3: 16, t4: 16, t5: 16, t6: 18 });
    // every group is on exactly one table, and each table holds 2 or 3 groups
    expect(result.map((a) => a.groupId).sort()).toEqual(groups.map((g) => g.groupId).sort());
    const perTable = new Map<string, number>();
    for (const a of result) perTable.set(a.tableId!, (perTable.get(a.tableId!) ?? 0) + 1);
    for (const count of perTable.values()) expect([2, 3]).toContain(count);
  });

  it('RUL-012 AC1: largest group first, to the table with the lowest load; ties by division order, group number, then the lower table id', () => {
    const groups: GroupForTable[] = [
      { groupId: 'kids-2', divisionOrder: 1, groupNumber: 2, matchCount: 6 },
      { groupId: 'men-1', divisionOrder: 2, groupNumber: 1, matchCount: 10 },
      { groupId: 'kids-1', divisionOrder: 1, groupNumber: 1, matchCount: 6 },
    ];
    const result = assignGroupsToTables(groups, [{ tableId: 't2' }, { tableId: 't1' }]);
    expect(result).toEqual([
      { groupId: 'men-1', tableId: 't1' },
      { groupId: 'kids-1', tableId: 't2' },
      { groupId: 'kids-2', tableId: 't2' },
    ]);
  });

  it('RUL-012 AC1: a group that already has a table keeps it and counts towards its load; only groups without one are placed', () => {
    const groups: GroupForTable[] = [
      { groupId: 'old', divisionOrder: 1, groupNumber: 1, matchCount: 10, tableId: 't1' },
      { groupId: 'new-1', divisionOrder: 2, groupNumber: 1, matchCount: 6 },
      { groupId: 'new-2', divisionOrder: 2, groupNumber: 2, matchCount: 6 },
    ];
    const result = assignGroupsToTables(groups, [{ tableId: 't1' }, { tableId: 't2', load: 3 }]);
    expect(result).toEqual([
      { groupId: 'old', tableId: 't1' },
      { groupId: 'new-1', tableId: 't2' },
      // t2 has 3 + 6 = 9, still below t1's 10
      { groupId: 'new-2', tableId: 't2' },
    ]);
  });

  it('RUL-012 AC5: a table out of service gets no group; with no table in service a group stays without one', () => {
    const groups: GroupForTable[] = [
      { groupId: 'g1', divisionOrder: 1, groupNumber: 1, matchCount: 6 },
      { groupId: 'g2', divisionOrder: 1, groupNumber: 2, matchCount: 6 },
    ];
    expect(assignGroupsToTables(groups, [{ tableId: 't1', outOfService: true }, { tableId: 't2' }])).toEqual([
      { groupId: 'g1', tableId: 't2' },
      { groupId: 'g2', tableId: 't2' },
    ]);
    expect(assignGroupsToTables(groups, [{ tableId: 't1', outOfService: true }])).toEqual([
      { groupId: 'g1', tableId: null },
      { groupId: 'g2', tableId: null },
    ]);
  });

  it('RUL-012 AC1: placed all at once, no table has more than the largest group above another (property over many hall sizes)', () => {
    for (let tableCount = 4; tableCount <= 10; tableCount++) {
      for (let players = 32; players <= 100; players += 7) {
        // groups of 4 and 5, sizes differing by at most one (RUL-005)
        const groupCount = Math.max(1, Math.floor(players / 4));
        const sizes = Array.from({ length: groupCount }, (_, i) => 4 + (i < players - groupCount * 4 ? 1 : 0));
        const groups = sizes.map((n, i) => ({ groupId: `g${i + 1}`, divisionOrder: 1, groupNumber: i + 1, matchCount: matchesOf(n) }));
        const tables = Array.from({ length: tableCount }, (_, i) => ({ tableId: `t${String(i + 1).padStart(2, '0')}` }));
        const result = assignGroupsToTables(groups, tables);
        const l = Object.values(loads(result, groups));
        const largest = Math.max(...groups.map((g) => g.matchCount));
        expect(result.every((a) => a.tableId !== null)).toBe(true);
        expect(Math.max(...l) - Math.min(...l, ...(l.length < tableCount ? [0] : []))).toBeLessThanOrEqual(largest);
      }
    }
  });
});

describe('RUL-012 item 2: a table plays its groups one after another', () => {
  it('RUL-012 AC2: every match of the first group in Berger order, then every match of the next group, never interleaved', () => {
    const order = tableMatchOrder([
      { divisionId: 'd', groupId: 'A', rounds: bergerRounds(4) },
      { divisionId: 'd', groupId: 'B', rounds: bergerRounds(3) },
    ]);
    expect(order.map((m) => `${m.groupId}:${m.player1}-${m.player2}`)).toEqual([
      'A:1-4', 'A:2-3', 'A:4-3', 'A:1-2', 'A:2-4', 'A:3-1',
      // a group of 3 plays against the dummy 4 as a bye, so its fixtures carry only real pairs
      ...bergerRounds(3).flatMap((round) => round.map(([a, b]) => `B:${a}-${b}`)),
    ]);
    const lastA = order.map((m) => m.groupId).lastIndexOf('A');
    const firstB = order.map((m) => m.groupId).indexOf('B');
    expect(lastA).toBeLessThan(firstB);
    expect(order.filter((m) => m.groupId === 'A').map((m) => m.roundIndex)).toEqual([0, 0, 1, 1, 2, 2]);
  });
});

describe('RUL-012 item 5: the queue holds its depth; the rest waits behind it', () => {
  it('RUL-012 AC5: fills up to the depth counting what is already queued, and nothing on a table out of service', () => {
    const waiting = ['m1', 'm2', 'm3', 'm4', 'm5'];
    expect(nextQueueMatches(waiting, 0, 3)).toEqual(['m1', 'm2', 'm3']);
    expect(nextQueueMatches(waiting, 2, 3)).toEqual(['m1']);
    expect(nextQueueMatches(waiting, 3, 3)).toEqual([]);
    expect(nextQueueMatches(waiting, 5, 3)).toEqual([]);
    expect(nextQueueMatches(waiting, 0, 3, true)).toEqual([]);
  });
});
