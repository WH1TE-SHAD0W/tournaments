/**
 * Match score state types and constructor (RUL-001, RUL-002, LIV-001).
 */

export type BestOf = 3 | 5 | 7;

export interface FinishedSet {
  readonly player1Points: number;
  readonly player2Points: number;
}

export interface MatchScoreState {
  readonly bestOf: BestOf;
  readonly sets: readonly FinishedSet[];
  readonly player1CurrentPoints: number;
  readonly player2CurrentPoints: number;
  readonly firstServer: 1 | 2;
  readonly setIndex: number; // 0-indexed current set
  readonly lastScorer?: 1 | 2;
  readonly pointHistory?: readonly (1 | 2)[];
  /**
   * Who scored each point of the confirmed sets, in order, so that undo is exact back to 0-0 of the
   * match (RUL-003). Entry i belongs to `sets[i]`; an empty entry means the order is not known. Only
   * what `confirmSet` copied from `pointHistory` is in it, so a caller that never passes it still works.
   */
  readonly setPointHistory?: readonly (readonly (1 | 2)[])[];
}

/**
 * Creates a new match score state.
 */
export function createMatchScoreState(
  bestOf: BestOf = 5,
  firstServer: 1 | 2 = 1
): MatchScoreState {
  if (bestOf !== 3 && bestOf !== 5 && bestOf !== 7) {
    throw new Error(`Invalid bestOf value: ${bestOf}. Must be 3, 5, or 7.`);
  }
  if (firstServer !== 1 && firstServer !== 2) {
    throw new Error(`Invalid firstServer value: ${firstServer}. Must be 1 or 2.`);
  }
  return {
    bestOf,
    sets: [],
    player1CurrentPoints: 0,
    player2CurrentPoints: 0,
    firstServer,
    setIndex: 0,
  };
}
