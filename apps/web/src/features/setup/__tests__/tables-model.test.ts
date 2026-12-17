import { describe, it, expect } from 'vitest';
import {
  canAddTable,
  canRemoveTable,
  checkLabel,
  keepOrder,
  missingTables,
  sameLabelElsewhere,
  sortTables,
  LABEL_MAX,
  MAX_TABLES,
  MIN_TABLES,
} from '../tables-model';

// Synthetic table labels only.
const row = (id: string, label: string) => ({ id, label });

describe('TAB-001 AC1: the table count limits the screen offers', () => {
  it('TAB-001 AC1: the event needs 4 to 10 tables', () => {
    expect(MIN_TABLES).toBe(4);
    expect(MAX_TABLES).toBe(10);
  });

  it('TAB-001 AC1: says how many tables are still missing below 4, and nothing from 4 on', () => {
    expect(missingTables(0)).toBe(4);
    expect(missingTables(1)).toBe(3);
    expect(missingTables(3)).toBe(1);
    expect(missingTables(4)).toBe(0);
    expect(missingTables(9)).toBe(0);
  });

  it('TAB-001 AC1: adding is allowed one table at a time below 10, and not at 10', () => {
    expect(canAddTable(0)).toBe(true);
    expect(canAddTable(9)).toBe(true);
    expect(canAddTable(10)).toBe(false);
  });

  it('TAB-001 AC1: removing is allowed above 4 tables only', () => {
    expect(canRemoveTable(5)).toBe(true);
    expect(canRemoveTable(4)).toBe(false);
    expect(canRemoveTable(0)).toBe(false);
  });
});

describe('TAB-001 AC1: table labels', () => {
  it('TAB-001 AC1: a label is trimmed before it is sent', () => {
    expect(checkLabel('  Stôl 1  ')).toEqual({ label: 'Stôl 1', problem: null });
  });

  it('TAB-001 AC1: an empty or blank label is refused on the screen', () => {
    expect(checkLabel('')).toEqual({ label: '', problem: 'labelRequired' });
    expect(checkLabel('   ')).toEqual({ label: '', problem: 'labelRequired' });
  });

  it('TAB-001 AC1: a label of 40 characters is accepted and 41 is refused', () => {
    expect(checkLabel('a'.repeat(LABEL_MAX)).problem).toBeNull();
    expect(checkLabel('a'.repeat(LABEL_MAX + 1)).problem).toBe('labelTooLong');
  });

  it('TAB-001 AC1: a character outside the BMP counts once, as the server counts it', () => {
    expect(checkLabel('😀'.repeat(LABEL_MAX)).problem).toBeNull();
    expect(checkLabel('😀'.repeat(LABEL_MAX + 1)).problem).toBe('labelTooLong');
  });

  it('TAB-001 AC1: a label equal to another table (trimmed) is found, and the table itself is not', () => {
    const rows = [row('a', 'Stôl 1'), row('b', 'Stôl 2')];
    expect(sameLabelElsewhere(rows, ' Stôl 1 ')).toBe(true);
    expect(sameLabelElsewhere(rows, 'Stôl 1', 'a')).toBe(false);
    expect(sameLabelElsewhere(rows, 'Stôl 1', 'b')).toBe(true);
    expect(sameLabelElsewhere(rows, '   ')).toBe(false);
  });
});

describe('TAB-001 AC1: labels sort naturally', () => {
  it('TAB-001 AC1: "Stôl 2" comes before "Stôl 10"', () => {
    const sorted = sortTables([row('x', 'Stôl 10'), row('y', 'Stôl 2'), row('z', 'Stôl 1')]);
    expect(sorted.map((r) => r.label)).toEqual(['Stôl 1', 'Stôl 2', 'Stôl 10']);
  });

  it('TAB-001 AC1: the id breaks a tie so every read gives the same order', () => {
    const sorted = sortTables([row('b', 'Kurt'), row('a', 'Kurt')]);
    expect(sorted.map((r) => r.id)).toEqual(['a', 'b']);
  });

  it('TAB-001 AC1: keeps the order of the rows while someone types; a new row goes to the end', () => {
    const before = ['c', 'a', 'b'];
    const rows = [row('a', 'Stôl 1'), row('b', 'Stôl 2'), row('c', 'Stôl 10'), row('d', 'Stôl 3')];
    expect(keepOrder(rows, before).map((r) => r.id)).toEqual(['c', 'a', 'b', 'd']);
  });

  it('TAB-001 AC1: a removed row leaves the kept order without moving the others', () => {
    const rows = [row('a', 'Stôl 1'), row('c', 'Stôl 10')];
    expect(keepOrder(rows, ['c', 'b', 'a']).map((r) => r.id)).toEqual(['c', 'a']);
  });
});
