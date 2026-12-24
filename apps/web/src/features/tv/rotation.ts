/**
 * What the TV shows at a moment (DSH-007 item 4), as a pure function of the time since the screen opened. The
 * tables come first for 2 minutes (with two pages they alternate every 15 s, DSH-007 item 3); then every page of the
 * group standings, one after another, for 20 s each (#1318); then the bracket for 40 s when playoffs exist; then the
 * sponsors for 20 s when there are any (SPN-008); then the support page for 20 s while support is on (SPN-013); then
 * the tables again.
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

export type TvView = 'tables' | 'standings' | 'bracket' | 'sponsors' | 'support';

export interface TvSlide {
  view: TvView;
  /** The page on screen, 0-based: of the tables, or of the standings (#1318); 0 on the bracket, the sponsors and support. */
  page: number;
}

export interface TvRotationOptions {
  /** How many standings pages there are to show (#1318); 0 or `false` with no group standings, `true` for one page. */
  standings: number | boolean;
  /** Whether a bracket exists to show (playoffs started and the TV has a bracket view). */
  bracket: boolean;
  /** Whether the tournament has sponsors to show (SPN-008); none by default. */
  sponsors?: boolean;
  /** Whether the tournament's support is on (SPN-013); off by default. */
  support?: boolean;
  /** How many pages of tables there are (1 or 2). */
  pages?: number;
}

const standingsCount = ({ standings }: TvRotationOptions) =>
  typeof standings === 'boolean' ? (standings ? 1 : 0) : Math.max(0, Math.floor(standings));

function cycleMs(options: TvRotationOptions): number {
  return (
    TV_TIMING.tablesMs +
    standingsCount(options) * TV_TIMING.standingsMs +
    (options.bracket ? TV_TIMING.bracketMs : 0) +
    (options.sponsors ? TV_TIMING.sponsorsMs : 0) +
    (options.support ? TV_TIMING.supportMs : 0)
  );
}

export function tvSlideAt(elapsedMs: number, options: TvRotationOptions): TvSlide {
  const pages = Math.max(1, Math.floor(options.pages ?? 1));
  const t = Math.max(0, elapsedMs);
  const at = t % cycleMs(options);
  if (at < TV_TIMING.tablesMs) return { view: 'tables', page: Math.floor(at / TV_TIMING.tablePageMs) % pages };
  const rest = at - TV_TIMING.tablesMs;
  const standings = standingsCount(options);
  if (rest < standings * TV_TIMING.standingsMs) return { view: 'standings', page: Math.floor(rest / TV_TIMING.standingsMs) };
  const afterStandings = rest - standings * TV_TIMING.standingsMs;
  const bracketMs = options.bracket ? TV_TIMING.bracketMs : 0;
  if (afterStandings < bracketMs) return { view: 'bracket', page: 0 };
  if (options.sponsors && afterStandings - bracketMs < TV_TIMING.sponsorsMs) return { view: 'sponsors', page: 0 };
  return { view: 'support', page: 0 };
}

/**
 * Which round of the rotation is on screen, counted from 0 when the screen opened. With brackets in several divisions
 * the TV shows one division's bracket per round, in turn (DSH-007 item 4): a whole bracket at TV scale fills the screen.
 */
export function tvCycleAt(elapsedMs: number, options: TvRotationOptions): number {
  return Math.floor(Math.max(0, elapsedMs) / cycleMs(options));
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

/** The room the standings have at 1920×1080 before the screen has measured it. */
export const TV_STAGE = { width: 1720, height: 640 } as const;

/** A group card's height at TV scale for a group of `players`. */
export function tvGroupHeight(players: number): number {
  return TV_STANDINGS.cardBase + Math.max(0, players) * TV_STANDINGS.row;
}

/**
 * DSH-007 item 4 (#1310): the groups split into standings pages that fit the room, whole groups only, in order, as many
 * per page as fit. The grid lays them out a row of `columns` at a time, each row as tall as its tallest card; a page
 * takes rows while they fit. A row taller than the room still gets a page of its own (the screen then scales it).
 */
export function tvStandingsPages<T>(groups: T[], playersOf: (group: T) => number, area: { width: number; height: number } = TV_STAGE): T[][] {
  if (groups.length === 0) return [];
  const columns = Math.max(1, Math.floor((area.width + TV_STANDINGS.gap) / (TV_STANDINGS.minColumn + TV_STANDINGS.gap)));
  const pages: T[][] = [];
  let page: T[] = [];
  let used = 0;
  for (let i = 0; i < groups.length; i += columns) {
    const row = groups.slice(i, i + columns);
    const height = Math.max(...row.map((g) => tvGroupHeight(playersOf(g))));
    const need = page.length > 0 ? TV_STANDINGS.gap + height : height;
    if (page.length > 0 && used + need > area.height) {
      pages.push(page);
      page = [];
      used = 0;
    }
    used += page.length > 0 ? TV_STANDINGS.gap + height : height;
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
): Array<TvStandingsPage<D, G>> {
  return divisions.flatMap((division) => tvStandingsPages(groupsOf(division), playersOf, area).map((groups) => ({ division, groups })));
}
