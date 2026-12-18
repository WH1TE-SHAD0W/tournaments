/**
 * What the TV shows at a moment (DSH-007 item 4), as a pure function of the time since the screen opened. The
 * tables come first for 2 minutes (with two pages they alternate every 15 s, DSH-007 item 3); then the group
 * standings for 20 s when there are any; then the bracket for 20 s when playoffs exist; then the tables again.
 */
export const TV_TIMING = {
  tablesMs: 120_000,
  tablePageMs: 15_000,
  standingsMs: 20_000,
  bracketMs: 20_000,
} as const;

export type TvView = 'tables' | 'standings' | 'bracket';

export interface TvSlide {
  view: TvView;
  /** The page of tables shown, 0-based; 0 outside the tables. */
  page: number;
}

export interface TvRotationOptions {
  /** Whether any group standings exist to show. */
  standings: boolean;
  /** Whether a bracket exists to show (playoffs started and the TV has a bracket view). */
  bracket: boolean;
  /** How many pages of tables there are (1 or 2). */
  pages?: number;
}

export function tvSlideAt(elapsedMs: number, options: TvRotationOptions): TvSlide {
  const pages = Math.max(1, Math.floor(options.pages ?? 1));
  const t = Math.max(0, elapsedMs);
  const cycle =
    TV_TIMING.tablesMs + (options.standings ? TV_TIMING.standingsMs : 0) + (options.bracket ? TV_TIMING.bracketMs : 0);
  const at = t % cycle;
  if (at < TV_TIMING.tablesMs) return { view: 'tables', page: Math.floor(at / TV_TIMING.tablePageMs) % pages };
  const rest = at - TV_TIMING.tablesMs;
  if (options.standings && rest < TV_TIMING.standingsMs) return { view: 'standings', page: 0 };
  return { view: 'bracket', page: 0 };
}
