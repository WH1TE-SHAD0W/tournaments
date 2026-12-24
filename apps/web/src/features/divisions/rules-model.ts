import { bergerRounds, groupSizes, ONE_GROUP_BRACKET_MIN, skipsBracket, type OneGroupPlayoff } from '@tournaments/rules';
import { applyDivisionFormat, changedFormatKeys, divisionOwnFormat, type FormatChoice, type FormatKey } from '../setup/setup-model';
import { DEFAULT_GROUP_SIZE, SMALL_DIVISION_LIMIT, type AdminDivision, type RuleChange } from './divisions-model';

/**
 * The rules pop-up of a division (#1116): its age and sex rule (DIV-001 AC2), how its groups are sized (DIV-005 AC1) and
 * its own best-of per stage and round (DIV-010 AC2). Pure functions; the group plan comes from packages/rules (RUL-005).
 */

/** DIV-005 AC1: the groups follow a target size, or a fixed group count. */
export type SizingMode = 'size' | 'count';

/** The limits of the sizing inputs: the server's minimums (updateDivisionSchema) and the prototype's maximums. */
export const GROUP_SIZE_MIN = 2;
export const GROUP_SIZE_MAX = 16;
export const GROUP_COUNT_MIN = 1;
export const GROUP_COUNT_MAX = 24;

/** The stored sizing of a division: a group count wins over the target size, as in the server's draw. */
export function storedMode(division: Pick<AdminDivision, 'groupCount'>): SizingMode {
  return division.groupCount === null || division.groupCount === undefined ? 'size' : 'count';
}

export type SizingProblem = 'groupSize' | 'groupCount';

function wholeIn(text: string, min: number, max: number): number | null {
  if (!/^\d{1,3}$/.test(text.trim())) return null;
  const value = Number(text.trim());
  return value >= min && value <= max ? value : null;
}

/** Checks the sizing field of the chosen mode; the other field is not sent and is not checked. */
export function checkSizing(mode: SizingMode, sizeText: string, countText: string): SizingProblem | null {
  if (mode === 'size') return wholeIn(sizeText, GROUP_SIZE_MIN, GROUP_SIZE_MAX) === null ? 'groupSize' : null;
  return wholeIn(countText, GROUP_COUNT_MIN, GROUP_COUNT_MAX) === null ? 'groupCount' : null;
}

/** The sizing fields to send: only what differs from the stored division. Call it after `checkSizing` passed. */
export function sizingChange(
  division: Pick<AdminDivision, 'groupSize' | 'groupCount'>,
  mode: SizingMode,
  sizeText: string,
  countText: string,
): { groupSize?: number; groupCount?: number | null } {
  const change: { groupSize?: number; groupCount?: number | null } = {};
  const storedCount = division.groupCount ?? null;
  if (mode === 'size') {
    const size = Number(sizeText.trim());
    if (size !== (division.groupSize ?? DEFAULT_GROUP_SIZE)) change.groupSize = size;
    if (storedCount !== null) change.groupCount = null;
  } else {
    const count = Number(countText.trim());
    if (count !== storedCount) change.groupCount = count;
  }
  return change;
}

/** What the preview shows: the group sizes and the number of group matches (RUL-004, RUL-005). */
export interface GroupPlan {
  sizes: readonly number[];
  matches: number;
}

/**
 * The group plan for the current active players, as the server's draw makes it (`groupSizes` with the target size or the
 * group count; a division under 6 players always gets one group, DIV-005 item 3). Null while an input is invalid.
 */
export function groupPlan(
  playerCount: number,
  mode: SizingMode,
  sizeText: string,
  countText: string,
): GroupPlan | null {
  if (checkSizing(mode, sizeText, countText) !== null) return null;
  const oneGroup = playerCount < SMALL_DIVISION_LIMIT;
  const sizes = groupSizes(playerCount, oneGroup ? { groupCount: 1 } : mode === 'size' ? { targetSize: Number(sizeText.trim()) } : { groupCount: Number(countText.trim()) });
  const matches = sizes.reduce((sum, size) => sum + groupMatchCount(size), 0);
  return { sizes, matches };
}

/** What the one-group playoff switch shows (DIV-005 items 5 and 6). */
export interface PlayoffSwitch {
  on: boolean;
  /** Fewer than 4 players may advance: there is no bracket, whatever is chosen. */
  unavailable: boolean;
  /** Nobody chose yet: the value follows the number of players. */
  automatic: boolean;
}

/** The switch for a division of one group with `players` not withdrawn, `eligible` of them able to advance. */
export function playoffSwitch(players: number, eligible: number, choice: OneGroupPlayoff | null): PlayoffSwitch {
  const unavailable = eligible < ONE_GROUP_BRACKET_MIN;
  const on = !skipsBracket({ groupCount: 1, players, eligible, choice });
  return { on, unavailable, automatic: choice === null };
}

/** The round-robin matches of one group: the Berger pairs without the byes. */
function groupMatchCount(size: number): number {
  if (size < 2) return 0;
  return bergerRounds(size).reduce((sum, round) => sum + round.filter(([a, b]) => a <= size && b <= size).length, 0);
}

/** The best-of values the admin changed, compared with the division's own values. */
export function formatChange(division: Pick<AdminDivision, 'bestOfOverrides'>, typed: Partial<Record<FormatKey, FormatChoice>>) {
  const own = divisionOwnFormat(division.bestOfOverrides);
  const keys = changedFormatKeys(own, typed);
  return Object.fromEntries(keys.map((key) => [key, typed[key]])) as Partial<Record<FormatKey, FormatChoice>>;
}

/** Everything one save of the pop-up may change. `format` holds only the changed keys; the overrides are built at the save. */
export interface RulesChange extends RuleChange {
  groupSize?: number;
  groupCount?: number | null;
  oneGroupPlayoff?: OneGroupPlayoff;
  format?: Partial<Record<FormatKey, FormatChoice>>;
}

export function isEmptyChange(change: RulesChange): boolean {
  return Object.entries(change).every(([key, value]) => value === undefined || (key === 'format' && Object.keys(value as object).length === 0));
}

/**
 * The PATCH body of a save. The overrides are sent as one whole (the server replaces `bestOfOverrides`), built from the
 * division as just read, so a key this save does not change keeps what is stored.
 */
export function rulesPatch(change: RulesChange, currentOverrides: unknown): Record<string, unknown> {
  const { format, ...rest } = change;
  const body: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(rest)) if (value !== undefined) body[key] = value;
  if (format && Object.keys(format).length > 0) body.bestOfOverrides = JSON.stringify(applyDivisionFormat(currentOverrides, format));
  return body;
}
