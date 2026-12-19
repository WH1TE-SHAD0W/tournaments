import { describe, expect, it } from 'vitest';
import { MAX_TABLES, MIN_TABLES, tableNumberOf } from './tableLimits.js';

describe('table limits (TAB-001 item 1)', () => {
  it('TAB-001 AC1: an event has 2 to 10 tables', () => {
    expect(MIN_TABLES).toBe(2);
    expect(MAX_TABLES).toBe(10);
  });

  it('TAB-001 AC1: a plain number from 1 to the maximum is a picker number', () => {
    expect(tableNumberOf('1')).toBe(1);
    expect(tableNumberOf(' 7 ')).toBe(7);
    expect(tableNumberOf(String(MAX_TABLES))).toBe(MAX_TABLES);
  });

  it('TAB-001 AC1: other labels are not picker numbers', () => {
    for (const label of ['0', '03', String(MAX_TABLES + 1), 'Stôl 3', '2a', '', '-1', '1.5']) {
      expect(tableNumberOf(label)).toBeNull();
    }
  });
});
