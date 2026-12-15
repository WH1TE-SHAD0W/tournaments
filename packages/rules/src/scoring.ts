/**
 * Pure table tennis scoring rules and match state transitions (RUL-001, RUL-002).
 */

import { MatchScoreState, FinishedSet } from './matchState';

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

    // Check if set should already have ended (e.g. 12-9, 13-10)
    const prevA1 = Math.max(a - 1, 0);
    const prevB1 = b;
    const prevA2 = a;
    const prevB2 = Math.max(b - 1, 0);
    if (isSetFinished(prevA1, prevB1) || isSetFinished(prevA2, prevB2)) {
      return `Set should already have ended: ${a}-${b}`;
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
    player1CurrentPoints: 0,
    player2CurrentPoints: 0,
    setIndex: state.setIndex + 1,
    lastScorer: undefined,
    pointHistory: [],
  };
}

/**
 * Undoes the last point or reopens the previous confirmed set (RUL-003, RUL-002 AC4).
 * - RUL-003 AC1: Undo removes the last point of the current set.
 * - RUL-003 AC2: Undo at 0-0 of a set after the first reopens the previous confirmed set at its final score.
 * - RUL-003 AC3: Undo at 0-0 of the first set does nothing and throws/says so.
 * - RUL-002 AC4: After an undo the computed server is the one for the restored score, with nothing else stored.
 */
export function undo(state: MatchScoreState): MatchScoreState {
  if (isMatchWon(state)) {
    throw new Error('Cannot undo: match is already won.');
  }

  // If at 0-0 in the current set:
  if (state.player1CurrentPoints === 0 && state.player2CurrentPoints === 0) {
    if (state.setIndex === 0) {
      throw new Error('Cannot undo at 0-0 of the first set.');
    }
    // Reopen previous confirmed set (RUL-003 AC2)
    const lastSet = state.sets[state.sets.length - 1];
    const newSets = state.sets.slice(0, state.sets.length - 1);
    return {
      ...state,
      sets: newSets,
      player1CurrentPoints: lastSet.player1Points,
      player2CurrentPoints: lastSet.player2Points,
      setIndex: state.setIndex - 1,
      lastScorer: undefined,
      pointHistory: [],
    };
  }

  // RUL-003 AC1 & RUL-002 AC4: Undo removes the last point of the current set.
  const history = state.pointHistory ?? [];
  let scorer: 1 | 2;
  let newHistory: (1 | 2)[];

  if (history.length > 0) {
    scorer = history[history.length - 1];
    newHistory = history.slice(0, history.length - 1);
  } else {
    scorer = state.lastScorer ?? (state.player1CurrentPoints > 0 && state.player2CurrentPoints === 0 ? 1 : state.player2CurrentPoints > 0 && state.player1CurrentPoints === 0 ? 2 : 1);
    newHistory = [];
  }

  if (scorer === 1 && state.player1CurrentPoints === 0) {
    throw new Error('Cannot undo: player 1 has no points in this set.');
  }
  if (scorer === 2 && state.player2CurrentPoints === 0) {
    throw new Error('Cannot undo: player 2 has no points in this set.');
  }

  return {
    ...state,
    player1CurrentPoints: scorer === 1 ? state.player1CurrentPoints - 1 : state.player1CurrentPoints,
    player2CurrentPoints: scorer === 2 ? state.player2CurrentPoints - 1 : state.player2CurrentPoints,
    lastScorer: newHistory.length > 0 ? newHistory[newHistory.length - 1] : undefined,
    pointHistory: newHistory,
  };
}


