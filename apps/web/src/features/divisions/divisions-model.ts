import { sortSlovak } from '@/lib/sort';
import { RpcError } from '@/lib/rpc';

/** A division as the admin divisions list answers it (only the fields this screen uses). */
export interface AdminDivision {
  id: string;
  name: string;
  minAge: number;
  maxAge: number;
  sexRule: 'any' | 'male' | 'female';
  stage: 'pool' | 'started' | 'group_stage' | 'playoffs' | 'completed';
  /** DIV-005 item 3: the admin's choice under 6 players; null until chosen. */
  smallDivisionChoice?: SmallDivisionChoice | null;
  /** DIV-005 AC1: the target group size (the server's default is 4). */
  groupSize?: number;
  /** DIV-005 AC1: a fixed group count, or null when the target size decides. */
  groupCount?: number | null;
  /** DIV-010 AC2: the division's own best-of values (see setup-model.ts). */
  bestOfOverrides?: Record<string, unknown>;
  /** The qualifier rule, for the start preview (#1113): how many reach the bracket, per group or in total. */
  qualifiersCount?: number;
  qualifiersMode?: 'per_group' | 'total';
  /** DIV-012 item 1: the phase ("Fáza") the division belongs to; 1 when the server leaves it out. */
  phase?: number;
}

/** The server's default target group size (DIV-005 AC1). */
export const DEFAULT_GROUP_SIZE = 4;

/** The two layouts a division under 6 players may take (DIV-005 item 3). */
export type SmallDivisionChoice = 'one_group' | 'straight_to_bracket';

/** DIV-005 item 3: a division with fewer active players than this offers the small-division choice. */
export const SMALL_DIVISION_LIMIT = 6;

/** True when the admin may choose the small-division layout for this player count (the server refuses it from 6 on). */
export function offersSmallChoice(playerCount: number): boolean {
  return playerCount < SMALL_DIVISION_LIMIT;
}

/** A player as the admin players list answers it, reduced to what this screen needs. */
export interface PlayerMembership {
  id: string;
  divisionId: string | null;
  status: string;
  /** Admin-only fields for the age timeline's histogram (#1111); never shown per player there, only counted. */
  age: number | null;
  sex: string | null;
  /** DIV-012 item 1: the player's phase; 1 when the server leaves it out. */
  phase?: number;
  /** DIV-001 item 7: moved by hand, so the player counts in the division they are in. */
  divisionManual?: boolean;
  /** DIV-001 item 7: placed in a group (by hand or a draw), so the player counts in the division they are in. */
  inGroup?: boolean;
  /** ADM-018: a club player under 18 counts in an adult division, as if aged 18 (DIV-001 item 7). */
  clubPlayer?: boolean;
}

/** DIV-012 item 1: the phase of a division or a player (an older answer without the field is phase 1). */
export function phaseOf(item: { phase?: number }): number {
  return item.phase ?? 1;
}

/** The players of one division as this screen counts them. */
export interface DivisionMembers {
  /** Active players: the number shown and the basis of the too-small warning (DIV-002 AC4). */
  active: number;
  /** Ids of the players a split may move (every player who is not withdrawn), in the server's name order. */
  movable: string[];
  /** Every player in the division, withdrawn ones included: a merge moves all of them (divisions/service.ts). */
  everyone: number;
}

/** DIV-002 AC4: a division with fewer active players than this is flagged so the admin can merge it. */
export const SMALL_DIVISION_MIN_PLAYERS = 3;

/**
 * DIV-003 AC1: split, merge and the rule are allowed only while the division is in stage `pool`. The server refuses
 * them once the stage has left `pool`, `started` included (groups generated, not yet locked). A rename is the one
 * change that stays open in `started` (#794), until the groups lock (`hasLockedGroups`).
 */
export function isDivisionClosed(division: Pick<AdminDivision, 'stage'>): boolean {
  return division.stage !== 'pool';
}

/** True only once the groups are locked, which happens at `group_stage` and later. */
export function hasLockedGroups(division: Pick<AdminDivision, 'stage'>): boolean {
  return division.stage === 'group_stage' || division.stage === 'playoffs' || division.stage === 'completed';
}

/** Members of each division, in the server's order (name order). Withdrawn players count only in `everyone`. */
export function membersByDivision(players: readonly Pick<PlayerMembership, 'id' | 'divisionId' | 'status'>[]): Map<string, DivisionMembers> {
  const map = new Map<string, DivisionMembers>();
  for (const player of players) {
    if (player.divisionId === null) continue;
    const entry = map.get(player.divisionId) ?? { active: 0, movable: [], everyone: 0 };
    entry.everyone += 1;
    if (player.status !== 'withdrawn') entry.movable.push(player.id);
    if (player.status === 'active') entry.active += 1;
    map.set(player.divisionId, entry);
  }
  return map;
}

export function isTooSmall(activeCount: number): boolean {
  return activeCount < SMALL_DIVISION_MIN_PLAYERS;
}

/** Divisions in Slovak order by name (I18N-005), without touching the input. */
export function sortDivisions(divisions: readonly AdminDivision[]): AdminDivision[] {
  return sortSlovak(divisions, (division) => division.name);
}

/**
 * Divisions as the screen lists its cards: by lower age, then for any sex before men before women, then by name
 * (I18N-005), so the cards follow the age timeline.
 */
export function sortDivisionsByAge(divisions: readonly AdminDivision[]): AdminDivision[] {
  const sexOrder: Record<AdminDivision['sexRule'], number> = { any: 0, male: 1, female: 2 };
  const collator = new Intl.Collator('sk');
  return [...divisions].sort((a, b) => a.minAge - b.minAge || sexOrder[a.sexRule] - sexOrder[b.sexRule] || collator.compare(a.name, b.name));
}

/**
 * The players who move into the new division when a division is split evenly: the second half of the movable
 * players in the given order (by name). With an odd count the source keeps the extra player.
 */
export function splitPlayerIds(movableIds: readonly string[]): string[] {
  return movableIds.slice(Math.ceil(movableIds.length / 2));
}

/** How many players a split moves: the second half of `movable`, so the floor of half (the source keeps the extra one). */
export function splitMoveCount(movableCount: number): number {
  return Math.floor(movableCount / 2);
}

/** Names compare without case and outside spaces, as the prototype's duplicate check does. */
export function isDuplicateName(name: string, taken: readonly string[]): boolean {
  const key = name.trim().toLocaleLowerCase('sk');
  return taken.some((other) => other.trim().toLocaleLowerCase('sk') === key);
}

export type FormProblem = 'nameRequired' | 'ageInvalid' | 'ageRange' | 'duplicateName' | 'duplicateNewName';

/**
 * Checks a division's name and age range the way the server does (DIV-001 AC1-3, createDivisionSchema), and the name
 * against the other divisions (`taken`, the names that may not repeat).
 */
export function checkDivisionForm(input: { name: string; minAge: string; maxAge: string; taken: readonly string[] }): FormProblem | null {
  if (input.name.trim() === '') return 'nameRequired';
  if (isDuplicateName(input.name, input.taken)) return 'duplicateName';
  const min = toAge(input.minAge);
  const max = toAge(input.maxAge);
  if (min === null || max === null) return 'ageInvalid';
  if (min > max) return 'ageRange';
  return null;
}

/**
 * The name check of a rename or a split. The duplicate message differs as in the prototype: "názov kategórie" for a
 * rename, "názov novej kategórie" for a split (`duplicate`).
 */
export function checkName(name: string, taken: readonly string[], duplicate: 'duplicateName' | 'duplicateNewName'): FormProblem | null {
  if (name.trim() === '') return 'nameRequired';
  return isDuplicateName(name, taken) ? duplicate : null;
}

function toAge(text: string): number | null {
  if (!/^\d{1,3}$/.test(text.trim())) return null;
  const value = Number(text.trim());
  return value >= 0 && value <= 120 ? value : null;
}

/**
 * The stored upper age of a division with no upper limit ("65+"). The server allows 0 to 120 and stores this value
 * for an open end, so a division at 120 is shown as open, never as a range that ends at 120.
 */
export const OPEN_END_AGE = 120;

export function isOpenEnd(division: Pick<AdminDivision, 'maxAge'>): boolean {
  return division.maxAge >= OPEN_END_AGE;
}

/** The age and sex values a rule edit works on (the server's `updateDivisionSchema`, without the name). */
export interface RuleValues {
  minAge: number;
  maxAge: number;
  sexRule: AdminDivision['sexRule'];
}

/** The fields a rule edit sends: only the ones the admin changed from the values they were looking at. */
export type RuleChange = Partial<RuleValues>;

export type RuleProblem = 'ageInvalid' | 'ageRange';

/**
 * Checks a rule edit the way the server does (updateDivisionSchema, updateDivision): both ages whole numbers from 0 to
 * 120 and the lowest not above the highest. An open end counts as 120.
 */
export function checkRule(input: { minAge: string; maxAge: string; openEnd: boolean }): RuleProblem | null {
  const min = toAge(input.minAge);
  const max = input.openEnd ? OPEN_END_AGE : toAge(input.maxAge);
  if (min === null || max === null) return 'ageInvalid';
  if (min > max) return 'ageRange';
  return null;
}

/** The fields that differ from the values the admin saw when the edit opened. Nothing else is sent. */
export function ruleChange(typed: RuleValues, seen: RuleValues): RuleChange {
  const change: RuleChange = {};
  if (typed.minAge !== seen.minAge) change.minAge = typed.minAge;
  if (typed.maxAge !== seen.maxAge) change.maxAge = typed.maxAge;
  if (typed.sexRule !== seen.sexRule) change.sexRule = typed.sexRule;
  return change;
}

/**
 * DIV-005 item 3: the server refuses a draw or a start of a division whose choice is `straight_to_bracket` (409
 * INVALID_STATE, field smallDivisionChoice) until a bracket can start without groups.
 */
export function isSmallChoiceRefusal(error: unknown): boolean {
  return error instanceof RpcError && error.status === 409 && error.code === 'INVALID_STATE' && error.field === 'smallDivisionChoice';
}

/** The id of a division's card: the age timeline's blocks take the admin there (#1111). */
export function divisionCardId(divisionId: string): string {
  return `division-card-${divisionId}`;
}

/**
 * The card badge's monogram (#1115), ported from the design's `getCategoryMonogram`: two letters of a one-word name
 * ("Deti" → "DE"), the first letter and the first number for "Muži 18–35" ("M18"), else the two initials ("Ženy B" → "ŽB").
 */
export function divisionMonogram(name: string): string {
  const words = name
    .replace(/[&·\-–()+]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const upper = (text: string) => text.toLocaleUpperCase('sk');
  const [first, second] = words;
  if (!first) return upper('K');
  if (!second) return upper(first.slice(0, 2));
  if (/^\d/.test(second)) return upper(`${first[0]}${second.match(/^\d+/)?.[0] ?? ''}`.slice(0, 3));
  return upper(`${first[0]}${second[0]}`);
}

/**
 * DIV-003 item 1 (#1115): a division may be deleted from its card only while it is in the pool and has no players at
 * all. The server refuses a division that has left the pool; it does not move the players of a deleted division, so a
 * division with players is merged instead.
 */
export function canDeleteDivision(division: Pick<AdminDivision, 'stage'>, members: DivisionMembers | undefined): boolean {
  return division.stage === 'pool' && members !== undefined && members.everyone === 0;
}

/** Why the card's delete is off (#1211): the reason shown in its bubble, or null when it may be deleted. */
export type DeleteBlock = 'loading' | 'failed' | 'players';

/**
 * The reason behind `canDeleteDivision` being false for a division in the pool (the only one with a quick row): while
 * the player count is loading or after it failed, the card cannot tell whether the division is empty; otherwise it
 * has players.
 */
export function deleteBlockReason(members: DivisionMembers | undefined, membersFailed: boolean): DeleteBlock | null {
  if (members === undefined) return membersFailed ? 'failed' : 'loading';
  return members.everyone > 0 ? 'players' : null;
}
