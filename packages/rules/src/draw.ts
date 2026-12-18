/**
 * Pure group draw and unpinned assignment algorithms (RUL-006, DIV-011).
 */

import { Rng } from './rng.js';

export interface PlayerAssignment {
  readonly playerId: string;
  readonly groupId: string;
  readonly pinned?: boolean;
  /** Set on a player placed as a seed (RUL-006 AC5, DIV-011). */
  readonly seeded?: boolean;
}

export interface DrawGroupsOptions {
  readonly existingAssignments?: readonly PlayerAssignment[];
  /**
   * Players picked as seeds, best first (DIV-011 AC1). They are placed before anyone else, in snake
   * order across the groups (RUL-006 AC5, DIV-011 AC3). A seed must be one of the drawn players and
   * must not be pinned or pre-assigned (DIV-011 AC4).
   */
  readonly seeds?: readonly string[];
}

/** Why a seed list was refused (DIV-011 AC4); the server maps it to 400 `VALIDATION_ERROR`, field `seeds`. */
export type SeedProblem = 'unknown-player' | 'duplicate' | 'pinned' | 'no-room';

export class InvalidSeedsError extends Error {
  constructor(readonly problem: SeedProblem, readonly playerId?: string) {
    super(`Invalid seeds: ${problem}`);
    this.name = 'InvalidSeedsError';
  }
}

/**
 * Checks a seed list against the drawn players and the fixed places (DIV-011 AC4). Returns the
 * first problem found, or null when the list is valid. `no-room` is not checked here; it needs the
 * group sizes (see `drawGroups`).
 */
export function checkSeeds(
  seeds: readonly string[],
  playerIds: readonly string[],
  fixedPlayerIds: readonly string[] = []
): { problem: SeedProblem; playerId: string } | null {
  const players = new Set(playerIds);
  const fixed = new Set(fixedPlayerIds);
  const seen = new Set<string>();
  for (const id of seeds) {
    if (!players.has(id)) return { problem: 'unknown-player', playerId: id };
    if (seen.has(id)) return { problem: 'duplicate', playerId: id };
    if (fixed.has(id)) return { problem: 'pinned', playerId: id };
    seen.add(id);
  }
  return null;
}

/**
 * Places seeds in snake order (RUL-006 AC5, DIV-011 AC3): seed 1 to the first group, seed 2 to the
 * second, … to the last group, then back. A group with no free place left (because of pins) is
 * skipped and the seed goes to the next group along the snake. `free[i]` is the number of places in
 * group i that are not fixed. Returns the group index for each seed, in seed order.
 */
export function snakeSeedGroups(seedCount: number, free: readonly number[]): readonly number[] | null {
  const n = free.length;
  const left = [...free];
  if (n === 0) return seedCount === 0 ? [] : null;
  if (left.reduce((a, b) => a + Math.max(0, b), 0) < seedCount) return null;
  const out: number[] = [];
  for (let step = 0; out.length < seedCount; step++) {
    const round = Math.floor(step / n);
    const offset = step % n;
    const g = round % 2 === 0 ? offset : n - 1 - offset;
    if (left[g] <= 0) continue;
    left[g] -= 1;
    out.push(g);
  }
  return out;
}

/**
 * Draws unpinned players into groups at random using the injected Rng,
 * respecting pinned players and pre-assigned placements (RUL-006 AC1, AC3, AC4).
 * - Same random seed gives the same result (RUL-006 AC1).
 * - Pinned players and pre-assigned slots stay where they were placed (RUL-006 AC3, AC4).
 * - Seeds (`options.seeds`) are placed first in snake order; the draw fills the rest at random
 *   (RUL-006 AC5, DIV-011 AC2, AC3). Throws `InvalidSeedsError` for a seed list that DIV-011 AC4
 *   refuses or that does not fit the free places.
 * - The result lists seeds first, in seed order, so a caller that numbers each group's players in
 *   result order gives seeds Berger positions 1, 2, … (DIV-011 AC7).
 */
export function drawGroups(
  playerIds: readonly string[],
  groupingSizes: readonly number[],
  rng: Rng,
  options: DrawGroupsOptions = {}
): readonly PlayerAssignment[] {
  const groupIds = groupingSizes.map((_, index) => `group-${index + 1}`);
  const totalCapacity = groupingSizes.reduce((a, b) => a + b, 0);

  if (playerIds.length > totalCapacity) {
    throw new Error(`Player count (${playerIds.length}) exceeds total group capacity (${totalCapacity}).`);
  }

  const assignments: PlayerAssignment[] = [];
  const assignedPlayerIds = new Set<string>();

  // 1. Handle existing / pre-assigned / pinned players
  if (options.existingAssignments) {
    for (const assignment of options.existingAssignments) {
      if (playerIds.includes(assignment.playerId)) {
        assignments.push(assignment);
        assignedPlayerIds.add(assignment.playerId);
      }
    }
  }

  // 2. Seeds go first, in snake order over the places that are not fixed (RUL-006 AC5)
  const seeds = options.seeds ?? [];
  const seedAssignments: PlayerAssignment[] = [];
  if (seeds.length > 0) {
    const bad = checkSeeds(seeds, playerIds, [...assignedPlayerIds]);
    if (bad) throw new InvalidSeedsError(bad.problem, bad.playerId);
    const fixedPerGroup = groupIds.map((gId) => assignments.filter((a) => a.groupId === gId).length);
    const free = groupingSizes.map((size, i) => Math.max(0, size - fixedPerGroup[i]));
    const seedGroups = snakeSeedGroups(seeds.length, free);
    // Unreachable while the capacity check above holds; kept so a bad caller gets a typed error.
    if (!seedGroups) throw new InvalidSeedsError('no-room');
    seeds.forEach((playerId, i) => {
      seedAssignments.push({ playerId, groupId: groupIds[seedGroups[i]], pinned: false, seeded: true });
      assignedPlayerIds.add(playerId);
    });
    assignments.unshift(...seedAssignments);
  }

  // 3. Identify unassigned / unpinned players
  const unassignedPlayers = playerIds.filter((id) => !assignedPlayerIds.has(id));

  // Shuffle unassigned players deterministically using the injected rng (Fisher-Yates)
  const shuffledUnassigned = [...unassignedPlayers];
  for (let i = shuffledUnassigned.length - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    [shuffledUnassigned[i], shuffledUnassigned[j]] = [shuffledUnassigned[j], shuffledUnassigned[i]];
  }

  // 4. Compute remaining capacity per group
  const groupCurrentCounts = new Map<string, number>();
  for (const gId of groupIds) {
    groupCurrentCounts.set(gId, 0);
  }

  for (const assignment of assignments) {
    const count = groupCurrentCounts.get(assignment.groupId) || 0;
    groupCurrentCounts.set(assignment.groupId, count + 1);
  }

  // 5. Fill remaining slots in groups
  let playerIndex = 0;
  for (let gIdx = 0; gIdx < groupIds.length; gIdx++) {
    const gId = groupIds[gIdx];
    const targetSize = groupingSizes[gIdx];
    let currentCount = groupCurrentCounts.get(gId) || 0;

    while (currentCount < targetSize && playerIndex < shuffledUnassigned.length) {
      const pId = shuffledUnassigned[playerIndex++];
      assignments.push({
        playerId: pId,
        groupId: gId,
        pinned: false,
      });
      currentCount++;
      groupCurrentCounts.set(gId, currentCount);
    }
  }

  return assignments;
}

/**
 * Group capacities for a draw (RUL-006 AC3, RUL-005 AC1). `fixedCounts[i]` is how many players
 * are fixed (pre-assigned, pinned, or in a pinned group) in group i. A group never gets fewer
 * places than players fixed in it; the free places are spread as evenly as the pins allow, so a
 * pinned group is filled to its normal size like any other.
 * Returns null when the pins cannot be satisfied (more fixed players than players, or a size
 * list that does not fit the total).
 */
export function fitGroupSizes(
  baseSizes: readonly number[],
  total: number,
  fixedCounts: readonly number[]
): readonly number[] | null {
  const caps = baseSizes.map((size, i) => Math.max(size, fixedCounts[i] ?? 0));
  let diff = total - caps.reduce((a, b) => a + b, 0);
  while (diff !== 0) {
    let pick = -1;
    for (let i = 0; i < caps.length; i++) {
      if (diff > 0) {
        if (pick < 0 || caps[i] < caps[pick]) pick = i;
      } else if (caps[i] > (fixedCounts[i] ?? 0) && (pick < 0 || caps[i] >= caps[pick])) {
        pick = i;
      }
    }
    if (pick < 0) return null;
    caps[pick] += diff > 0 ? 1 : -1;
    diff += diff > 0 ? -1 : 1;
  }
  return caps;
}
