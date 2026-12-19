import { describe, expect, it } from 'vitest';
import {
  addOffReason,
  busyTableIds,
  canAddTable,
  canRemoveTable,
  missingTables,
  pickerOf,
  removeOffReason,
  MAX_TABLES,
  MIN_TABLES,
  type TableRow,
} from '../tables-model';

const row = (id: string, label: string, status: TableRow['status'] = 'free'): TableRow => ({ id, tournamentId: 'current', label, status, eventSeq: 0 });
const none = new Set<string>();

describe('TAB-001 AC1: the tables picker model', () => {
  it('TAB-001 AC1: the limits are 2 to 12 tables', () => {
    expect([MIN_TABLES, MAX_TABLES]).toEqual([2, 12]);
    expect(missingTables(0)).toBe(2);
    expect(missingTables(1)).toBe(1);
    expect(missingTables(2)).toBe(0);
    expect(canRemoveTable(2)).toBe(false);
    expect(canRemoveTable(3)).toBe(true);
    expect(canAddTable(11)).toBe(true);
    expect(canAddTable(12)).toBe(false);
  });

  it('TAB-001 AC1: there is one button per number 1..12, each with the table labelled with that number or none', () => {
    const { slots, others } = pickerOf([row('b', '3'), row('a', '1')]);
    expect(slots.map((s) => s.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(slots.filter((s) => s.table).map((s) => [s.n, s.table?.id])).toEqual([
      [1, 'a'],
      [3, 'b'],
    ]);
    expect(others).toEqual([]);
  });

  it('TAB-001 AC1 Default: a label that is not a number 1..12, or a second table with the same number, is an extra button', () => {
    const { slots, others } = pickerOf([row('a', '2'), row('z', '2'), row('c', 'Stôl 4'), row('d', '13'), row('e', '05')]);
    expect(slots[1].table?.id).toBe('a');
    expect(slots[3].table).toBeNull();
    expect(others.map((r) => r.id).sort()).toEqual(['c', 'd', 'e', 'z']);
  });

  it('TAB-001 AC1: a selected table is off at the minimum, while playing, or while matches wait on it', () => {
    expect(removeOffReason(row('a', '1'), 2, none)).toBe('limitMin');
    expect(removeOffReason(row('a', '1'), 3, none)).toBeNull();
    expect(removeOffReason(row('a', '1', 'in_play'), 3, none)).toBe('inPlay');
    expect(removeOffReason(row('a', '1'), 3, new Set(['a']))).toBe('matchLocked');
    expect(removeOffReason(row('a', '1'), 2, new Set(['a']))).toBe('matchLocked');
    expect(removeOffReason(row('a', '1', 'out_of_service'), 3, none)).toBeNull();
  });

  it('TAB-001 AC1: an unselected number is off at the maximum only', () => {
    expect(addOffReason(0)).toBeNull();
    expect(addOffReason(11)).toBeNull();
    expect(addOffReason(12)).toBe('limitMax');
  });

  it('TAB-001 AC1: the busy tables are those with a match in play or in the queue on the board', () => {
    const busy = busyTableIds([
      { id: 'a', current: null, queue: [] },
      { id: 'b', current: { matchId: 'm1' }, queue: [] },
      { id: 'c', current: null, queue: [{ matchId: 'm2' }] },
    ]);
    expect([...busy].sort()).toEqual(['b', 'c']);
  });
});
