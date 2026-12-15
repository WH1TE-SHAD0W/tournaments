import { describe, expect, it } from 'vitest';
import { allocateMatchesToTables, TableState } from './tableAllocation';
import { ScheduledMatch } from './masterOrder';

describe('Table allocation and match dealing (RUL-012)', () => {
  it('RUL-012 AC2, AC4, AC5, AC6: deals matches to soonest-free table respecting player availability and 15 min duration', () => {
    const masterOrder: readonly ScheduledMatch[] = [
      { divisionId: 'div1', groupId: 'g1', roundIndex: 0, matchIndex: 0, player1: 1, player2: 2 },
      { divisionId: 'div1', groupId: 'g1', roundIndex: 0, matchIndex: 1, player1: 3, player2: 4 },
      { divisionId: 'div1', groupId: 'g1', roundIndex: 1, matchIndex: 0, player1: 1, player2: 3 },
    ];

    const tables: readonly TableState[] = [
      { tableId: 'T1', freeAtMinute: 0 },
      { tableId: 'T2', freeAtMinute: 0 },
      { tableId: 'T3', freeAtMinute: 0, outOfService: true },
    ];

    const result = allocateMatchesToTables(masterOrder, tables, 15);
    expect(result.allocated).toHaveLength(3);
    expect(result.allocated[0].tableId).toBe('T1');
    expect(result.allocated[0].startMinute).toBe(0);
    expect(result.allocated[1].tableId).toBe('T2');
    expect(result.allocated[1].startMinute).toBe(0);

    expect(result.allocated[2].startMinute).toBe(15);
    expect(['T1', 'T2']).toContain(result.allocated[2].tableId);
  });

  it('RUL-012 AC3: A player is never in two matches at once (overlapping times or both in play)', () => {
    const masterOrder: readonly ScheduledMatch[] = [
      { divisionId: 'div1', groupId: 'g1', roundIndex: 0, matchIndex: 0, player1: 1, player2: 2 },
      { divisionId: 'div1', groupId: 'g1', roundIndex: 0, matchIndex: 1, player1: 1, player2: 3 },
    ];

    const tables: readonly TableState[] = [
      { tableId: 'T1', freeAtMinute: 0 },
      { tableId: 'T2', freeAtMinute: 0 },
    ];

    const result = allocateMatchesToTables(masterOrder, tables, 15);
    expect(result.allocated).toHaveLength(2);
    expect(result.allocated[0].match.player1).toBe(1);
    expect(result.allocated[0].startMinute).toBe(0);

    expect(result.allocated[1].startMinute).toBeGreaterThanOrEqual(15);

    const playerIntervals = new Map<string, { start: number; end: number }[]>();
    for (const alloc of result.allocated) {
      const p1 = `${alloc.match.divisionId}:${alloc.match.groupId}:p${alloc.match.player1}`;
      const p2 = `${alloc.match.divisionId}:${alloc.match.groupId}:p${alloc.match.player2}`;
      const start = alloc.startMinute;
      const end = start + 15;

      for (const pid of [p1, p2]) {
        if (!playerIntervals.has(pid)) {
          playerIntervals.set(pid, []);
        }
        const intervals = playerIntervals.get(pid)!;
        for (const interval of intervals) {
          const overlap = Math.max(0, Math.min(end, interval.end) - Math.max(start, interval.start));
          expect(overlap).toBe(0);
        }
        intervals.push({ start, end });
      }
    }
  });

  it('RUL-012 AC5: Each queue holds at most its depth (default 3) of upcoming matches; out-of-service tables get none', () => {
    const masterOrder: readonly ScheduledMatch[] = [
      { divisionId: 'div1', groupId: 'g1', roundIndex: 0, matchIndex: 0, player1: 1, player2: 2 },
      { divisionId: 'div1', groupId: 'g1', roundIndex: 0, matchIndex: 1, player1: 3, player2: 4 },
      { divisionId: 'div1', groupId: 'g1', roundIndex: 0, matchIndex: 2, player1: 5, player2: 6 },
      { divisionId: 'div1', groupId: 'g1', roundIndex: 1, matchIndex: 0, player1: 7, player2: 8 },
    ];

    const tables: readonly TableState[] = [
      { tableId: 'T1', freeAtMinute: 0 },
      { tableId: 'T2', freeAtMinute: 0, outOfService: true },
    ];

    const result = allocateMatchesToTables(masterOrder, tables, 15, 2);
    expect(result.allocated).toHaveLength(2);
    expect(result.allocated.every(a => a.tableId === 'T1')).toBe(true);
    expect(result.unallocated).toHaveLength(2);
  });

  it('RUL-012 AC6: Tables form one pool across divisions (a table freed by a finished group or division takes matches from any division)', () => {
    const masterOrder: readonly ScheduledMatch[] = [
      { divisionId: 'divA', groupId: 'g1', roundIndex: 0, matchIndex: 0, player1: 1, player2: 2 },
      { divisionId: 'divB', groupId: 'g2', roundIndex: 0, matchIndex: 0, player1: 1, player2: 2 },
    ];

    const tables: readonly TableState[] = [
      { tableId: 'T1', freeAtMinute: 0 },
    ];

    const result = allocateMatchesToTables(masterOrder, tables, 15);
    expect(result.allocated).toHaveLength(2);
    expect(result.allocated[0].match.divisionId).toBe('divA');
    expect(result.allocated[1].match.divisionId).toBe('divB');
    expect(result.allocated[1].tableId).toBe('T1');
  });
});
