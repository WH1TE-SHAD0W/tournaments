/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { TournamentState, createInitialTournamentState } from '../shared/defaults';
import { Lang } from '../types/tournament';

let state: TournamentState = createInitialTournamentState('sk', 1);

export function getStoreState(): TournamentState {
  return state;
}

export function setStoreState(next: TournamentState): TournamentState {
  state = next;
  return state;
}

export function resetStoreState(lang: Lang = state.lang, seed = 1): TournamentState {
  state = createInitialTournamentState(lang, seed);
  return state;
}

export function getNextPlayerId(): number {
  return state.players.reduce((max, p) => Math.max(max, p.id), 0) + 1;
}
