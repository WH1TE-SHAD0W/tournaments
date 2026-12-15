/**
 * Pure table tennis scoring rules and match state transitions (RUL-001).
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
