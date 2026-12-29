/**
 * The TV's rotation (DSH-007 items 4 and 8 to 15) as pure functions: the steps of a round, and a position that moves
 * through them as time passes or as a person at the TV opens, skips, pauses or hides a page. A round is the tables for
 * 2 minutes (with two pages they alternate every 15 s, item 3); every page of the group standings, 20 s each (#1318);
 * the bracket for 40 s when playoffs exist; the sponsors for 20 s when there are any (SPN-008); the support page for
 * 20 s while support is on (SPN-013); then the tables again. The times are the ones a TV starts with (item 11).
 */
const STANDINGS_MS = 20_000;

export const TV_TIMING = {
  tablesMs: 120_000,
  tablePageMs: 15_000,
  standingsMs: STANDINGS_MS,
  // A bracket takes longer to read than a page of tables: twice the time (DSH-007 item 4).
  bracketMs: 2 * STANDINGS_MS,
  sponsorsMs: 20_000,
  supportMs: 20_000,
} as const;

/** DSH-007 item 11: how far a page's time can be changed, and by how much at once. */
export const TV_TIME = { minMs: 10_000, maxMs: 300_000, stepMs: 10_000 } as const;

/** The kinds of page, in the order of a round. */
export const TV_VIEWS = ['tables', 'standings', 'bracket', 'sponsors', 'support'] as const;
export type TvView = (typeof TV_VIEWS)[number];

export interface TvSlide {
  view: TvView;
  /** The page on screen, 0-based: of the tables, of the standings (#1318) or of a bracket in parts (item 18); 0 on the sponsors and support. */
  page: number;
}

/** A step of a round. Its key names what it shows, so a page is found again when others appear or go (item 8). */
export interface TvStep extends TvSlide {
  key: string;
}

export interface TvRotationOptions {
  /** The standings pages there are to show (#1318), a key each that names the division and its page. */
  standings: string[];
  /** The divisions with a bracket to show; one of them has its turn per round. */
  brackets: string[];
  /** How many parts a division's bracket is shown in (item 18, the projector mode); one when it is not listed. */
  bracketParts?: Record<string, number>;
  /** Whether the tournament has sponsors to show (SPN-008). */
  sponsors: boolean;
  /** Whether the tournament's support is on (SPN-013). */
  support: boolean;
  /** How many pages of tables there are (1 or 2). */
  pages: number;
}

/** What a person changed on this TV (items 11 to 13): the time and the hiding belong to the kind of page. */
export interface TvPrefs {
  times: Partial<Record<TvView, number>>;
  hidden: TvView[];
}

export const TV_NO_PREFS: TvPrefs = { times: {}, hidden: [] };

/** Everything the rotation runs on: what there is to show, and this TV's settings. */
export interface TvPlan extends TvRotationOptions {
  prefs: TvPrefs;
}

/** Where the rotation stands. */
export interface TvPosition {
  /** The step on screen; `page` is the standings page or the bracket's part, 0 for every other view. */
  view: TvView;
  page: number;
  key: string;
  /** How long the step has been on screen, in ms. */
  elapsed: number;
  /** The round, from 0. */
  round: number;
  /** The division whose bracket has its turn in this round; the next round has the next one (item 4). */
  turn: string | null;
  /** Counts the times a step came on screen or started again, so the bar can start again with it. */
  visit: number;
  /** Whether a person opened this page: an opened hidden page stays for its time (item 12). */
  opened: boolean;
  /** Whether there was no other page to switch to (item 8). */
  alone: boolean;
  paused: boolean;
}

export const TV_START: TvPosition = { view: 'tables', page: 0, key: 'tables', elapsed: 0, round: 0, turn: null, visit: 0, opened: false, alone: true, paused: false };

/** The steps of a round, one dot each (item 8). The tables are one step, their pages alternate inside it. */
export function tvSteps({ standings, brackets, bracketParts, sponsors, support }: TvRotationOptions, turn: string | null = null): TvStep[] {
  const division = turnOf(turn, brackets);
  return [
    { view: 'tables', page: 0, key: 'tables' },
    ...standings.map((key, page): TvStep => ({ view: 'standings', page, key })),
    ...(division !== null
      ? Array.from({ length: Math.max(1, bracketParts?.[division] ?? 1) }, (_, page): TvStep => ({ view: 'bracket', page, key: page === 0 ? division : `${division}#${page}` }))
      : []),
    ...(sponsors ? [{ view: 'sponsors', page: 0, key: 'sponsors' } as const] : []),
    ...(support ? [{ view: 'support', page: 0, key: 'support' } as const] : []),
  ];
}

/** The division whose turn it is, or the first one when it has no bracket (any more). */
const turnOf = (turn: string | null, brackets: string[]) => (turn !== null && brackets.includes(turn) ? turn : (brackets[0] ?? null));

const same = (a: TvStep, b: TvStep) => a.view === b.view && a.key === b.key;

/** Item 12: whether a kind of page is left out of the rotation. When every kind there is is hidden, the tables show. */
export function tvIsHidden(view: TvView, plan: TvPlan): boolean {
  const { hidden } = plan.prefs;
  if (!hidden.includes(view)) return false;
  return view !== 'tables' || tvSteps(plan).some((s) => !hidden.includes(s.view));
}

/** Item 12: the last kind shown cannot be hidden. */
export function tvCanHide(view: TvView, plan: TvPlan): boolean {
  return tvSteps(plan).some((s) => s.view !== view && !tvIsHidden(s.view, plan));
}

/** Item 11: the shortest time of a kind; two pages of tables need 30 s to be seen both. */
export function tvMinMs(view: TvView, plan: TvPlan): number {
  return view === 'tables' && plan.pages > 1 ? plan.pages * TV_TIMING.tablePageMs : TV_TIME.minMs;
}

/** Item 11: how long a page of this kind stays on this TV. */
export function tvPageMs(view: TvView, plan: TvPlan): number {
  const ms = plan.prefs.times[view] ?? TV_TIMING[`${view}Ms`];
  return Math.min(TV_TIME.maxMs, Math.max(tvMinMs(view, plan), ms));
}

/** Item 11: the settings with this kind's time changed by `deltaMs`, within its limits. */
export function tvWithTime(view: TvView, deltaMs: number, plan: TvPlan): TvPrefs {
  const ms = Math.min(TV_TIME.maxMs, Math.max(tvMinMs(view, plan), tvPageMs(view, plan) + deltaMs));
  return { ...plan.prefs, times: { ...plan.prefs.times, [view]: ms } };
}

/** Item 12: the settings with this kind hidden, or put back; unchanged when it is the last kind shown. */
export function tvWithHiddenToggled(view: TvView, plan: TvPlan): TvPrefs {
  const { hidden } = plan.prefs;
  if (tvIsHidden(view, plan)) return { ...plan.prefs, hidden: hidden.filter((v) => v !== view) };
  if (!tvCanHide(view, plan)) return plan.prefs;
  return { ...plan.prefs, hidden: [...hidden, view] };
}

/** Whether there is another page to switch to; with only the brackets shown, the next division's is one (item 8). */
function isAlone(at: TvStep, plan: TvPlan): boolean {
  if (at.view === 'bracket' && plan.brackets.length > 1 && !tvIsHidden('bracket', plan)) return false;
  return !tvSteps(plan).some((s) => !same(s, at) && !tvIsHidden(s.view, plan));
}

/** The next (or previous) step that is not hidden. Only passing the end of a round going forward starts a new one. */
function move(p: TvPosition, direction: 1 | -1, plan: TvPlan): TvPosition {
  const { brackets } = plan;
  const steps = tvSteps(plan, p.turn);
  const order = (s: TvSlide) => TV_VIEWS.indexOf(s.view) * 1_000 + s.page;
  let from = steps.findIndex((s) => same(s, p));
  // The step is gone: count from its place in the round.
  if (from < 0) from = steps.filter((s) => order(s) < order(p)).length - (direction === 1 ? 1 : 0);
  for (let i = 1; i <= steps.length; i += 1) {
    const raw = from + direction * i;
    const index = ((raw % steps.length) + steps.length) % steps.length;
    if (tvIsHidden(steps[index]!.view, plan)) continue;
    const newRound = raw >= steps.length;
    const now = turnOf(p.turn, brackets);
    const turn = newRound && now !== null ? brackets[(brackets.indexOf(now) + 1) % brackets.length]! : now;
    // Another division's bracket can have another number of parts, so its round is read from its own steps.
    const step = newRound ? tvSteps(plan, turn).find((s) => !tvIsHidden(s.view, plan)) : steps[index];
    if (!step) return p;
    return { ...p, ...step, elapsed: 0, round: p.round + (newRound ? 1 : 0), turn, visit: p.visit + 1, opened: false, alone: isAlone(step, plan) };
  }
  return p;
}

/**
 * Fits the position to what there is to show now (item 8): the page on screen stays with its time; when it is gone, or
 * was hidden without a person opening it, the next one shows; a page that was the only one starts its time again when
 * another appears.
 */
export function tvSettle(position: TvPosition, plan: TvPlan): TvPosition {
  const steps = tvSteps(plan, position.turn);
  const present = steps.find((s) => same(s, position));
  // A bracket shown in fewer parts than before (its next round, or the other look): its last part, from zero.
  const rest = position.view === 'bracket' && !present ? steps.filter((s) => s.view === 'bracket').at(-1) : undefined;
  if (rest && position.key.startsWith(`${turnOf(position.turn, plan.brackets)}#`)) {
    return tvSettle({ ...position, page: rest.page, key: rest.key, elapsed: 0, visit: position.visit + 1 }, plan);
  }
  if (!present || (tvIsHidden(position.view, plan) && !position.opened)) return move(position, 1, plan);
  const turn = turnOf(position.turn, plan.brackets);
  const p = present.page === position.page && turn === position.turn ? position : { ...position, page: present.page, turn };
  const alone = isAlone(p, plan);
  if (alone === p.alone) return p;
  return alone ? { ...p, alone } : { ...p, alone, elapsed: 0, visit: p.visit + 1 };
}

/** The position after `ms` more on screen. A paused TV stays where it is (item 10). */
export function tvAdvance(position: TvPosition, ms: number, plan: TvPlan): TvPosition {
  let p = tvSettle(position, plan);
  let left = Math.max(0, ms);
  while (!p.paused && !p.alone) {
    const rest = tvPageMs(p.view, plan) - p.elapsed;
    if (left < rest) break;
    left -= Math.max(0, rest);
    p = move(p, 1, plan);
  }
  return p.paused ? p : { ...p, elapsed: p.elapsed + left };
}

/** Item 9: a person opens a page: its time starts from zero, in the same round, and a paused TV stays paused. */
export function tvOpen(p: TvPosition, step: TvStep, plan: TvPlan): TvPosition {
  return { ...p, view: step.view, page: step.page, key: step.key, elapsed: 0, visit: p.visit + 1, opened: true, alone: isAlone(step, plan) };
}

/** Item 15: the next or previous page that is not hidden. */
export function tvSkip(p: TvPosition, direction: 1 | -1, plan: TvPlan): TvPosition {
  return p.alone ? p : move(p, direction, plan);
}

/** What is on screen: the step, with the page of the tables that shows now (item 3). */
export function tvSlide(p: TvPosition, plan: TvPlan): TvSlide {
  if (p.view !== 'tables') return { view: p.view, page: p.page };
  return { view: 'tables', page: Math.floor(p.elapsed / TV_TIMING.tablePageMs) % Math.max(1, plan.pages) };
}

/** Up to this many tables fit on one page; more are split evenly over two pages that alternate (DSH-007 item 3). */
export const TV_TABLES_PER_PAGE = 6;

/** The tables split into pages: one page up to 6 tables, otherwise two even halves (7 → 4 + 3, 10 → 5 + 5). */
export function tvTablePages<T>(tables: T[]): T[][] {
  if (tables.length <= TV_TABLES_PER_PAGE) return [tables];
  const first = Math.ceil(tables.length / 2);
  return [tables.slice(0, first), tables.slice(first)];
}

/**
 * DSH-007 item 1 (#1310): how much the TV's content is scaled to fit its room: 1 when it fits, otherwise the largest
 * scale (rounded down to a hundredth) at which both its width and its height fit. An unmeasured room (0) keeps 1.
 */
export function tvFitScale(area: { width: number; height: number }, content: { width: number; height: number }): number {
  if (area.width <= 0 || area.height <= 0 || content.width <= 0 || content.height <= 0) return 1;
  const scale = Math.min(1, area.width / content.width, area.height / content.height);
  return Math.floor(scale * 100) / 100;
}

/**
 * The standings cards' sizes at TV scale (tv.css: `.tv-standings`, `.tv-group-card`, `.tv-standings-row`): the grid's
 * smallest column and gap, and a card's height as its fixed parts plus one row per player.
 */
export const TV_STANDINGS = { minColumn: 480, gap: 15, cardBase: 78, row: 42 } as const;
export type TvStandingsSizes = Record<keyof typeof TV_STANDINGS, number>;

/** The same sizes in the projector mode (item 18; tv-projector.css), whose type is larger. */
export const TV_PROJECTOR_STANDINGS: TvStandingsSizes = { minColumn: 600, gap: 12, cardBase: 98, row: 54 };

/** The room the standings have at 1920×1080 before the screen has measured it. */
export const TV_STAGE = { width: 1720, height: 640 } as const;

/** A group card's height at TV scale for a group of `players`. */
export function tvGroupHeight(players: number, sizes: TvStandingsSizes = TV_STANDINGS): number {
  return sizes.cardBase + Math.max(0, players) * sizes.row;
}

/**
 * DSH-007 item 4 (#1310): the groups split into standings pages that fit the room, whole groups only, in order, as many
 * per page as fit. The grid lays them out a row of `columns` at a time, each row as tall as its tallest card; a page
 * takes rows while they fit. A row taller than the room still gets a page of its own (the screen then scales it).
 */
export function tvStandingsPages<T>(
  groups: T[],
  playersOf: (group: T) => number,
  area: { width: number; height: number } = TV_STAGE,
  sizes: TvStandingsSizes = TV_STANDINGS,
): T[][] {
  if (groups.length === 0) return [];
  const columns = Math.max(1, Math.floor((area.width + sizes.gap) / (sizes.minColumn + sizes.gap)));
  const pages: T[][] = [];
  let page: T[] = [];
  let used = 0;
  for (let i = 0; i < groups.length; i += columns) {
    const row = groups.slice(i, i + columns);
    const height = Math.max(...row.map((g) => tvGroupHeight(playersOf(g), sizes)));
    const need = page.length > 0 ? sizes.gap + height : height;
    if (page.length > 0 && used + need > area.height) {
      pages.push(page);
      page = [];
      used = 0;
    }
    used += page.length > 0 ? sizes.gap + height : height;
    page.push(...row);
  }
  pages.push(page);
  return pages;
}

/** One standings page (#1318): whole groups of one division only, headed with that division's name. */
export interface TvStandingsPage<D, G> {
  division: D;
  groups: G[];
}

/**
 * DSH-007 item 4 (#1318): the standings pages of every division, in the given division order (the divisions screen's,
 * DIV-001 item 9). Each division's groups are paged on their own (`tvStandingsPages`), so a page never mixes divisions;
 * a division with no groups has no page. With no room (below the TV layout, the page scrolls) there are no pages.
 */
export function tvDivisionStandingsPages<D, G>(
  divisions: D[],
  groupsOf: (division: D) => G[],
  playersOf: (group: G) => number,
  area: { width: number; height: number } = TV_STAGE,
  sizes: TvStandingsSizes = TV_STANDINGS,
): Array<TvStandingsPage<D, G>> {
  return divisions.flatMap((division) => tvStandingsPages(groupsOf(division), playersOf, area, sizes).map((groups) => ({ division, groups })));
}
