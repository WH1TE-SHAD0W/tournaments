import { sortSlovak } from '@/lib/sort';

/** A division as the admin divisions list answers it (only the fields this screen uses). */
export interface AdminDivision {
  id: string;
  name: string;
  minAge: number;
  maxAge: number;
  sexRule: 'any' | 'male' | 'female';
  stage: 'pool' | 'started' | 'group_stage' | 'playoffs' | 'completed';
}

/** A player as the admin players list answers it, reduced to what this screen needs. */
export interface PlayerMembership {
  id: string;
  divisionId: string | null;
  status: string;
}

/** DIV-002 AC4: a division with fewer players than this is flagged so the admin can merge it. */
export const SMALL_DIVISION_MIN_PLAYERS = 3;

/**
 * DIV-003 AC1: reshaping is allowed only while the division's groups are not locked. The server refuses
 * every change once the stage has left `pool`, so the screen shows the same state instead of a failed request.
 */
export function isDivisionLocked(division: Pick<AdminDivision, 'stage'>): boolean {
  return division.stage !== 'pool';
}

/** Members of each division: withdrawn players are not in a division for this screen. */
export function membersByDivision(players: readonly PlayerMembership[]): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const player of players) {
    if (player.divisionId === null || player.status === 'withdrawn') continue;
    const list = map.get(player.divisionId);
    if (list) list.push(player.id);
    else map.set(player.divisionId, [player.id]);
  }
  return map;
}

export function isTooSmall(memberCount: number): boolean {
  return memberCount < SMALL_DIVISION_MIN_PLAYERS;
}

/** Divisions in Slovak order by name (I18N-005), without touching the input. */
export function sortDivisions(divisions: readonly AdminDivision[]): AdminDivision[] {
  return sortSlovak(divisions, (division) => division.name);
}

/**
 * The players who move into the new division when a division is split evenly: the second half in the
 * given order. With an odd count the source keeps the extra player.
 */
export function splitPlayerIds(memberIds: readonly string[]): string[] {
  return memberIds.slice(Math.ceil(memberIds.length / 2));
}

export type FormProblem = 'nameRequired' | 'ageInvalid' | 'ageRange';

/** Checks a division's name and age range the way the server does (DIV-001 AC1-3, createDivisionSchema). */
export function checkDivisionForm(input: { name: string; minAge: string; maxAge: string }): FormProblem | null {
  if (input.name.trim() === '') return 'nameRequired';
  const min = toAge(input.minAge);
  const max = toAge(input.maxAge);
  if (min === null || max === null) return 'ageInvalid';
  if (min > max) return 'ageRange';
  return null;
}

function toAge(text: string): number | null {
  if (!/^\d{1,3}$/.test(text.trim())) return null;
  const value = Number(text.trim());
  return value >= 0 && value <= 120 ? value : null;
}
