import { describe, expect, it } from 'vitest';
import { TV_TABLES_PER_PAGE, TV_TIMING, tvCycleAt, tvSlideAt, tvTablePages } from '../rotation';

const s = 1_000;

describe('DSH-007 AC4: the TV rotates tables, then the group standings, then the bracket', () => {
  it('DSH-007 AC4: shows the tables for 2 minutes, then the standings for 20 s, then the tables again', () => {
    const opts = { standings: true, bracket: false };
    expect(tvSlideAt(0, opts).view).toBe('tables');
    expect(tvSlideAt(119 * s, opts).view).toBe('tables');
    expect(tvSlideAt(120 * s, opts).view).toBe('standings');
    expect(tvSlideAt(139 * s, opts).view).toBe('standings');
    expect(tvSlideAt(140 * s, opts).view).toBe('tables');
    expect(tvSlideAt(260 * s, opts).view).toBe('standings');
  });

  it('DSH-007 AC4: when playoffs exist the bracket follows the standings for 20 s', () => {
    const opts = { standings: true, bracket: true };
    expect(tvSlideAt(140 * s, opts).view).toBe('bracket');
    expect(tvSlideAt(159 * s, opts).view).toBe('bracket');
    expect(tvSlideAt(160 * s, opts).view).toBe('tables');
  });

  it('DSH-007 AC4: the round counts whole rotations, so each round can show the next division’s bracket', () => {
    const opts = { standings: true, bracket: true };
    expect(tvCycleAt(0, opts)).toBe(0);
    expect(tvCycleAt(159 * s, opts)).toBe(0);
    expect(tvCycleAt(160 * s, opts)).toBe(1);
    expect(tvCycleAt(320 * s, opts)).toBe(2);
    expect(tvCycleAt(-5, opts)).toBe(0);
  });

  it('DSH-007 AC4: with nothing else to show the tables stay on screen', () => {
    const opts = { standings: false, bracket: false };
    for (const t of [0, 120 * s, 140 * s, 10 * 60 * s]) expect(tvSlideAt(t, opts).view).toBe('tables');
  });

  it('DSH-007 AC4: two pages of tables alternate every 15 s, one page never moves', () => {
    const two = { standings: true, bracket: false, pages: 2 };
    expect(tvSlideAt(0, two).page).toBe(0);
    expect(tvSlideAt(14 * s, two).page).toBe(0);
    expect(tvSlideAt(15 * s, two).page).toBe(1);
    expect(tvSlideAt(30 * s, two).page).toBe(0);
    expect(tvSlideAt(130 * s, two)).toEqual({ view: 'standings', page: 0 });
    expect(tvSlideAt(45 * s, { standings: false, bracket: false }).page).toBe(0);
  });

  it('DSH-007 AC4: the timings are the owner’s (#47): 2 min, 15 s pages, 20 s each', () => {
    expect(TV_TIMING).toEqual({ tablesMs: 120_000, tablePageMs: 15_000, standingsMs: 20_000, bracketMs: 20_000 });
    expect(tvSlideAt(-5, { standings: true, bracket: true }).view).toBe('tables');
  });
});

describe('DSH-007 AC3: more than 6 tables are split evenly over two pages', () => {
  it('DSH-007 AC3: up to 6 tables are one page; 7 to 10 are two even halves in table order', () => {
    const ids = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
    expect(TV_TABLES_PER_PAGE).toBe(6);
    expect(tvTablePages([])).toEqual([[]]);
    expect(tvTablePages(ids(6))).toEqual([ids(6)]);
    expect(tvTablePages(ids(7))).toEqual([[1, 2, 3, 4], [5, 6, 7]]);
    expect(tvTablePages(ids(8)).map((p) => p.length)).toEqual([4, 4]);
    expect(tvTablePages(ids(9)).map((p) => p.length)).toEqual([5, 4]);
    expect(tvTablePages(ids(10))).toEqual([[1, 2, 3, 4, 5], [6, 7, 8, 9, 10]]);
  });
});
