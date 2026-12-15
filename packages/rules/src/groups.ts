/**
 * Pure balanced group sizing algorithms (RUL-005).
 */

export interface GroupSizesOptions {
  readonly targetSize?: number;
  readonly groupCount?: number;
}

/**
 * Computes balanced group sizes for a given player count and either a target size or group count (RUL-005).
 * - Group sizes differ by at most one (e.g. 14 players with target 4 give [4, 4, 3, 3]) (RUL-005 AC1).
 * - No group has fewer than 3 players unless the whole division has fewer than 3 (RUL-005 AC2).
 * - Sizes are recalculated from the current player count each time they are asked for (RUL-005 AC4).
 */
export type SmallDivisionOption = 'one_group' | 'straight_to_bracket';

/**
 * Returns small-division options for divisions with fewer than 6 players (RUL-005 AC3).
 * Returns ['one_group', 'straight_to_bracket'] when playerCount < 6 (and >= 3),
 * or empty array if playerCount >= 6 or fewer than 3 players.
 */
export function getSmallDivisionOptions(playerCount: number): readonly SmallDivisionOption[] {
  if (!Number.isInteger(playerCount) || playerCount < 3 || playerCount >= 6) {
    return [];
  }
  return ['one_group', 'straight_to_bracket'];
}

export function groupSizes(playerCount: number, options: GroupSizesOptions = {}): readonly number[] {
  if (!Number.isInteger(playerCount) || playerCount < 0) {
    throw new Error(`Invalid playerCount: ${playerCount}. Must be a non-negative integer.`);
  }

  const { targetSize = 4, groupCount } = options;

  if (playerCount < 3) {
    if (playerCount === 0) return [];
    return [playerCount];
  }

  let numGroups: number;
  if (groupCount !== undefined) {
    if (!Number.isInteger(groupCount) || groupCount <= 0) {
      throw new Error(`Invalid groupCount: ${groupCount}. Must be a positive integer.`);
    }
    numGroups = groupCount;
  } else {
    if (!Number.isInteger(targetSize) || targetSize <= 0) {
      throw new Error(`Invalid targetSize: ${targetSize}. Must be a positive integer.`);
    }
    // Determine number of groups based on target size
    numGroups = Math.max(1, Math.round(playerCount / targetSize));
  }

  if (numGroups <= 0) {
    return [playerCount];
  }

  // Distribute playerCount across numGroups as evenly as possible
  const baseSize = Math.floor(playerCount / numGroups);
  const remainder = playerCount % numGroups;

  const sizes: number[] = [];
  for (let i = 0; i < numGroups; i++) {
    sizes.push(baseSize + (i < remainder ? 1 : 0));
  }

  // Ensure RUL-005 AC2: No group has fewer than 3 players unless the whole division has fewer than 3.
  // If any group has < 3 players and we can reduce the number of groups while keeping sizes balanced (diff <= 1), do so.
  while (numGroups > 1 && sizes[sizes.length - 1] < 3) {
    numGroups--;
    const newBase = Math.floor(playerCount / numGroups);
    const newRem = playerCount % numGroups;
    sizes.length = 0;
    for (let i = 0; i < numGroups; i++) {
      sizes.push(newBase + (i < newRem ? 1 : 0));
    }
  }

  return sizes;
}
