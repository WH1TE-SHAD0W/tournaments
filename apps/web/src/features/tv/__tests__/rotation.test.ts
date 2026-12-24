import { describe, expect, it } from 'vitest';
import { TV_STAGE, TV_STANDINGS, TV_TABLES_PER_PAGE, TV_TIMING, tvCycleAt, tvDivisionStandingsPages, tvFitScale, tvGroupHeight, tvSlideAt, tvStandingsPages, tvTablePages } from '../rotation';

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

  it('DSH-007 AC4: when playoffs exist the bracket follows the standings for 40 s, twice a standings page', () => {
    const opts = { standings: true, bracket: true };
    expect(tvSlideAt(140 * s, opts).view).toBe('bracket');
    expect(tvSlideAt(179 * s, opts).view).toBe('bracket');
    expect(tvSlideAt(180 * s, opts).view).toBe('tables');
  });

  it('DSH-007 AC4: the round counts whole rotations, so each round can show the next division’s bracket', () => {
    const opts = { standings: true, bracket: true };
    expect(tvCycleAt(0, opts)).toBe(0);
    expect(tvCycleAt(179 * s, opts)).toBe(0);
    expect(tvCycleAt(180 * s, opts)).toBe(1);
    expect(tvCycleAt(360 * s, opts)).toBe(2);
    expect(tvCycleAt(-5, opts)).toBe(0);
  });

  it('SPN-008 AC1, DSH-007 AC4: the sponsors end the round for 20 s, after the standings pages and the bracket', () => {
    const opts = { standings: 2, bracket: true, sponsors: true };
    expect(tvSlideAt(159 * s, opts).view).toBe('standings');
    expect(tvSlideAt(199 * s, opts).view).toBe('bracket');
    expect(tvSlideAt(200 * s, opts)).toEqual({ view: 'sponsors', page: 0 });
    expect(tvSlideAt(219 * s, opts).view).toBe('sponsors');
    expect(tvSlideAt(220 * s, opts).view).toBe('tables');
    expect(tvCycleAt(219 * s, opts)).toBe(0);
    expect(tvCycleAt(220 * s, opts)).toBe(1);
    expect(tvSlideAt(420 * s, opts).view).toBe('sponsors');
  });

  it('SPN-008 AC4: the sponsors follow whichever part comes last', () => {
    expect(tvSlideAt(140 * s, { standings: 1, bracket: false, sponsors: true }).view).toBe('sponsors');
    expect(tvSlideAt(120 * s, { standings: 0, bracket: true, sponsors: true }).view).toBe('bracket');
    expect(tvSlideAt(140 * s, { standings: 0, bracket: true, sponsors: true }).view).toBe('bracket');
    expect(tvSlideAt(160 * s, { standings: 0, bracket: true, sponsors: true }).view).toBe('sponsors');
    expect(tvSlideAt(120 * s, { standings: 0, bracket: false, sponsors: true }).view).toBe('sponsors');
    expect(tvSlideAt(140 * s, { standings: 0, bracket: false, sponsors: true }).view).toBe('tables');
  });

  it('SPN-008 AC3: without sponsors the rotation is unchanged', () => {
    const opts = { standings: 1, bracket: true };
    for (let t = 0; t < 400; t += 1) expect(tvSlideAt(t * s, { ...opts, sponsors: false })).toEqual(tvSlideAt(t * s, opts));
    expect(tvSlideAt(180 * s, { ...opts, sponsors: false }).view).toBe('tables');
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

  it('DSH-007 AC4: the timings are the owner’s (#47, #1503): 2 min, 15 s pages, 20 s each, the bracket 40 s', () => {
    expect(TV_TIMING).toEqual({ tablesMs: 120_000, tablePageMs: 15_000, standingsMs: 20_000, bracketMs: 40_000, sponsorsMs: 20_000, supportMs: 20_000 });
    expect(tvSlideAt(-5, { standings: true, bracket: true }).view).toBe('tables');
  });
});

describe('SPN-013: the support page ends each round', () => {
  const flags = [false, true];
  const combinations = flags.flatMap((standings) =>
    flags.flatMap((bracket) => flags.flatMap((sponsors) => flags.map((support) => ({ standings, bracket, sponsors, support })))),
  );

  it.each(combinations)(
    'SPN-013 AC1, SPN-008 AC1, DSH-007 AC4: one round with standings=$standings bracket=$bracket sponsors=$sponsors support=$support',
    (options) => {
      // Every part that exists, in order, after the 2 minutes of tables: one entry per 20 s it stays on screen.
      const after = (['standings', 'bracket', 'sponsors', 'support'] as const)
        .filter((view) => options[view])
        .flatMap((view) => Array<string>(TV_TIMING[`${view}Ms`] / (20 * s)).fill(view));
      const expected = [...Array<string>(6).fill('tables'), ...after];
      const round = expected.length;
      const seen = Array.from({ length: round * 2 }, (_, slot) => tvSlideAt(slot * 20 * s, options).view);
      expect(seen).toEqual([...expected, ...expected]);
      expect(tvCycleAt((round * 20 - 1) * s, options)).toBe(0);
      expect(tvCycleAt(round * 20 * s, options)).toBe(1);
    },
  );

  it('SPN-013 AC1: the support page lasts 20 s, and without it the rotation is unchanged', () => {
    const opts = { standings: 1, bracket: false, support: true };
    expect(TV_TIMING.supportMs).toBe(20_000);
    expect(tvSlideAt(140 * s, opts)).toEqual({ view: 'support', page: 0 });
    expect(tvSlideAt(159 * s, opts).view).toBe('support');
    expect(tvSlideAt(160 * s, opts).view).toBe('tables');
    for (let t = 0; t < 400; t += 1) expect(tvSlideAt(t * s, { ...opts, support: false })).toEqual(tvSlideAt(t * s, { standings: 1, bracket: false }));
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

describe('DSH-007 AC1 (#1310): every TV page fits the screen', () => {
  it('DSH-007 AC1: content that fits keeps its size', () => {
    expect(tvFitScale({ width: 1720, height: 700 }, { width: 1720, height: 650 })).toBe(1);
  });

  it('DSH-007 AC1: content taller or wider than the room is scaled down by the larger overflow, rounded down', () => {
    expect(tvFitScale({ width: 1720, height: 700 }, { width: 1720, height: 933 })).toBe(0.75);
    expect(tvFitScale({ width: 1000, height: 700 }, { width: 3000, height: 700 })).toBe(0.33);
  });

  it('DSH-007 AC1: an unmeasured room or content keeps the size', () => {
    expect(tvFitScale({ width: 0, height: 0 }, { width: 1720, height: 900 })).toBe(1);
    expect(tvFitScale({ width: 1720, height: 700 }, { width: 0, height: 0 })).toBe(1);
  });
});

describe('DSH-007 AC4 (#1310): the group standings split into pages of whole groups', () => {
  const groups = (sizes: number[]) => sizes.map((players, i) => ({ id: `g${i + 1}`, players }));
  const ids = (pages: Array<Array<{ id: string }>>) => pages.map((p) => p.map((g) => g.id));
  const players = (g: { players: number }) => g.players;

  it('DSH-007 AC4: groups that fit stay on one page', () => {
    expect(ids(tvStandingsPages(groups([4, 4, 4, 4, 4, 4]), players))).toEqual([['g1', 'g2', 'g3', 'g4', 'g5', 'g6']]);
  });

  it('DSH-007 AC4: more groups than fit split into pages of whole rows of the grid, in order, as many as fit', () => {
    // At 1720×640, three columns; a group of 4 is 246 px, so two rows fit (507 px) and a third does not.
    const pages = tvStandingsPages(groups([4, 4, 4, 4, 4, 4, 4, 4, 4]), players, TV_STAGE);
    expect(ids(pages)).toEqual([
      ['g1', 'g2', 'g3', 'g4', 'g5', 'g6'],
      ['g7', 'g8', 'g9'],
    ]);
    expect(pages.flat()).toHaveLength(9);
  });

  it('DSH-007 AC4: a row is as tall as its tallest group, and a group is never split', () => {
    // A group of 10 is 498 px: its row and a row of 4s (498 + 15 + 246 = 759) do not fit 640 together.
    expect(ids(tvStandingsPages(groups([10, 4, 4, 4, 4, 4]), players, TV_STAGE))).toEqual([
      ['g1', 'g2', 'g3'],
      ['g4', 'g5', 'g6'],
    ]);
  });

  it('DSH-007 AC4: a row taller than the room gets a page of its own', () => {
    expect(ids(tvStandingsPages(groups([20, 4]), players, { width: 500, height: 300 }))).toEqual([['g1'], ['g2']]);
  });

  it('DSH-007 AC4: the columns follow the room’s width; no groups, no pages', () => {
    expect(ids(tvStandingsPages(groups([4, 4, 4]), players, { width: 980, height: 260 }))).toEqual([['g1', 'g2'], ['g3']]);
    expect(tvStandingsPages([], players)).toEqual([]);
    expect(tvGroupHeight(4)).toBe(TV_STANDINGS.cardBase + 4 * TV_STANDINGS.row);
  });

  it('DSH-007 AC4 (#1318): every standings page shows in the same round, 20 s each, before the bracket', () => {
    const opts = { standings: 3, bracket: true };
    const cycle = TV_TIMING.tablesMs + 3 * TV_TIMING.standingsMs + TV_TIMING.bracketMs;
    expect(tvSlideAt(119 * s, opts)).toEqual({ view: 'tables', page: 0 });
    expect(tvSlideAt(120 * s, opts)).toEqual({ view: 'standings', page: 0 });
    expect(tvSlideAt(139 * s, opts)).toEqual({ view: 'standings', page: 0 });
    expect(tvSlideAt(140 * s, opts)).toEqual({ view: 'standings', page: 1 });
    expect(tvSlideAt(160 * s, opts)).toEqual({ view: 'standings', page: 2 });
    expect(tvSlideAt(179 * s, opts)).toEqual({ view: 'standings', page: 2 });
    expect(tvSlideAt(180 * s, opts)).toEqual({ view: 'bracket', page: 0 });
    expect(tvSlideAt(199 * s, opts).view).toBe('bracket');
    expect(tvSlideAt(219 * s, opts).view).toBe('bracket');
    expect(tvSlideAt(cycle, opts)).toEqual({ view: 'tables', page: 0 });
    // The next round shows every page again, from the first.
    expect([0, 1, 2].map((p) => tvSlideAt(cycle + 120 * s + p * 20 * s, opts).page)).toEqual([0, 1, 2]);
  });

  it('DSH-007 AC4 (#1318): the round lasts 2 min + 20 s per standings page + the bracket slot', () => {
    expect(tvCycleAt(2 * 60 * s + 5 * 20 * s - 1, { standings: 5, bracket: false })).toBe(0);
    expect(tvCycleAt(2 * 60 * s + 5 * 20 * s, { standings: 5, bracket: false })).toBe(1);
    expect(tvCycleAt(2 * 60 * s + 2 * 20 * s + 40 * s - 1, { standings: 2, bracket: true })).toBe(0);
    expect(tvCycleAt(2 * 60 * s + 2 * 20 * s + 40 * s, { standings: 2, bracket: true })).toBe(1);
    // One page and `true` are the same rotation; no pages and `false` skip the standings.
    expect(tvSlideAt(130 * s, { standings: 1, bracket: true })).toEqual(tvSlideAt(130 * s, { standings: true, bracket: true }));
    expect(tvSlideAt(125 * s, { standings: 0, bracket: true }).view).toBe('bracket');
  });

  it('DSH-007 AC4 (#1318): a standings page holds one division’s groups only, divisions in the given order', () => {
    const divisions = [
      { id: 'd-deti', groups: groups([4, 4, 4, 4, 4, 4, 4, 4]) },
      { id: 'd-prazdna', groups: [] },
      { id: 'd-zeny', groups: groups([4]) },
    ];
    const pages = tvDivisionStandingsPages(divisions, (d) => d.groups, players, { width: 1720, height: 640 });
    expect(pages.map((p) => p.division.id)).toEqual(['d-deti', 'd-deti', 'd-zeny']);
    expect(ids(pages.map((p) => p.groups))).toEqual([['g1', 'g2', 'g3', 'g4', 'g5', 'g6'], ['g7', 'g8'], ['g1']]);
    expect(tvDivisionStandingsPages([], (d: { groups: never[] }) => d.groups, players)).toEqual([]);
  });
});
