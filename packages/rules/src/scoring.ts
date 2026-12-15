/**
 * Pure table tennis scoring rules and match state transitions (RUL-001, RUL-002).
 */

import { MatchScoreState, FinishedSet } from './matchState';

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
  let serverChanges = 0;
  if (p1 >= 10 && p2 >= 10) {
    // Up to 20 total points (10-10), server changed every 2 points (totalPoints / 2).
    // From 20 total points onwards, server changes every 1 point.
    serverChanges = 10 + (totalPoints - 20);
  } else {
    serverChanges = Math.floor(totalPoints / 2);
  }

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
  };
}
