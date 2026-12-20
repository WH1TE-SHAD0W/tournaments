import { describe, expect, it } from 'vitest';
import { cutLineAfter } from './cutLine';

/** Synthetic ids; the names live in the screens' tests (docs/05-slovak.md). */
const rows = ['p1', 'p2', 'p3', 'p4'];

describe('the cut line follows the last eligible qualifier (ADM-019 AC6, DSH-004 AC4)', () => {
  it('ADM-019 AC6: a club player ranked 2nd in a group of 2 per group puts the line under the 3rd row', () => {
    // Two go through: the 1st and, because the 2nd is a skipped club player, the 3rd (RUL-009 item 4).
    expect(cutLineAfter(rows, ['p1', 'p3'])).toBe(2);
  });

  it('DSH-004 AC4: a club player ranked last leaves the line under the 2nd row', () => {
    expect(cutLineAfter(rows, ['p1', 'p2'])).toBe(1);
  });

  it('DSH-004 AC2: the line goes below a whole tied block and only when somebody stays out', () => {
    expect(cutLineAfter(rows, ['p1'], ['p2', 'p3'])).toBe(2);
    // Everybody qualifies: no line.
    expect(cutLineAfter(rows, rows)).toBe(-1);
    // Nobody qualifies yet: no line.
    expect(cutLineAfter(rows, [])).toBe(-1);
  });

  it('DSH-004 AC2: a set reads the same as a list, and an empty table has no line', () => {
    expect(cutLineAfter(rows, new Set(['p1', 'p3']), new Set())).toBe(2);
    expect(cutLineAfter([], ['p1'])).toBe(-1);
  });
});
