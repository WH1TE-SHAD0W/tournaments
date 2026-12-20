import { divisionAge, suggestSplit } from '@tournaments/rules';
import type { AdminDivision } from './divisions-model';

/**
 * The age timeline of the divisions screen (DIV-001 item 4, DIV-002 items 1 and 4, DIV-003), as pure functions so
 * placement, the histogram and the gaps are tested without a browser. Ported from the turnajový manažér design
 * (`App.tsx`: `histogram`, `coverageDiagnostics`, `ticks`, `sparklinePath`); the design's gender filter is not ported.
 */

/** A lane of the track: `all` spans both rows, `M` is the top row (Muži) and `F` the bottom row (Ženy). */
export type Lane = 'all' | 'M' | 'F';

/** The view-only max-age select (design: 60, 80, 90, 100, 120); 100 is the design's default. */
export const MAX_AGE_OPTIONS = [60, 80, 90, 100, 120] as const;
export const DEFAULT_MAX_AGE = 100;

/** A player as the timeline reads it: only the age, the sex and the status (admin-only data, no names). */
export interface TimelinePlayer {
  age: number | null;
  sex: string | null;
  status: string;
}

export function laneOf(sexRule: AdminDivision['sexRule']): Lane {
  return sexRule === 'male' ? 'M' : sexRule === 'female' ? 'F' : 'all';
}

/** Two rows (Muži / Ženy) as soon as one division is for one sex only; otherwise one row. */
export function usesDualLanes(divisions: readonly Pick<AdminDivision, 'sexRule'>[]): boolean {
  return divisions.some((division) => division.sexRule !== 'any');
}

/** Left edge of an age on the axis, in percent: each age is one equal slot from 0 to `maxAge`. */
export function agePercent(age: number, maxAge: number): number {
  return (age / (maxAge + 1)) * 100;
}

export interface TimelineBlock {
  division: AdminDivision;
  lane: Lane;
  leftPct: number;
  widthPct: number;
  /** The division reaches the end of the visible axis (its range may go on beyond it). */
  reachesEnd: boolean;
  /** DIV-003: a division that has left `pool` (started or later) is drawn locked. */
  locked: boolean;
}

/**
 * One block per division, clipped to the visible axis. A division that starts above the axis is not drawn.
 * Blocks are ordered by lower age, then `all` before `M` before `F` (the design's order), so the tab order follows the axis.
 * `orderBy` gives the ranges the order is read from (by default the drawn ones): while an edge is dragged the screen
 * passes the saved ranges, so the blocks keep their order in the page and the dragged handle keeps its pointer
 * capture (#1304). A division missing from `orderBy` is ordered by its own range.
 */
export function placeBlocks(divisions: readonly AdminDivision[], maxAge: number, orderBy: readonly AdminDivision[] = divisions): TimelineBlock[] {
  const laneOrder: Record<Lane, number> = { all: 0, M: 1, F: 2 };
  const orderMin = new Map(orderBy.map((division) => [division.id, division.minAge]));
  const minOf = (division: AdminDivision) => orderMin.get(division.id) ?? division.minAge;
  return divisions
    .filter((division) => division.minAge <= maxAge && division.maxAge >= 0)
    .map((division) => {
      const min = clamp(division.minAge, 0, maxAge);
      const max = clamp(division.maxAge, 0, maxAge);
      return {
        division,
        lane: laneOf(division.sexRule),
        leftPct: agePercent(min, maxAge),
        widthPct: agePercent(max - min + 1, maxAge),
        reachesEnd: division.maxAge >= maxAge,
        locked: division.stage !== 'pool',
      };
    })
    .sort((a, b) => minOf(a.division) - minOf(b.division) || laneOrder[a.lane] - laneOrder[b.lane]);
}

export interface AgeBin {
  age: number;
  count: number;
  countM: number;
  countF: number;
  /** Players at this age or younger (the running total). */
  cumulative: number;
}

export interface AgeHistogram {
  bins: AgeBin[];
  /** The tallest bin, at least 1, so heights never divide by zero. */
  maxBin: number;
  /** The density line: a weighted moving average over ±2 years (weights 1, 2, 3, 2, 1), as in the design. */
  smooth: number[];
  maxSmooth: number;
  /** Players counted: active players whose age is known. */
  total: number;
}

/**
 * The age histogram of the active players (DIV-002 item 1: the pool the divisions are cut from). A player without an
 * age, or one who is not active (withdrawn, waitlist, pending), is not counted. An age above the axis goes in its last bin.
 */
export function buildHistogram(players: readonly TimelinePlayer[], maxAge: number): AgeHistogram {
  const bins: AgeBin[] = Array.from({ length: maxAge + 1 }, (_, age) => ({ age, count: 0, countM: 0, countF: 0, cumulative: 0 }));
  let total = 0;
  for (const player of players) {
    if (player.status !== 'active' || player.age === null || !Number.isFinite(player.age)) continue;
    const bin = bins[clamp(Math.floor(player.age), 0, maxAge)]!;
    bin.count += 1;
    if (player.sex === 'M') bin.countM += 1;
    else if (player.sex === 'F') bin.countF += 1;
    total += 1;
  }
  let running = 0;
  let maxBin = 1;
  for (const bin of bins) {
    running += bin.count;
    bin.cumulative = running;
    maxBin = Math.max(maxBin, bin.count);
  }
  const smooth = bins.map((_, index) => {
    let sum = 0;
    let weights = 0;
    for (let offset = -2; offset <= 2; offset += 1) {
      const neighbour = bins[index + offset];
      if (!neighbour) continue;
      const weight = 3 - Math.abs(offset);
      sum += neighbour.count * weight;
      weights += weight;
    }
    return sum / weights;
  });
  return { bins, maxBin, smooth, maxSmooth: Math.max(0.5, ...smooth), total };
}

/** A player as the range count reads it: the timeline's fields plus the id and the stored division. */
export interface CountedPlayer extends TimelinePlayer {
  id: string;
  divisionId: string | null;
  /** ADM-018: a club player under 18 counts as if aged 18, never in the 0–18 division (DIV-001 item 7). */
  clubPlayer?: boolean;
}

/**
 * The active players of each division as the age timeline shows them, so a block's and a card's number match the bars
 * under it and follow a dragged edge at once. A division still in the pool counts every active player whose age and
 * sex fit its range (one who fits two goes to the narrowest, tie: first by name, as the server's reassignment by age,
 * DIV-001 item 6 and DIV-002 item 5, uses the same `suggestSplit`). A started division keeps the players it holds, and
 * they are not counted again elsewhere. A player without an age or sex is counted in the division they are in.
 */
export function countByRange(divisions: readonly AdminDivision[], players: readonly CountedPlayer[]): Map<string, number> {
  const counts = new Map(divisions.map((division) => [division.id, 0]));
  const open = new Set(divisions.filter((division) => division.stage === 'pool').map((division) => division.id));
  const collator = new Intl.Collator('sk');
  const rules = divisions
    .filter((division) => open.has(division.id))
    .sort((a, b) => collator.compare(a.name, b.name))
    .map((division) => ({ id: division.id, name: division.name, minAge: division.minAge, maxAge: division.maxAge, sex: division.sexRule }));
  const profiles: Array<{ id: string; name: string; age: number; sex: 'male' | 'female' }> = [];
  const add = (id: string | null) => {
    if (id !== null && counts.has(id)) counts.set(id, counts.get(id)! + 1);
  };
  for (const player of players) {
    if (player.status !== 'active') continue;
    const sex = player.sex === 'M' || player.sex === 'male' ? 'male' : player.sex === 'F' || player.sex === 'female' ? 'female' : null;
    const held = player.divisionId !== null && counts.has(player.divisionId) && !open.has(player.divisionId);
    if (held || player.age === null || !Number.isFinite(player.age) || sex === null) add(player.divisionId);
    else profiles.push({ id: player.id, name: '', age: divisionAge(Math.floor(player.age), player.clubPlayer === true) as number, sex });
  }
  for (const [id, count] of suggestSplit(profiles, rules).counts) counts.set(id, (counts.get(id) ?? 0) + count);
  return counts;
}

/** The density line and its filled area as SVG paths in a 1000 × 100 view box (the design's sparkline). */
export function densityPaths(histogram: Pick<AgeHistogram, 'smooth' | 'maxSmooth'>): { line: string; area: string } {
  const count = histogram.smooth.length;
  if (count === 0) return { line: '', area: '' };
  const points = histogram.smooth.map((value, index) => {
    const x = ((index + 0.5) / count) * 1000;
    const y = 100 - (value / histogram.maxSmooth) * 78;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const line = `M ${points.join(' L ')}`;
  const startX = ((0.5 / count) * 1000).toFixed(1);
  const endX = (((count - 0.5) / count) * 1000).toFixed(1);
  return { line, area: `${line} L ${endX},100 L ${startX},100 Z` };
}

/** A run of ages on one lane, both ends included. */
export interface AgeSegment {
  lane: Lane;
  start: number;
  end: number;
}

/**
 * Ages of a sex that no division covers (gaps) or that two or more cover (overlaps), on the visible axis. With two
 * lanes each sex is checked on its own row; with one lane (every division is for any sex) the one row is checked.
 */
export function coverage(divisions: readonly Pick<AdminDivision, 'minAge' | 'maxAge' | 'sexRule'>[], maxAge: number): { gaps: AgeSegment[]; overlaps: AgeSegment[] } {
  const perAge = Array.from({ length: maxAge + 1 }, () => ({ M: 0, F: 0 }));
  for (const division of divisions) {
    for (let age = Math.max(0, division.minAge); age <= Math.min(maxAge, division.maxAge); age += 1) {
      if (division.sexRule !== 'female') perAge[age]!.M += 1;
      if (division.sexRule !== 'male') perAge[age]!.F += 1;
    }
  }
  const gaps: AgeSegment[] = [];
  const overlaps: AgeSegment[] = [];
  const rows: Array<{ lane: Lane; sex: 'M' | 'F' }> = usesDualLanes(divisions)
    ? [{ lane: 'M', sex: 'M' }, { lane: 'F', sex: 'F' }]
    : [{ lane: 'all', sex: 'M' }];
  for (const { lane, sex } of rows) {
    gaps.push(...runs(lane, maxAge, (age) => perAge[age]![sex] === 0));
    overlaps.push(...runs(lane, maxAge, (age) => perAge[age]![sex] > 1));
  }
  return { gaps, overlaps };
}

function runs(lane: Lane, maxAge: number, matches: (age: number) => boolean): AgeSegment[] {
  const found: AgeSegment[] = [];
  let start: number | null = null;
  for (let age = 0; age <= maxAge; age += 1) {
    if (matches(age)) start ??= age;
    else if (start !== null) {
      found.push({ lane, start, end: age - 1 });
      start = null;
    }
  }
  if (start !== null) found.push({ lane, start, end: maxAge });
  return found;
}

/** The divisions whose age range holds this age (the tooltip's "covering division"), in the given order. */
export function coveringDivisions<T extends Pick<AdminDivision, 'minAge' | 'maxAge'>>(divisions: readonly T[], age: number): T[] {
  return divisions.filter((division) => age >= division.minAge && age <= division.maxAge);
}

/** Axis ticks: every 5 years up to 60, every 10 above, always ending on the max age. */
export function axisTicks(maxAge: number): number[] {
  const step = maxAge <= 60 ? 5 : 10;
  const ticks: number[] = [];
  for (let age = 0; age <= maxAge; age += step) ticks.push(age);
  if (ticks[ticks.length - 1] !== maxAge) ticks.push(maxAge);
  return ticks;
}

/** A whole-number share of the pool in percent; 0 when the pool is empty. */
export function sharePercent(count: number, total: number): number {
  return total > 0 ? Math.round((count / total) * 100) : 0;
}

/** The age under a pointer at `x` pixels into a track `width` pixels wide. */
export function ageAtPointer(x: number, width: number, maxAge: number): number {
  if (width <= 0) return 0;
  return clamp(Math.floor((clamp(x, 0, width - 1) / width) * (maxAge + 1)), 0, maxAge);
}

/**
 * The division colours: a fixed list of theme variables (`--division-1` … `--division-8` in theme.css), given by the
 * division's place in the screen's list. The owner chose no colour picker and no colour column (#1104).
 */
export const DIVISION_COLOUR_COUNT = 8;
export function divisionColour(index: number): string {
  return `var(--division-${(((index % DIVISION_COLOUR_COUNT) + DIVISION_COLOUR_COUNT) % DIVISION_COLOUR_COUNT) + 1})`;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
