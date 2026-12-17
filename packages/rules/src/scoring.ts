/**
 * Pure table tennis scoring rules and match state transitions (RUL-001, RUL-002).
 */

import { MatchScoreState, FinishedSet } from './matchState.js';

/**
 * Validates a list of finished sets for a given BestOf match format (RUL-001 AC3).
 * Returns null if valid, or a string reason if invalid:
 * - Negative or non-integer points in any set.
 * - A set that should already have ended (e.g. 12-9, 13-10).
 * - An unfinished set.
 * - Sets added after the match was already won.
 * - More sets than the best-of format allows.
 */
export function validateScore(sets: readonly FinishedSet[], bestOf: 3 | 5 | 7): string | null {
  if (bestOf !== 3 && bestOf !== 5 && bestOf !== 7) {
    return `Invalid bestOf format: ${bestOf}`;
  }

  const needed = setsNeededToWin(bestOf);
  const maxSets = bestOf;

  if (sets.length > maxSets) {
    return `Too many sets: match allows at most ${maxSets} sets for best of ${bestOf}`;
  }

  let p1Wins = 0;
  let p2Wins = 0;

  for (let i = 0; i < sets.length; i++) {
    const set = sets[i];
    const a = set.player1Points;
    const b = set.player2Points;

    // Check if match was already won in a previous set
    if (p1Wins >= needed || p2Wins >= needed) {
      return `Set added after the match was already won`;
    }

    // Check negative points or non-integers
    if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < 0) {
      return `Negative or non-integer points are not allowed`;
    }

    // Check if set is finished validly
    if (!isSetFinished(a, b)) {
      return `Unfinished set: ${a}-${b}`;
    }

    // Check if set should already have ended (e.g. 12-9, 13-10).
    // A set should already have ended if max(a, b) > 11 and abs(a - b) >= 2 (or in deuce),
    // meaning the score had already reached a winning condition earlier (e.g. 11-5 finished at 11-5,
    // so 12-5 or 12-9 shouldn't have continued). Specifically, if a finished score was already attained
    // with fewer total points while maintaining the winner's lead.
    // E.g., for 11-5, once 11 is reached with lead >= 2, the set ends. 11-5 is valid, but 12-5 or 12-9 had a prior state (11-5 or 11-9) that was already finished.
    // Wait, 11-5 has max === 11 and abs(11-5) === 6 >= 2, which IS finished. But 11-5 is the winning score itself, not a continuation!
    // Wait, why did 11-5 trigger `isSetFinished(prevA1, prevB1)`?
    // Because for 11-5, `prevA1` is 10-5, which is not finished. But wait, what about 12-5?
    // For 12-5, `prevA1` is 11-5, and `isSetFinished(11, 5)` is TRUE! That's why 12-5 (and 12-9) considered 11-5 finished and incorrectly flagged it!
    // A score (a, b) should have ended if a strictly preceding score *in the same set* was already finished.
    // Since table tennis sets up to 11 end immediately at 11 (if lead >= 2), any score where max(a, b) > 11 and abs(a - b) >= 2 should have ended earlier IF the set already reached 11 with lead >= 2 or reached deuce and won.
    // More precisely, if max > 11 and abs(a - b) >= 2, did it pass through 11 with lead >= 2?
    // Wait! If max > 11, the score before was either (max-1, min) or (max, min-1). If that previous score had max === 11 and abs >= 2 (i.e. exactly 11-x where 11-x is finished), then the set should have ended at 11-x!
    // What about deuce (10-10, 11-10, 12-10)?
    // At 10-10, neither is finished. 11-10 is not finished. 12-10 is finished.
    // For 13-10, the previous score is 12-10, which IS finished! So 13-10 should have ended at 12-10.
    // For 12-10, the previous score is 11-10 (not finished) or 12-9 (which is already invalid). So 12-10 did NOT pass through a finished score.
    // So a set should have ended if `isSetFinished(prevA1, prevB1)` or `isSetFinished(prevA2, prevB2)` is true, UNLESS `a` or `b` was exactly 11? Wait, 11-5 has max === 11. Its previous score is 10-5 (not finished). But why did 11-5 trigger it?
    // Let's check: for 11-5, `prevA1` = 10-5. Is `isSetFinished(10, 5)` true? No! Max is 10, which is < 11.
    // Wait, why did the test fail on `11-5`? Let's re-read the error message:
    // `AssertionError: expected 'Set should already have ended: 11-5' to be null` for `{ player1Points: 11, player2Points: 5 }, { player1Points: 12, player2Points: 10 }`.
    // Look at the second set in the test: `{ player1Points: 12, player2Points: 10 }`!
    // For 12-10, `prevA1` is 11-10. Is `isSetFinished(11, 10)` true?
    // `isSetFinished(11, 10)`: max is 11, abs is 1 -> `11 >= 11 && 1 >= 2` -> FALSE! Wait, `isSetFinished(11, 10)` returns false.
    // Wait, what about `prevB2`? For 12-10, `a` = 12, `b` = 10. `prevB2` = 12-9.
    // Is `isSetFinished(12, 9)` true?
    // `isSetFinished(12, 9)`: max = 12, abs = 3. `12 >= 11 && 3 >= 2` -> TRUE!
    // That's why! 12-10 came from 12-9, and 12-9 IS considered finished by `isSetFinished` (`12 >= 11 && 3 >= 2`).
    // But 12-9 itself should have ended at 11-9!
    // In deuce (score >= 10-10), sets continue point by point (10-10 -> 11-10 -> 11-11 -> 12-11 -> etc.).
    // A set in deuce only finishes when someone leads by 2 *at or after* 10-10.
    // Specifically, if a set reaches deuce (both >= 10), it finishes at the first point where lead reaches 2 (e.g. 12-10, 11-13, 14-12). Any score beyond that in the same deuce sequence (like 13-10 or 12-9) is invalid because it should have ended earlier.
    // Notice that 12-9 is NOT a deuce score (9 < 10). A non-deuce score finishes as soon as max reaches 11 with lead >= 2 (so 11-0 through 11-9 finish at 11). Therefore, 12-9 is invalid because 11-9 already finished the set!
    // What about 12-10? 12-10 is a deuce score (both >= 10). It finishes at 12-10 (lead 2). The score before it was 11-10 (not finished) or 12-9 (which shouldn't happen).
    // So how do we correctly check if a set should already have ended?
    // 1. If max < 11, not finished.
    // 2. If max === 11, it's valid (ends at 11).
    // 3. If max > 11:
    //    - If min < 10 (not deuce reached), it should have ended at 11-min (since 11-min finished earlier)! E.g. 12-9 should have ended at 11-9. 12-5 should have ended at 11-5.
    //    - If min >= 10 (deuce reached), it finishes at the exact score where lead reaches 2 for the first time (i.e. max - min === 2). Any score with max - min > 2 (like 13-10, 14-11) should have ended earlier (at 12-10, 13-11)!
    // That is extremely precise and clean! Let's encode this rule:
    // - If max < 11: unfinished (handled by isSetFinished).
    // - If max === 11: valid (if abs >= 2).
    // - If max > 11:
    //   - If min < 10: invalid if max > 11 because it should have ended at 11 (max should not exceed 11 when min < 10, except wait — can a non-deuce set go to 12-10? No, 12-10 has min = 10 >= 10). If min < 10, max must be <= 11 (so 11-0 to 11-9). If max > 11 and min < 10 (e.g. 12-9), it should have ended at 11-min!
    //   - If min >= 10: it must have max - min === 2. If max - min > 2 (e.g. 13-10, 14-11), it should have ended earlier!
    const max = Math.max(a, b);
    const min = Math.min(a, b);
    if (max > 11) {
      if (min < 10) {
        return `Set should already have ended (non-deuce set exceeded 11 points): ${a}-${b}`;
      } else {
        if (max - min > 2) {
          return `Set should already have ended (deuce set exceeded 2-point lead): ${a}-${b}`;
        }
      }
    }

    if (a > b) {
      p1Wins++;
    } else {
      p2Wins++;
    }
  }

  return null;
}

/**
 * Computes a walkover result for a match (RUL-014 items 1, 3).
 * - Default (mode = 'flagged'): counts the sets needed to win (2-0 for best of 3, 3-0 for best of 5, 4-0 for best of 7) and no points (0-0 per set).
 * - Mode '11-0': 11-0 for every set needed to win.
 */
export function walkoverResult(
  winner: 1 | 2,
  bestOf: 3 | 5 | 7,
  mode: 'flagged' | '11-0' = 'flagged'
): readonly FinishedSet[] {
  if (winner !== 1 && winner !== 2) {
    throw new Error(`Invalid walkover winner: ${winner}. Must be 1 or 2.`);
  }
  if (bestOf !== 3 && bestOf !== 5 && bestOf !== 7) {
    throw new Error(`Invalid bestOf value: ${bestOf}. Must be 3, 5, or 7.`);
  }

  const needed = setsNeededToWin(bestOf);
  const sets: FinishedSet[] = [];

  for (let i = 0; i < needed; i++) {
    if (mode === '11-0') {
      sets.push({
        player1Points: winner === 1 ? 11 : 0,
        player2Points: winner === 2 ? 11 : 0,
      });
    } else {
      sets.push({
        player1Points: 0,
        player2Points: 0,
      });
    }
  }

  return sets;
}

/**
 * Decides whether a single table tennis set is finished (RUL-001 AC1).
 * A set is finished when a player has at least 11 points and leads by at least 2.
 * Non-integer or negative point counts are not valid finished sets and return false.
 */
export function isSetFinished(a: number, b: number): boolean {
  if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < 0) {
    return false;
  }

  return Math.max(a, b) >= 11 && Math.abs(a - b) >= 2;
}

/**
 * Returns how many sets are required to win a match for a given BestOf format (RUL-001 AC2).
 */
export function setsNeededToWin(bestOf: 3 | 5 | 7): number {
  return Math.floor(bestOf / 2) + 1;
}

/**
 * Determines which player has won the match (1 or 2), or returns null if undecided (RUL-001 AC2).
 * A match is won by the first player to win 2 (best of 3), 3 (best of 5), or 4 (best of 7) sets.
 */
export function matchWinner(state: MatchScoreState): 1 | 2 | null {
  const needed = setsNeededToWin(state.bestOf);
  let p1Wins = 0;
  let p2Wins = 0;

  for (const set of state.sets) {
    if (set.player1Points > set.player2Points) {
      p1Wins++;
    } else if (set.player2Points > set.player1Points) {
      p2Wins++;
    }
  }

  if (p1Wins >= needed) {
    return 1;
  }
  if (p2Wins >= needed) {
    return 2;
  }
  return null;
}

/**
 * Checks if the match has already been won by either player.
 */
export function isMatchWon(state: MatchScoreState): boolean {
  return matchWinner(state) !== null;
}

/**
 * Computes the current server (1 or 2) from the first server, set index, and score (RUL-002).
 * - Only the first server of the match is stored; the current server is a function of it, the set index, and the score (RUL-002 AC1).
 * - The server changes every 2 points; from 10-10 it changes every point (RUL-002 AC2).
 * - The first server alternates each set: set 2 is served first by the player who received first in set 1 (RUL-002 AC3).
 */
export function currentServer(state: MatchScoreState): 1 | 2 {
  // 1. Determine the first server for the current set.
  // Set index 0 (first set) uses state.firstServer.
  // Each subsequent set alternates the first server from the previous set's first server.
  let setFirstServer = state.firstServer;
  for (let s = 0; s < state.setIndex; s++) {
    setFirstServer = setFirstServer === 1 ? 2 : 1;
  }

  const p1 = state.player1CurrentPoints;
  const p2 = state.player2CurrentPoints;
  const totalPoints = p1 + p2;

  // From 10-10 onwards (deuce), server changes every point.
  // In deuce (e.g. 10-10, 11-10, 11-11, 12-11...), total points beyond 20 change every 1 point.
  const serverChanges =
    p1 >= 10 && p2 >= 10
      ? 10 + (totalPoints - 20)
      : Math.floor(totalPoints / 2);

  // Alternates every server change
  let current = setFirstServer;
  for (let i = 0; i < serverChanges; i++) {
    current = current === 1 ? 2 : 1;
  }

  return current;
}

/**
 * Adds a point to the specified player in the current set (RUL-001 AC4).
 * Refuses if the match is already won or if the current set is already finished
 * (until the next set is opened via confirmSet).
 */
export function addPoint(state: MatchScoreState, player: 1 | 2): MatchScoreState {
  if (player !== 1 && player !== 2) {
    throw new Error(`Invalid player: ${player}. Must be 1 or 2.`);
  }

  if (isMatchWon(state)) {
    throw new Error('Cannot add point: match is already won.');
  }

  if (isSetFinished(state.player1CurrentPoints, state.player2CurrentPoints)) {
    throw new Error('Cannot add point: current set is finished. Confirm set to open the next one.');
  }

  return {
    ...state,
    player1CurrentPoints: player === 1 ? state.player1CurrentPoints + 1 : state.player1CurrentPoints,
    player2CurrentPoints: player === 2 ? state.player2CurrentPoints + 1 : state.player2CurrentPoints,
    lastScorer: player,
    pointHistory: [...(state.pointHistory ?? []), player],
  };
}



/** The confirmed sets' point orders, one entry per confirmed set (empty where the order is not known). */
function paddedSetHistory(state: MatchScoreState): readonly (readonly (1 | 2)[])[] {
  const have = state.setPointHistory ?? [];
  return state.sets.map((_, i) => have[i] ?? []);
}

/**
 * The order of points when it is complete and agrees with the score (every point is there, each player
 * has as many as the score says); otherwise null. A set that is finished must end with its winner's point.
 */
function knownOrder(order: readonly (1 | 2)[] | undefined, set: FinishedSet): readonly (1 | 2)[] | null {
  if (!order || order.length !== set.player1Points + set.player2Points) return null;
  const ones = order.filter((x) => x === 1).length;
  if (ones !== set.player1Points || order.length - ones !== set.player2Points) return null;
  if (isSetFinished(set.player1Points, set.player2Points) && order.length > 0) {
    if (order[order.length - 1] !== (set.player1Points > set.player2Points ? 1 : 2)) return null;
  }
  return order;
}

/**
 * Confirms the current finished set, stores it in the match sets list,
 * and opens the next set (RUL-001 AC4).
 * Refuses if the current set is not finished or if the match is already won.
 */
export function confirmSet(state: MatchScoreState): MatchScoreState {
  if (isMatchWon(state)) {
    throw new Error('Cannot confirm set: match is already won.');
  }

  if (!isSetFinished(state.player1CurrentPoints, state.player2CurrentPoints)) {
    throw new Error('Cannot confirm set: current set is not finished.');
  }

  const finishedSet: FinishedSet = {
    player1Points: state.player1CurrentPoints,
    player2Points: state.player2CurrentPoints,
  };

  return {
    ...state,
    sets: [...state.sets, finishedSet],
    setPointHistory: [...paddedSetHistory(state), knownOrder(state.pointHistory, finishedSet) ?? []],
    player1CurrentPoints: 0,
    player2CurrentPoints: 0,
    setIndex: state.setIndex + 1,
    lastScorer: undefined,
    pointHistory: [],
  };
}



/**
 * The player who must have scored the last point of the open set, whatever a stored order says: the winner of a
 * finished set; the leader at a lead of one from 10-10 on (11-10, 12-11, ... can only come from a tie); the only
 * player with points when the other has none. Null when the score does not force it (never a guess).
 */
function forcedScorer(state: MatchScoreState): 1 | 2 | null {
  const a = state.player1CurrentPoints;
  const b = state.player2CurrentPoints;
  if (isSetFinished(a, b)) return a > b ? 1 : 2;
  if (Math.min(a, b) >= 10 && Math.abs(a - b) === 1) return a > b ? 1 : 2;
  if (a > 0 && b === 0) return 1;
  if (b > 0 && a === 0) return 2;
  return null;
}

/** Why `undo` refused (RUL-003). */
export type UndoRefusalReason = 'match_won' | 'at_start' | 'order_unknown';

export type UndoResult =
  | { readonly ok: true; readonly state: MatchScoreState }
  | { readonly ok: false; readonly reason: UndoRefusalReason };

/** What `undo` throws: the message is for logs, `reason` is the code to branch on. */
export class UndoRefusedError extends Error {
  constructor(readonly reason: UndoRefusalReason, message: string) {
    super(message);
    this.name = 'UndoRefusedError';
  }
}

const UNDO_MESSAGES: Record<UndoRefusalReason, string> = {
  match_won: 'Cannot undo: match is already won.',
  at_start: 'Cannot undo at 0-0 of the first set.',
  order_unknown: 'Cannot undo: the order of the points is not known.',
};

/**
 * A stored order of the open set is trusted as far as it goes: it may be partial (points lost before it was kept),
 * but neither player may have more entries than the score gives that player, and where the score forces the last
 * point the last entry must be that point. Anything else is missing (undo never trusts it).
 */
function storedOrderAgrees(state: MatchScoreState, history: readonly (1 | 2)[]): boolean {
  const a = state.player1CurrentPoints;
  const b = state.player2CurrentPoints;
  const ones = history.filter((x) => x === 1).length;
  if (ones > a || history.length - ones > b) return false;
  const forced = forcedScorer(state);
  return forced === null || history[history.length - 1] === forced;
}

/**
 * The state with the last confirmed set open again at its final score (RUL-003 AC2, SCO-008 item 1): the set leaves
 * `sets`, its point order comes back when it was kept, and the given set index is the open one.
 */
function reopenLastSet(state: MatchScoreState, setIndex: number): MatchScoreState {
  const lastSet = state.sets[state.sets.length - 1];
  const newSets = state.sets.slice(0, state.sets.length - 1);
  // The order of points of that set comes back when it was kept; without it the history stays empty and the
  // score forces the last point (a finished set ends with its winner's point).
  const order = knownOrder(state.setPointHistory?.[newSets.length], lastSet) ?? [];
  return {
    ...state,
    sets: newSets,
    setPointHistory: paddedSetHistory(state).slice(0, newSets.length),
    player1CurrentPoints: lastSet.player1Points,
    player2CurrentPoints: lastSet.player2Points,
    setIndex,
    lastScorer: order.length > 0 ? order[order.length - 1] : undefined,
    pointHistory: order,
  };
}

/**
 * Like `undo` but returns the refusal as a reason code instead of throwing (RUL-003).
 * - At 0-0 of a set after the first, the previous confirmed set opens again at its final score (RUL-003 AC2), also
 *   when the set won the match: confirming it does not end the match (SCO-008 item 1).
 * - Otherwise the last point of the open set is removed (RUL-003 AC1), from the stored order when it agrees with the
 *   score, else from what the score forces; a refusal says whether there was nothing to undo or the order is unknown.
 * - The server's shape of a won match (the deciding set already in `sets`, its score still on the table) is not this
 *   case: the caller uses `tryReopenDecidingSet` for it, as `applyUndo` does.
 */
export function tryUndo(state: MatchScoreState): UndoResult {
  const refuse = (reason: UndoRefusalReason): UndoResult => ({ ok: false, reason });

  if (state.player1CurrentPoints === 0 && state.player2CurrentPoints === 0) {
    if (state.setIndex === 0 || state.sets.length === 0) return refuse('at_start');
    return { ok: true, state: reopenLastSet(state, state.setIndex - 1) };
  }
  if (isMatchWon(state)) return refuse('match_won');

  // RUL-003 AC1 & RUL-002 AC4: Undo removes the last point of the current set.
  // The stored order is used when it agrees with the score; otherwise (empty, or disagreeing) only the score can decide.
  // `lastScorer` is never read: a state without an order is refused unless the score forces the scorer.
  const history = state.pointHistory ?? [];
  let scorer: 1 | 2 | null;
  let newHistory: (1 | 2)[];
  if (history.length > 0 && storedOrderAgrees(state, history)) {
    scorer = history[history.length - 1];
    newHistory = history.slice(0, history.length - 1);
  } else {
    scorer = forcedScorer(state);
    newHistory = [];
  }

  if (scorer === null) return refuse('order_unknown');
  if (scorer === 1 && state.player1CurrentPoints === 0) return refuse('order_unknown');
  if (scorer === 2 && state.player2CurrentPoints === 0) return refuse('order_unknown');

  return {
    ok: true,
    state: {
      ...state,
      player1CurrentPoints: scorer === 1 ? state.player1CurrentPoints - 1 : state.player1CurrentPoints,
      player2CurrentPoints: scorer === 2 ? state.player2CurrentPoints - 1 : state.player2CurrentPoints,
      lastScorer: newHistory.length > 0 ? newHistory[newHistory.length - 1] : undefined,
      pointHistory: newHistory,
    },
  };
}

/**
 * Undo of a match whose deciding set was confirmed while the match is not finished yet (SCO-008 item 1). The state
 * is the one the live row holds then: the deciding set is also the last of `sets`, and the live score is its final
 * score. The set leaves `sets` and is open again at that score; no point is taken off. Nothing to reopen (the match
 * is not won by its last set, or the live score is not that set's score) is refused as `at_start`.
 */
export function tryReopenDecidingSet(state: MatchScoreState): UndoResult {
  if (matchWinner(state) === null || state.sets.length === 0) return { ok: false, reason: 'at_start' };
  const last = state.sets[state.sets.length - 1];
  if (last.player1Points !== state.player1CurrentPoints || last.player2Points !== state.player2CurrentPoints) {
    return { ok: false, reason: 'at_start' };
  }
  return { ok: true, state: reopenLastSet(state, state.sets.length - 1) };
}

/**
 * Undoes the last point or reopens the previous confirmed set (RUL-003, RUL-002 AC4).
 * - RUL-003 AC1: Undo removes the last point of the current set.
 * - RUL-003 AC2: Undo at 0-0 of a set after the first reopens the previous confirmed set at its final score.
 * - RUL-003 AC3: Undo at 0-0 of the first set does nothing and throws/says so.
 * - RUL-002 AC4: After an undo the computed server is the one for the restored score, with nothing else stored.
 */
export function undo(state: MatchScoreState): MatchScoreState {
  const result = tryUndo(state);
  if (!result.ok) throw new UndoRefusedError(result.reason, UNDO_MESSAGES[result.reason]);
  return result.state;
}

/**
 * Computes a retirement result for a match (RUL-014 AC2).
 * Keeps all completed sets plus the current set in-progress (if any points were played),
 * and awards the match winner to the opponent of the retiring player.
 */
export function retirementResult(
  state: MatchScoreState,
  retiringPlayer: 1 | 2
): { sets: readonly FinishedSet[]; winner: 1 | 2 } {
  if (retiringPlayer !== 1 && retiringPlayer !== 2) {
    throw new Error(`Invalid retiring player: ${retiringPlayer}. Must be 1 or 2.`);
  }

  const winner: 1 | 2 = retiringPlayer === 1 ? 2 : 1;
  const sets: FinishedSet[] = [...state.sets];

  if (state.player1CurrentPoints > 0 || state.player2CurrentPoints > 0) {
    sets.push({
      player1Points: state.player1CurrentPoints,
      player2Points: state.player2CurrentPoints,
    });
  }

  return {
    sets,
    winner,
  };
}




