import { createSeededRng } from './rng.js';

/**
 * Straight to the bracket (DIV-005 item 4, BRK-004 items 4 and 5): with no group stage there are no results, so the
 * seed order is a random draw (RUL-006 item 1), placed by RUL-011 like any seed order (seed 1 meets the lowest seed).
 * Pure: the randomness comes only from the injected seed, so the same seed always gives the same order.
 */

/**
 * The drawn seed order of the players: a Fisher–Yates shuffle with the seeded generator. The input order does not
 * matter (it is sorted first), so a stored seed reproduces the draw from the same set of players.
 */
export function drawBracketOrder(playerIds: readonly string[], seed: number): string[] {
  const order = [...playerIds].sort();
  const rng = createSeededRng(seed);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  return order;
}

/**
 * BRK-004 item 5: the order after the admin swaps the players of two seed positions (1-based). Nobody else moves and
 * nobody is seeded again. A bye belongs to its seed position, so giving a player the bye is a swap with that seed.
 * Null when a position is outside the order or both are the same.
 */
export function swapBracketSeeds(
  order: readonly string[],
  seedA: number,
  seedB: number,
): string[] | null {
  const inRange = (s: number) => Number.isInteger(s) && s >= 1 && s <= order.length;
  if (!inRange(seedA) || !inRange(seedB) || seedA === seedB) return null;
  const next = [...order];
  [next[seedA - 1], next[seedB - 1]] = [next[seedB - 1]!, next[seedA - 1]!];
  return next;
}
