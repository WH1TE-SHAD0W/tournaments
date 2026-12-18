/**
 * SCO-015 AC5: the players change ends after every finished set, so the player on the referee's left
 * in a set follows from who stood there at the start and the set's 0-based index. Display only: the
 * score stays keyed by player 1 (A) and player 2 (B).
 *
 * @param startLeft the player on the referee's left in the first set (1 = A, 2 = B)
 * @param setIndex the 0-based index of the set (0 = first set)
 * @returns the player on the referee's left in that set
 */
export function playerOnLeft(startLeft: 1 | 2, setIndex: number): 1 | 2 {
  if (startLeft !== 1 && startLeft !== 2) {
    throw new Error(`Invalid startLeft value: ${String(startLeft)}. Must be 1 or 2.`);
  }
  if (!Number.isInteger(setIndex) || setIndex < 0) {
    throw new Error(`Invalid setIndex value: ${setIndex}. Must be a non-negative integer.`);
  }
  if (setIndex % 2 === 0) return startLeft;
  return startLeft === 1 ? 2 : 1;
}
