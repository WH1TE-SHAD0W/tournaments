import { checkSeeds, fitGroupSizes, groupSizes, oneGroupAdvancing, skipsBracket, snakeSeedGroups } from '@tournaments/rules';
import { SMALL_DIVISION_LIMIT, type AdminDivision } from './divisions-model';

/**
 * The start preview (#1113; DIV-004 item 2, DIV-006, DIV-011): what starting a division in the pool will make, worked
 * out with the same `packages/rules` functions the server's start uses (`groupSizes`, `fitGroupSizes`,
 * `snakeSeedGroups`, `checkSeeds`). Ported from the design's launch preview drawer (`computeGroupPlan`,
 * `buildSeedPreviewRows`).
 */

export type PlanDivision = Pick<AdminDivision, 'groupSize' | 'groupCount' | 'qualifiersCount' | 'qualifiersMode' | 'oneGroupPlayoff'>;

export interface GroupPlan {
  /** Players in each group, group A first; empty when the division has no player. */
  sizes: readonly number[];
  /** Round-robin matches over all groups: n·(n−1)/2 per group. */
  matches: number;
  /** Whether a bracket follows the groups (DIV-005 items 4 to 6). */
  playoff: boolean;
  /** Players who reach the bracket; 0 without one. */
  qualifiers: number;
  /** The server's uneven-groups warning (DIV-006): sizes differ by more than one, or a group under 3 players. */
  uneven: boolean;
  /**
   * The server would refuse the start (409 CONFLICT, field groupId): a kept player sits in a group the new count removes,
   * or the kept places do not fit the group sizes.
   */
  blocked: boolean;
}

/**
 * The server's start (`generateDivisionGroupsAndDraw`): `groupSizes` with the division's target size and group count (one
 * group under 6 players), then `fitGroupSizes` around the kept places. With `keepGroups` (keep-and-fill: no seeds
 * over a drawn division, or everyone already placed) the existing groups stay and only the unplaced players are spread in.
 */
export function groupPlan(division: PlanDivision, playerCount: number, fixedPerGroup: readonly number[] = [], keepGroups = 0, clubCount = 0): GroupPlan {
  const small = playerCount < SMALL_DIVISION_LIMIT;
  if (playerCount <= 0) return { sizes: [], matches: 0, playoff: false, qualifiers: 0, uneven: false, blocked: false };
  // DIV-005 item 3 (#1321): under the limit the server always makes one group, whatever its group count.
  const groupCount = small ? 1 : (division.groupCount ?? undefined);
  const base = keepGroups > 0 ? Array.from({ length: keepGroups }, () => 0) : groupSizes(playerCount, { targetSize: division.groupSize ?? 4, groupCount });
  // A kept player in a group past the new count makes the server refuse the start.
  const lost = fixedPerGroup.slice(base.length).some((kept) => kept > 0);
  const fitted = fitGroupSizes(base, playerCount, fixedPerGroup.slice(0, base.length));
  const blocked = lost || fitted === null;
  const sizes = fitted ?? base;
  const matches = sizes.reduce((sum, n) => sum + (n * (n - 1)) / 2, 0);
  const count = division.qualifiersCount ?? 2;
  // DIV-005 items 4 to 6 and BRK-002 item 4: one group has a bracket only when the choice says so, and then sends
  // everyone eligible on unless a number from 4 is set. Several groups always have one.
  const eligible = playerCount - clubCount;
  const playoff = !skipsBracket({ groupCount: sizes.length, players: playerCount, eligible, choice: division.oneGroupPlayoff ?? null });
  const qualifiers = !playoff
    ? 0
    : sizes.length === 1
      ? oneGroupAdvancing(count, eligible)
      : division.qualifiersMode === 'total' ? Math.min(count, playerCount) : sizes.reduce((sum, n) => sum + Math.min(count, n), 0);
  const uneven = sizes.length > 0 && (Math.max(...sizes) - Math.min(...sizes) > 1 || (playerCount >= 3 && Math.min(...sizes) < 3));
  return { sizes, matches, playoff, qualifiers, uneven, blocked };
}

/** "A", "B", … (the server names groups "Skupina A", "Skupina B", …). */
export function groupLetter(index: number): string {
  return String.fromCharCode(65 + index);
}

/**
 * DIV-011 item 3: the group each picked seed lands in, in snake order over the places pins leave free. Null for a seed
 * that finds no free place (the server then refuses the start).
 */
export function seedGroups(seedCount: number, sizes: readonly number[], fixedPerGroup: readonly number[] = []): (number | null)[] {
  const free = sizes.map((size, index) => Math.max(0, size - (fixedPerGroup[index] ?? 0)));
  const placed = snakeSeedGroups(seedCount, free);
  if (placed) return [...placed];
  // Not every seed fits: place as many as there is room for, the rest show "no place".
  const room = free.reduce((a, b) => a + b, 0);
  const partial = snakeSeedGroups(Math.min(seedCount, room), free) ?? [];
  return Array.from({ length: seedCount }, (_, index) => partial[index] ?? null);
}

/** A group member as the groups read answers it (only what the preview needs). */
export interface PreviewMember {
  playerId: string;
  pinned: boolean;
  preAssigned: boolean;
}

export interface PreviewGroup {
  pinned: boolean;
  members: readonly PreviewMember[];
}

/**
 * Players who keep their place at the start (DIV-006: pinned, pre-assigned, or in a pinned group), with how many each
 * existing group keeps, in group order. They cannot be picked as seeds (DIV-011 item 4).
 */
export function fixedPlaces(groups: readonly PreviewGroup[], activeIds: ReadonlySet<string>, keepAll = false): { ids: Set<string>; perGroup: number[] } {
  const ids = new Set<string>();
  const perGroup = groups.map((group) => {
    let kept = 0;
    for (const member of group.members) {
      if (!activeIds.has(member.playerId)) continue;
      if (keepAll || group.pinned || member.pinned || member.preAssigned) {
        ids.add(member.playerId);
        kept += 1;
      }
    }
    return kept;
  });
  return { ids, perGroup };
}

/** The seed list after a click: a picked player leaves it, any other joins at the end. */
export function toggleSeed(seeds: readonly string[], playerId: string): string[] {
  return seeds.includes(playerId) ? seeds.filter((id) => id !== playerId) : [...seeds, playerId];
}

/** The seed list with one player moved one place up (−1) or down (+1); unchanged at either end. */
export function moveSeed(seeds: readonly string[], playerId: string, step: -1 | 1): string[] {
  const index = seeds.indexOf(playerId);
  const target = index + step;
  if (index < 0 || target < 0 || target >= seeds.length) return [...seeds];
  const next = [...seeds];
  [next[index], next[target]] = [next[target]!, next[index]!];
  return next;
}

/** True when the start would refuse these seeds (DIV-011 item 4): a stranger, a duplicate or a fixed player. */
export function seedsRefused(seeds: readonly string[], activeIds: readonly string[], fixedIds: readonly string[]): boolean {
  return checkSeeds(seeds, activeIds, fixedIds) !== null;
}

/** The server's `isDivisionDrawn` for a division in the pool: some group member was drawn, not placed by hand. */
export function isDrawn(groups: readonly PreviewGroup[]): boolean {
  return groups.some((group) => group.members.some((member) => !member.preAssigned));
}

/**
 * The server's keep-and-fill (DIV-011 item 8): a start without seeds keeps every place when the division is drawn or
 * every active player already has a place.
 */
export function keepsEveryPlace(seedCount: number, groups: readonly PreviewGroup[], activeIds: ReadonlySet<string>): boolean {
  if (seedCount > 0) return false;
  if (isDrawn(groups)) return true;
  if (activeIds.size === 0) return false;
  const placed = new Set(groups.flatMap((group) => group.members.map((member) => member.playerId)));
  return [...activeIds].every((id) => placed.has(id));
}

/** The owner's decision (coordinator, 18 Dec 2026): seeds picked over drawn groups redraw them, so the dialog warns. */
export function redrawsGroups(seedCount: number, groups: readonly PreviewGroup[]): boolean {
  return seedCount > 0 && isDrawn(groups);
}
