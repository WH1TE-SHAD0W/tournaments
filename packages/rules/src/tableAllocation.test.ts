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
    // First two matches go to T1 and T2 at minute 0
    expect(result.allocated[0].tableId).toBe('T1');
    expect(result.allocated[0].startMinute).toBe(0);
    expect(result.allocated[1].tableId).toBe('T2');
    expect(result.allocated[1].startMinute).toBe(0);

    // Third match must wait until T1 or T2 is free at minute 15 and players 1 and 3 are free
    expect(result.allocated[2].startMinute).toBe(15);
    expect(['T1', 'T2']).toContain(result.allocated[2].tableId);
  });
});
