/** The deciding set of a match: its format and the points of the set in play (SCO-015 Default, item 5). */
export interface DecidingSetScore {
  bestOf: 3 | 5 | 7;
  /** The points of the set in play: [player 1 (A), player 2 (B)]. */
  points: readonly [number, number];
}

/** The points at which the players change ends in the deciding set. */
export const DECIDING_SET_SWAP_AT = 5;

/**
 * SCO-015 AC5: the players change ends after every finished set, and in the deciding set once more when either player
 * first reaches 5 points (the owner's answer on #1081). The player on the referee's left follows from who stood there
 * at the start, the set's 0-based index and, in the deciding set, its score; an undo below 5 changes the ends back,
 * since nothing is stored. Display only: the score stays keyed by player 1 (A) and player 2 (B).
 *
 * @param startLeft the player on the referee's left in the first set (1 = A, 2 = B)
 * @param setIndex the 0-based index of the set (0 = first set)
 * @param score the format and the points of the set in play; without it, no swap inside a set
 * @returns the player on the referee's left in that set at that score
 */
export function playerOnLeft(startLeft: 1 | 2, setIndex: number, score?: DecidingSetScore): 1 | 2 {
  if (startLeft !== 1 && startLeft !== 2) {
    throw new Error(`Invalid startLeft value: ${String(startLeft)}. Must be 1 or 2.`);
  }
  if (!Number.isInteger(setIndex) || setIndex < 0) {
    throw new Error(`Invalid setIndex value: ${setIndex}. Must be a non-negative integer.`);
  }
  const other = startLeft === 1 ? 2 : 1;
  let left: 1 | 2 = setIndex % 2 === 0 ? startLeft : other;
  if (score && setIndex === score.bestOf - 1 && Math.max(score.points[0], score.points[1]) >= DECIDING_SET_SWAP_AT) {
    left = left === 1 ? 2 : 1;
  }
  return left;
}
