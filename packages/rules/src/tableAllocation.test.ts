import { describe, expect, it } from 'vitest';
import { allocateMatchesToTables, TableState, KeyedMatch, PlayerBusyWindow } from './tableAllocation';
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

function keyed(id: string, a: string, b: string, roundIndex = 0): KeyedMatch & { id: string } {
  return { id, divisionId: 'd', groupId: 'g', roundIndex, matchIndex: 0, player1: 0, player2: 0, player1Key: a, player2Key: b };
}

function window(playerKey: string, startMinute: number): PlayerBusyWindow {
  return { playerKey, startMinute, endMinute: startMinute + 15 };
}

describe('Table allocation with existing queues (RUL-012 AC2, AC3, AC5)', () => {
  it('RUL-012 AC2, AC3: a match whose player is busy at the free slot is skipped without using the slot; the next valid match takes it', () => {
    // Two tables, depth 3. T2 is full and slow; T1 has two queued matches, so its free slot is minute 30.
    const tables: TableState[] = [
      { tableId: 'T1', freeAtMinute: 30, queuedCount: 2 },
      { tableId: 'T2', freeAtMinute: 45, queuedCount: 3 },
    ];
    const busy = [
      window('A2', 0), window('A3', 0), // A2-3 on T2 at 0
      window('B2', 15), window('B3', 15), // B2-3 on T2 at 15
      window('A1', 30), window('A2', 30), // A1-2 on T2 at 30
      window('C1', 0), window('C2', 0), window('C3', 15), window('C4', 15), // T1's own queue
    ];
    const order = [keyed('A2-4', 'A2', 'A4'), keyed('A3-1', 'A3', 'A1'), keyed('B2-4', 'B2', 'B4')];
    const result = allocateMatchesToTables(order, tables, 15, 3, { playerBusy: busy });
    expect(result.allocated.map((a) => [a.match.id, a.tableId, a.startMinute])).toEqual([['B2-4', 'T1', 30]]);
    expect(result.unallocated.map((m) => m.id)).toEqual(['A2-4', 'A3-1']);
  });

  it('RUL-012 AC5: existing queue counts reduce the room, and full or out-of-service tables get nothing', () => {
    const tables: TableState[] = [
      { tableId: 'T1', freeAtMinute: 45, queuedCount: 3 },
      { tableId: 'T2', freeAtMinute: 30, queuedCount: 2 },
      { tableId: 'T3', freeAtMinute: 0, outOfService: true },
    ];
    const order = [keyed('m1', 'P1', 'P2'), keyed('m2', 'P3', 'P4'), keyed('m3', 'P5', 'P6')];
    const result = allocateMatchesToTables(order, tables, 15, 3, { playerBusy: [] });
    expect(result.allocated.map((a) => [a.match.id, a.tableId])).toEqual([['m1', 'T2']]);
    expect(result.unallocated).toHaveLength(2);
  });

  it('RUL-012 AC2: a skipped match is dealt later in the same pass once a slot moves to a time where it fits', () => {
    // P1 is busy only at minute 0; T1 free at 0 takes P3-P4 first, then P1-P2 fits T1 at 15.
    const tables: TableState[] = [{ tableId: 'T1', freeAtMinute: 0 }];
    const order = [keyed('m1', 'P1', 'P2'), keyed('m2', 'P3', 'P4')];
    const result = allocateMatchesToTables(order, tables, 15, 3, { playerBusy: [window('P1', 0)] });
    expect(result.allocated.map((a) => [a.match.id, a.startMinute])).toEqual([['m2', 0], ['m1', 15]]);
  });

  it('RUL-012 AC3, AC5: seeded random states never overlap a player and never leave a queue short while a valid match exists', () => {
    let seed = 12345;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    for (let iter = 0; iter < 300; iter++) {
      const depth = 1 + Math.floor(rand() * 3);
      const playerCount = 4 + Math.floor(rand() * 10);
      const tableCount = 1 + Math.floor(rand() * 5);
      const busy: PlayerBusyWindow[] = [];
      const tables: TableState[] = [];
      for (let t = 0; t < tableCount; t++) {
        const queued = Math.floor(rand() * (depth + 1));
        for (let q = 0; q < queued; q++) {
          // Existing queued matches each commit two distinct players at q*15.
          const a = Math.floor(rand() * playerCount);
          let b = Math.floor(rand() * playerCount);
          if (b === a) b = (a + 1) % playerCount;
          busy.push(window(`P${a}`, q * 15), window(`P${b}`, q * 15));
        }
        tables.push({ tableId: `T${t}`, freeAtMinute: queued * 15, queuedCount: queued, outOfService: rand() < 0.15 });
      }
      const order: Array<KeyedMatch & { id: string }> = [];
      for (let m = 0; m < 25; m++) {
        const a = Math.floor(rand() * playerCount);
        let b = Math.floor(rand() * playerCount);
        if (b === a) b = (a + 1) % playerCount;
        order.push(keyed(`m${m}`, `P${a}`, `P${b}`));
      }
      // Existing windows may already overlap by construction; only new matches are checked against them.
      const result = allocateMatchesToTables(order, tables, 15, depth, { playerBusy: busy });

      const intervals = new Map<string, number[]>();
      for (const w of busy) intervals.set(w.playerKey, [...(intervals.get(w.playerKey) ?? []), w.startMinute]);
      for (const a of result.allocated) {
        for (const k of [a.match.player1Key!, a.match.player2Key!]) {
          const starts = intervals.get(k) ?? [];
          expect(starts.every((s) => Math.abs(s - a.startMinute) >= 15)).toBe(true);
          starts.push(a.startMinute);
          intervals.set(k, starts);
        }
      }
      const finalCount = new Map(tables.map((t) => [t.tableId, t.queuedCount ?? 0]));
      const finalFree = new Map(tables.map((t) => [t.tableId, t.freeAtMinute]));
      for (const a of result.allocated) {
        finalCount.set(a.tableId, (finalCount.get(a.tableId) ?? 0) + 1);
        finalFree.set(a.tableId, a.startMinute + 15);
      }
      for (const t of tables) expect(finalCount.get(t.tableId)!).toBeLessThanOrEqual(Math.max(depth, t.queuedCount ?? 0));
      for (const m of result.unallocated) {
        for (const t of tables) {
          if (t.outOfService || (finalCount.get(t.tableId) ?? 0) >= depth) continue;
          const start = finalFree.get(t.tableId)!;
          const fits = [m.player1Key!, m.player2Key!].every((k) => (intervals.get(k) ?? []).every((s) => Math.abs(s - start) >= 15));
          expect(fits).toBe(false);
        }
      }
    }
  });
});
