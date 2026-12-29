import { describe, expect, it } from 'vitest';
import {
  TV_NO_PREFS, TV_STAGE, TV_STANDINGS, TV_START, TV_TABLES_PER_PAGE, TV_TIMING, tvAdvance, tvCanHide, tvDivisionStandingsPages, tvFitScale, tvGroupHeight,
  tvIsHidden, tvMinMs, tvOpen, tvPageMs, tvSettle, tvSkip, tvSlide, tvStandingsPages, tvSteps, tvTablePages, tvWithHiddenToggled, tvWithTime,
  type TvPlan, type TvPosition, type TvView,
} from '../rotation';

const s = 1_000;

/** What there is to show, as the older tests write it: missing parts are off, `true` is one page or one bracket. */
interface Shown { standings: number | boolean; bracket: boolean; sponsors?: boolean; support?: boolean; pages?: number }
const names = (prefix: string, count: number) => Array.from({ length: count }, (_, i) => `${prefix}${i}`);
const planOf = ({ standings, bracket, sponsors = false, support = false, pages = 1 }: Shown): TvPlan => ({
  standings: names('g', Number(standings)), brackets: names('b', Number(bracket)), sponsors, support, pages, prefs: TV_NO_PREFS,
});
/** What a TV nobody touches shows `ms` after it opened, and in which round. */
const tvSlideAt = (ms: number, shown: Shown) => tvSlide(tvAdvance(TV_START, ms, planOf(shown)), planOf(shown));
const tvCycleAt = (ms: number, shown: Shown) => tvAdvance(TV_START, ms, planOf(shown)).round;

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
      // With the tables alone there is no switch, so no new round (DSH-007 item 8).
      expect(tvCycleAt(round * 20 * s, options)).toBe(after.length > 0 ? 1 : 0);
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

/** Everything on: 2 standings pages, 2 brackets, sponsors, support and one page of tables; `over` changes it. */
type Over = Partial<Omit<TvPlan, 'standings' | 'brackets'>> & { standings?: number | string[]; brackets?: number | string[] };
const full = ({ standings = 2, brackets = 2, ...over }: Over = {}): TvPlan => ({
  sponsors: true, support: true, pages: 1, prefs: TV_NO_PREFS, ...over,
  standings: typeof standings === 'number' ? names('g', standings) : standings,
  brackets: typeof brackets === 'number' ? names('b', brackets) : brackets,
});
/** A person opens the step of that kind and page. */
const go = (p: TvPosition, { view, page }: { view: TvView; page: number }, plan: TvPlan) =>
  tvOpen(p, tvSteps(plan, p.turn).find((x) => x.view === view && x.page === page)!, plan);
const hiding = (...hidden: TvView[]) => ({ prefs: { times: {}, hidden } });
const start = (plan: TvPlan) => tvSettle(TV_START, plan);
const at = (p: TvPosition) => `${p.view}${p.page}`;
/** The steps that come up while the time runs, from `p` on. */
const walk = (p: TvPosition, plan: TvPlan, count: number) => {
  const seen = [at(p)];
  for (let i = 1; i < count; i += 1) {
    p = tvAdvance(p, tvPageMs(p.view, plan) - p.elapsed, plan);
    seen.push(at(p));
  }
  return seen;
};

describe('DSH-007 AC8: one dot per step of the round', () => {
  it('DSH-007 AC8: the tables are one step, then a step per standings page, the bracket, the sponsors and support', () => {
    expect(tvSteps(full({ pages: 2 })).map((x) => `${x.view}${x.page}`)).toEqual(['tables0', 'standings0', 'standings1', 'bracket0', 'sponsors0', 'support0']);
    expect(tvSteps(full({ standings: 0, brackets: 0, sponsors: false, support: false }))).toEqual([{ view: 'tables', page: 0, key: 'tables' }]);
  });

  it('DSH-007 AC8: the page on screen keeps its time when other steps appear or go', () => {
    const plan = full();
    const p = tvAdvance(start(plan), 130 * s, plan);
    expect([at(p), p.elapsed]).toEqual(['standings0', 10 * s]);
    const later = tvSettle(p, full({ standings: 5, sponsors: false }));
    expect([at(later), later.elapsed]).toEqual(['standings0', 10 * s]);
  });

  it.each([false, true])('DSH-007 AC8, AC10: a bracket on screen stays when another division gets its own (paused: %s)', (paused) => {
    const one = full({ brackets: ['muzi'] });
    // Round 1 of a tournament with one bracket so far.
    const p = { ...go(tvAdvance(start(one), 260 * s, one), { view: 'bracket', page: 0 }, one), elapsed: 5 * s, paused };
    expect([p.round, p.key]).toEqual([1, 'muzi']);
    for (const brackets of [['muzi', 'zeny'], ['deti', 'muzi']]) {
      const more = full({ brackets });
      const later = tvSettle(p, more);
      expect([later.view, later.key, later.turn, later.elapsed, later.paused]).toEqual(['bracket', 'muzi', 'muzi', 5 * s, paused]);
      // The next round has the next division's.
      expect(tvAdvance({ ...later, paused: false }, 80 * s, more)).toMatchObject({ view: 'tables', turn: brackets.find((b) => b !== 'muzi') });
    }
    // Its own bracket is gone: the other division's shows, from zero.
    expect(tvSettle(p, full({ brackets: ['zeny'] }))).toMatchObject({ view: 'bracket', key: 'zeny', elapsed: 0, paused });
  });

  it.each([false, true])('DSH-007 AC8, AC10: a standings page stays when an earlier division leaves the standings (paused: %s)', (paused) => {
    const plan = full({ standings: ['deti:0', 'muzi:0', 'muzi:1', 'zeny:0'] });
    const p = { ...go(start(plan), { view: 'standings', page: 3 }, plan), elapsed: 5 * s, paused };
    const later = tvSettle(p, full({ standings: ['deti:0', 'zeny:0'] }));
    expect(later).toMatchObject({ view: 'standings', key: 'zeny:0', page: 1, elapsed: 5 * s, paused });
    // The page is gone when its own division leaves.
    expect(tvSettle(p, full({ standings: ['deti:0'] }))).toMatchObject({ view: 'bracket', elapsed: 0, paused });
  });

  it.each([false, true])('DSH-007 AC8: when the page on screen is gone the next one not hidden shows from zero (paused: %s)', (paused) => {
    const p: TvPosition = { ...tvAdvance(start(full()), 145 * s, full()), paused };
    expect(at(p)).toBe('standings1');
    const gone = tvSettle(p, full({ standings: 1 }));
    expect([at(gone), gone.elapsed, gone.paused]).toEqual(['bracket0', 0, paused]);
    expect(at(tvSettle(p, full({ standings: 1, ...hiding('bracket') })))).toBe('sponsors0');
    // The last step goes: the tables of the next round.
    const last = go(start(full()), { view: 'support', page: 0 }, full());
    const next = tvSettle(last, full({ support: false }));
    expect([at(next), next.round]).toEqual(['tables0', 1]);
  });

  it('DSH-007 AC8: with no other page there is no switch, and the time starts from zero when one appears', () => {
    const only = full({ standings: 0, brackets: 0, sponsors: false, support: false, pages: 2 });
    const p = tvAdvance(start(only), 3_600 * s, only);
    expect([at(p), p.alone, p.round]).toEqual(['tables0', true, 0]);
    expect(tvSlide(tvAdvance(p, 15 * s, only), only).page).toBe(1);
    const joined = tvSettle(p, full());
    expect([at(joined), joined.alone, joined.elapsed]).toEqual(['tables0', false, 0]);
  });
});

describe('DSH-007 AC9: opening a page', () => {
  it('DSH-007 AC9: a dot opens its page from zero and the rotation goes on from there', () => {
    const plan = full();
    const p = go(tvAdvance(start(plan), 50 * s, plan), { view: 'standings', page: 1 }, plan);
    expect([at(p), p.elapsed]).toEqual(['standings1', 0]);
    expect(at(tvAdvance(p, 19 * s, plan))).toBe('standings1');
    expect(walk(p, plan, 5)).toEqual(['standings1', 'bracket0', 'sponsors0', 'support0', 'tables0']);
  });

  it('DSH-007 AC9: opening the page on screen starts its time again, the tables on their first page', () => {
    const plan = full({ pages: 2 });
    const p = tvAdvance(start(plan), 20 * s, plan);
    expect(tvSlide(p, plan).page).toBe(1);
    const again = go(p, { view: 'tables', page: 0 }, plan);
    expect([again.elapsed, tvSlide(again, plan).page, again.visit > p.visit]).toEqual([0, 0, true]);
  });

  it('DSH-007 AC9: only going forward past the last step starts a new round', () => {
    const plan = full();
    const last = go(start(plan), { view: 'support', page: 0 }, plan);
    expect(last.round).toBe(0);
    expect(go(last, { view: 'bracket', page: 0 }, plan).round).toBe(0);
    expect(tvSkip(start(plan), -1, plan)).toMatchObject({ view: 'support', round: 0 });
    expect(tvSkip(last, 1, plan)).toMatchObject({ view: 'tables', round: 1 });
    expect(tvAdvance(last, 20 * s, plan)).toMatchObject({ view: 'tables', round: 1 });
    // Also when the bracket itself is hidden.
    const noBracket = full(hiding('bracket'));
    expect(tvAdvance(start(noBracket), 200 * s, noBracket)).toMatchObject({ view: 'tables', round: 1 });
  });

  it('DSH-007 AC9: with only the brackets shown, the next division has its turn', () => {
    const plan = full(hiding('tables', 'standings', 'sponsors', 'support'));
    const p = start(plan);
    expect([at(p), p.alone]).toEqual(['bracket0', false]);
    expect(tvAdvance(p, 40 * s, plan)).toMatchObject({ view: 'bracket', round: p.round + 1, elapsed: 0 });
    const one = full({ brackets: 1, ...hiding('tables', 'standings', 'sponsors', 'support') });
    expect(start(one).alone).toBe(true);
  });
});

describe('DSH-007 AC10: pause', () => {
  it('DSH-007 AC10: a paused page stays, and goes on from the same point', () => {
    const plan = full({ pages: 2 });
    const p = { ...tvAdvance(start(plan), 20 * s, plan), paused: true };
    const later = tvAdvance(p, 600 * s, plan);
    expect([later.elapsed, tvSlide(later, plan)]).toEqual([20 * s, { view: 'tables', page: 1 }]);
    const running = { ...later, paused: false };
    expect(at(tvAdvance(running, 99 * s, plan))).toBe('tables0');
    expect(at(tvAdvance(running, 100 * s, plan))).toBe('standings0');
  });

  it('DSH-007 AC10: opening or hiding a page leaves the TV paused, on the new page at zero', () => {
    const p = { ...tvAdvance(start(full()), 20 * s, full()), paused: true };
    expect(go(p, { view: 'bracket', page: 0 }, full())).toMatchObject({ view: 'bracket', elapsed: 0, paused: true });
    expect(tvAdvance(p, 0, full(hiding('tables')))).toMatchObject({ view: 'standings', page: 0, elapsed: 0, paused: true });
  });
});

describe('DSH-007 AC11: the time of a kind of page', () => {
  it('DSH-007 AC11: ±10 s change every page of the kind and no other', () => {
    const plan = full();
    const longer = full({ prefs: tvWithTime('standings', 10 * s, plan) });
    expect((['tables', 'standings', 'bracket', 'sponsors', 'support'] as const).map((v) => tvPageMs(v, longer) / s)).toEqual([120, 30, 40, 20, 20]);
    expect(at(tvAdvance(start(longer), 149 * s, longer))).toBe('standings0');
    expect(at(tvAdvance(start(longer), 150 * s, longer))).toBe('standings1');
    expect(at(tvAdvance(start(longer), 180 * s, longer))).toBe('bracket0');
  });

  it('DSH-007 AC11: from 10 s to 5 minutes', () => {
    let plan = full();
    for (let i = 0; i < 40; i += 1) plan = full({ prefs: tvWithTime('support', -10 * s, plan) });
    expect(tvPageMs('support', plan)).toBe(10 * s);
    for (let i = 0; i < 40; i += 1) plan = full({ prefs: tvWithTime('support', 10 * s, plan) });
    expect(tvPageMs('support', plan)).toBe(300 * s);
  });

  it('DSH-007 AC11: two table pages stay at least 30 s, also with a shorter stored time, and step from there', () => {
    const prefs = { times: { tables: 10 * s }, hidden: [] };
    expect(tvPageMs('tables', full({ prefs }))).toBe(10 * s);
    const two = full({ pages: 2, prefs });
    expect([tvMinMs('tables', two), tvPageMs('tables', two)]).toEqual([30 * s, 30 * s]);
    expect(tvWithTime('tables', 10 * s, two).times.tables).toBe(40 * s);
    expect(tvMinMs('standings', two)).toBe(10 * s);
  });

  it('DSH-007 AC11: a page shown for its new time or longer gives way at once, a paused one on resuming', () => {
    const plan = full();
    const p = tvAdvance(start(plan), 110 * s, plan);
    const short = full({ prefs: tvWithTime('tables', -10 * s, plan) });
    expect(tvAdvance(p, 0, short)).toMatchObject({ view: 'standings', page: 0, elapsed: 0 });
    expect(at(tvAdvance({ ...p, elapsed: 109 * s }, 0, short))).toBe('tables0');
    const paused = tvAdvance({ ...p, paused: true }, 60 * s, short);
    expect(at(paused)).toBe('tables0');
    expect(tvAdvance({ ...paused, paused: false }, 0, short)).toMatchObject({ view: 'standings', elapsed: 0 });
  });
});

describe('DSH-007 AC12: hiding a kind of page', () => {
  it('DSH-007 AC12: hiding the standings skips all of them in every round until they are put back', () => {
    const plan = full({ prefs: tvWithHiddenToggled('standings', full()) });
    expect(walk(start(plan), plan, 6)).toEqual(['tables0', 'bracket0', 'sponsors0', 'support0', 'tables0', 'bracket0']);
    expect(tvWithHiddenToggled('standings', plan).hidden).toEqual([]);
  });

  it('DSH-007 AC12: an opened hidden page stays for its time, then the rotation goes on without it', () => {
    const plan = full(hiding('standings'));
    const p = go(start(plan), { view: 'standings', page: 0 }, plan);
    expect(at(tvAdvance(p, 19 * s, plan))).toBe('standings0');
    expect(walk(p, plan, 3)).toEqual(['standings0', 'bracket0', 'sponsors0']);
  });

  it('DSH-007 AC12: the last kind shown, among those the round has, cannot be hidden', () => {
    const plan = full({ standings: 0, brackets: 0, support: false, ...hiding('sponsors', 'support') });
    expect(tvCanHide('tables', plan)).toBe(false);
    expect(tvWithHiddenToggled('tables', plan)).toBe(plan.prefs);
    expect(tvCanHide('tables', full(hiding('sponsors', 'support')))).toBe(true);
  });

  it('DSH-007 AC12: a kind that goes away by itself and comes back is still hidden', () => {
    const { prefs } = full(hiding('sponsors'));
    expect(walk(start(full({ sponsors: false, prefs })), full({ sponsors: false, prefs }), 5)).not.toContain('sponsors0');
    expect(tvIsHidden('sponsors', full({ prefs }))).toBe(true);
  });

  it('DSH-007 AC12: while only hidden kinds are left the tables show, and give way at once when another appears', () => {
    const { prefs } = full(hiding('tables', 'sponsors'));
    const bare = full({ standings: 0, brackets: 0, support: false, prefs });
    const p = tvAdvance(start(bare), 5 * s, bare);
    expect([at(p), tvIsHidden('tables', bare), tvCanHide('tables', bare)]).toEqual(['tables0', false, false]);
    expect(tvSettle(p, full({ prefs }))).toMatchObject({ view: 'standings', page: 0, elapsed: 0 });
  });
});

describe('DSH-007 AC15: the next and previous page', () => {
  it('DSH-007 AC15: both skip hidden pages', () => {
    const plan = full(hiding('standings', 'support'));
    expect(at(tvSkip(start(plan), 1, plan))).toBe('bracket0');
    expect(at(tvSkip(start(plan), -1, plan))).toBe('sponsors0');
    const opened = go(start(plan), { view: 'standings', page: 1 }, plan);
    expect([at(tvSkip(opened, 1, plan)), at(tvSkip(opened, -1, plan))]).toEqual(['bracket0', 'tables0']);
  });
});

describe('DSH-007 AC18: a bracket in parts', () => {
  const plan = (over: Over = {}) => full({ standings: 0, brackets: ['muzi', 'zeny'], bracketParts: { muzi: 3 }, support: false, ...over });

  it('DSH-007 AC18, AC8: each part is a step; a division without parts keeps its one step', () => {
    expect(tvSteps(plan(), 'muzi').map((s) => s.key)).toEqual(['tables', 'muzi', 'muzi#1', 'muzi#2', 'sponsors']);
    expect(tvSteps(plan(), 'zeny').map((s) => s.key)).toEqual(['tables', 'zeny', 'sponsors']);
  });

  it('DSH-007 AC18, AC4: all parts show in the same round, each for the bracket time, then the next division', () => {
    const s = 1_000;
    let p = tvAdvance(TV_START, 0, plan());
    const seen: string[] = [];
    for (const ms of [120, 40, 40, 40, 20, 120, 20]) {
      p = tvAdvance(p, ms * s, plan());
      seen.push(p.key);
    }
    expect(seen).toEqual(['muzi', 'muzi#1', 'muzi#2', 'sponsors', 'tables', 'zeny', 'zeny']);
  });

  it('DSH-007 AC18, AC8: with fewer parts than before the TV stays on that bracket, on its last part from zero', () => {
    const third = tvAdvance(tvOpen(tvAdvance(TV_START, 0, plan()), tvSteps(plan(), 'muzi')[3]!, plan()), 5_000, plan());
    for (const paused of [false, true]) {
      expect(tvSettle({ ...third, paused }, plan({ bracketParts: { muzi: 2 } }))).toMatchObject({ view: 'bracket', key: 'muzi#1', page: 1, elapsed: 0, paused });
      expect(tvSettle({ ...third, paused }, plan({ bracketParts: undefined }))).toMatchObject({ view: 'bracket', key: 'muzi', page: 0, paused });
    }
    expect(tvSettle(third, plan({ brackets: ['zeny'] }))).toMatchObject({ view: 'sponsors' });
  });

  it('DSH-007 AC18, AC12: brackets with different numbers of parts never break a round, whatever is hidden', () => {
    const cases: Array<Record<string, number>> = [{ muzi: 4 }, { muzi: 2 }, { zeny: 3 }];
    for (const bracketParts of cases) {
      const p = plan({ support: true, bracketParts, ...hiding('tables', 'bracket') });
      let at = tvAdvance(TV_START, 0, p);
      const seen = new Set<string>();
      for (let i = 0; i < 8; i += 1) {
        seen.add(at.view);
        at = tvAdvance(at, 20_000, p);
      }
      expect([...seen].sort()).toEqual(['sponsors', 'support']);
    }
  });
});
