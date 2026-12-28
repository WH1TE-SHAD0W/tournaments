import { suggestSplit, type PlayerPool } from '@tournaments/rules';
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

/** A player as the range count reads it: the timeline's fields plus the id, the stored division, the phase and the manual mark. */
export interface CountedPlayer extends TimelinePlayer {
  id: string;
  divisionId: string | null;
  /** DIV-012 item 1: the player's phase (1 when left out). */
  phase?: number;
  /** Moved by hand by the admin: counts where stored (DIV-001 item 7). */
  divisionManual?: boolean;
  /** Placed in a group of their division: counts where stored, as the server's `startSet` (DIV-001 item 7). */
  inGroup?: boolean;
  /** ADM-018: a club player under 18 counts only in an adult division, never in 0–18 (DIV-001 item 7). */
  clubPlayer?: boolean;
  /** DIV-015: the player's pool; the normal one when left out. */
  pool?: PlayerPool;
  /** ADM-021: marked present. A player who is not counts in no division in stage `pool` (DIV-001 item 7). */
  arrived: boolean;
}

type CountedDivision = Pick<AdminDivision, 'id' | 'name' | 'minAge' | 'maxAge' | 'sexRule' | 'stage'> & { phase?: number; pool?: PlayerPool };

/**
 * DIV-001 item 7, DIV-004 item 3 (#1317): where each active player counts on the divisions screen, the same rule as the
 * server's `startSet` (apps/server/src/modules/divisions/service.ts), so a card's number is the set its start takes.
 * - A player stored in a started division (any stage after `pool`) counts there.
 * - Otherwise the player's phase is the phase of the pool division they are in, or their own phase when in no division.
 *   A player the admin moved by hand, or without an age or a sex, counts where stored (nowhere when in no division).
 * - A player who did not state their sex ("Neuvádzať") has a sex, which fits only a division for any sex, as at the start.
 * - Everyone else goes to the pool division of their phase whose age and sex fit (narrowest range, tie: first by Slovak
 *   name; `suggestSplit` from the rules package); a player who fits none counts where stored.
 * - A player goes only to a division of their own pool (DIV-015 item 3, `suggestSplit`).
 * - A player who is not present (ADM-021 item 8, #1478) counts nowhere, also when stored, moved or placed by hand; only a
 *   started division keeps them.
 * The answer maps each active player's id to the division they count in, or null when they count in none (Nepriradení, or
 * Neprítomní when they are not present).
 */
export function placeByRange(divisions: readonly CountedDivision[], players: readonly CountedPlayer[]): Map<string, string | null> {
  const byId = new Map(divisions.map((division) => [division.id, division]));
  const collator = new Intl.Collator('sk');
  const rulesOf = new Map<number, Array<{ id: string; name: string; minAge: number; maxAge: number; sex: AdminDivision['sexRule']; pool?: PlayerPool }>>();
  for (const division of [...divisions].sort((a, b) => collator.compare(a.name, b.name))) {
    if (division.stage !== 'pool') continue;
    const phase = division.phase ?? 1;
    const list = rulesOf.get(phase) ?? [];
    list.push({ id: division.id, name: division.name, minAge: division.minAge, maxAge: division.maxAge, sex: division.sexRule, pool: division.pool });
    rulesOf.set(phase, list);
  }
  const placed = new Map<string, string | null>();
  const profilesOf = new Map<number, Array<{ id: string; name: string; age: number; sex: 'male' | 'female' | 'other'; clubPlayer: boolean; pool?: PlayerPool }>>();
  for (const player of players) {
    if (player.status !== 'active') continue;
    const stored = player.divisionId !== null ? byId.get(player.divisionId) : undefined;
    const storedId = stored ? stored.id : null;
    placed.set(player.id, storedId);
    if (stored && stored.stage !== 'pool') continue;
    if (!player.arrived) {
      placed.set(player.id, null);
      continue;
    }
    const sex = player.sex === 'M' || player.sex === 'male' ? 'male' : player.sex === 'F' || player.sex === 'female' ? 'female' : player.sex === null ? null : 'other';
    if (player.divisionManual || (stored && player.inGroup) || player.age === null || !Number.isFinite(player.age) || sex === null) continue;
    const phase = stored ? stored.phase ?? 1 : player.phase ?? 1;
    const list = profilesOf.get(phase) ?? [];
    list.push({ id: player.id, name: '', age: Math.floor(player.age), sex, clubPlayer: player.clubPlayer === true, pool: player.pool });
    profilesOf.set(phase, list);
  }
  for (const [phase, profiles] of profilesOf) {
    const { assignments } = suggestSplit(profiles, rulesOf.get(phase) ?? []);
    for (const [playerId, divisionId] of assignments) placed.set(playerId, divisionId);
  }
  return placed;
}

/**
 * The active players of each division as the age timeline shows them (DIV-001 item 7), so a block's and a card's number
 * match the bars under it and follow a dragged edge at once: the count of `placeByRange` per division.
 */
export function countByRange(divisions: readonly CountedDivision[], players: readonly CountedPlayer[], without: ReadonlySet<string> = new Set()): Map<string, number> {
  const counts = new Map(divisions.map((division) => [division.id, 0]));
  for (const [playerId, divisionId] of placeByRange(divisions, players)) {
    if (divisionId !== null && counts.has(divisionId) && !without.has(playerId)) counts.set(divisionId, counts.get(divisionId)! + 1);
  }
  return counts;
}

/**
 * Of the players `countByRange` counts, those who may advance to a bracket: not club players (ADM-018, DIV-005 item 6).
 */
export function eligibleByRange(divisions: readonly CountedDivision[], players: readonly CountedPlayer[]): Map<string, number> {
  return countByRange(divisions, players, new Set(players.filter((player) => player.clubPlayer === true).map((player) => player.id)));
}

/** The five counts of the stats block (DIV-012 item 2); assigned + playing + unassigned + absent = registered. */
export interface PhaseStats {
  registered: number;
  assigned: number;
  playing: number;
  /** Present and counted in no division. */
  unassigned: number;
  /** Not present (ADM-021) and in no started division. */
  absent: number;
}

/** DIV-012 item 2: the stats block's counts of the tournament's active players, by where `placeByRange` counts them. */
export function phaseStats(divisions: readonly CountedDivision[], players: readonly CountedPlayer[]): PhaseStats {
  const stageOf = new Map(divisions.map((division) => [division.id, division.stage]));
  const stats: PhaseStats = { registered: 0, assigned: 0, playing: 0, unassigned: 0, absent: 0 };
  const placed = placeByRange(divisions, players);
  for (const player of players) {
    const divisionId = placed.get(player.id);
    if (divisionId === undefined) continue; // not active
    stats.registered += 1;
    if (divisionId === null) stats[player.arrived ? 'unassigned' : 'absent'] += 1;
    else if (stageOf.get(divisionId) === 'pool') stats.assigned += 1;
    else stats.playing += 1;
  }
  return stats;
}

/**
 * The players a division's share percentage is of (DIV-001 item 7: the share uses the same count): the active players who
 * are present or play in a started division.
 */
export function sharePool(divisions: readonly CountedDivision[], players: readonly CountedPlayer[]): number {
  const stats = phaseStats(divisions, players);
  return stats.registered - stats.absent;
}

/**
 * DIV-012 item 3: what "Vytvoriť ďalšiu fázu" moves, as the server's `createNextPhase` does: every active player in no
 * division or in a division in stage `pool`, and every division in stage `pool`. Nothing to move: the button is off.
 */
export function nextPhaseMoves(divisions: readonly CountedDivision[], players: readonly CountedPlayer[]): { players: number; divisions: number } {
  const pool = new Set(divisions.filter((division) => division.stage === 'pool').map((division) => division.id));
  const moving = players.filter((player) => player.status === 'active' && (player.divisionId === null || pool.has(player.divisionId))).length;
  return { players: moving, divisions: pool.size };
}

/**
 * DIV-012 item 4: the phases the screen stacks, phase 1 first: every phase of a division or a player (any status), and at least
 * phase 1.
 */
export function phasesOf(divisions: readonly { phase?: number }[], players: readonly CountedPlayer[]): number[] {
  const phases = new Set<number>([1]);
  for (const division of divisions) phases.add(division.phase ?? 1);
  // Every player's phase, any status, as the server's `latestPhase` reads it, so "Fáza N+1" names the phase it creates.
  for (const player of players) phases.add(player.phase ?? 1);
  return [...phases].sort((a, b) => a - b);
}

/**
 * DIV-012 item 4: the players a phase's timeline reads: those stored in one of the phase's divisions, and those in no
 * division (or in a division the list does not know) whose own phase it is.
 */
export function playersOfPhase<T extends CountedPlayer>(phase: number, divisions: readonly { id: string; phase?: number }[], players: readonly T[]): T[] {
  const phaseOfDivision = new Map(divisions.map((division) => [division.id, division.phase ?? 1]));
  return players.filter((player) => {
    const stored = player.divisionId !== null ? phaseOfDivision.get(player.divisionId) : undefined;
    return (stored ?? player.phase ?? 1) === phase;
  });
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
