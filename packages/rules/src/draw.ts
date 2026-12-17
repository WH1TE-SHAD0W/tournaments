/**
 * Pure group draw and unpinned assignment algorithms (RUL-006).
 */

import { Rng } from './rng.js';

export interface PlayerAssignment {
  readonly playerId: string;
  readonly groupId: string;
  readonly pinned?: boolean;
}

export interface DrawGroupsOptions {
  readonly existingAssignments?: readonly PlayerAssignment[];
}

/**
 * Draws unpinned players into groups at random using the injected Rng,
 * respecting pinned players and pre-assigned placements (RUL-006 AC1, AC3, AC4).
 * - Same random seed gives the same result (RUL-006 AC1).
 * - Pinned players and pre-assigned slots stay where they were placed (RUL-006 AC3, AC4).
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

  // 2. Identify unassigned / unpinned players
  const unassignedPlayers = playerIds.filter((id) => !assignedPlayerIds.has(id));

  // Shuffle unassigned players deterministically using the injected rng (Fisher-Yates)
  const shuffledUnassigned = [...unassignedPlayers];
  for (let i = shuffledUnassigned.length - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    [shuffledUnassigned[i], shuffledUnassigned[j]] = [shuffledUnassigned[j], shuffledUnassigned[i]];
  }

  // 3. Compute remaining capacity per group
  const groupCurrentCounts = new Map<string, number>();
  for (const gId of groupIds) {
    groupCurrentCounts.set(gId, 0);
  }

  for (const assignment of assignments) {
    const count = groupCurrentCounts.get(assignment.groupId) || 0;
    groupCurrentCounts.set(assignment.groupId, count + 1);
  }

  // 4. Fill remaining slots in groups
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
