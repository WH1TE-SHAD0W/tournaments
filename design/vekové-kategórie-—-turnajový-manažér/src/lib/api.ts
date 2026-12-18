/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { hc } from 'hono/client';
import type { AppType } from '../server/app';
import type { TournamentState } from '../shared/defaults';

const BASE_URL =
  typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';

// Typed Hono RPC client targeting the mounted /api routes
export const apiClient = hc<AppType>(BASE_URL);

export async function fetchTournamentState(): Promise<TournamentState | null> {
  try {
    const res = await apiClient.api.state.$get();
    if (!res.ok) return null;
    return (await res.json()) as TournamentState;
  } catch {
    return null;
  }
}

export async function saveTournamentState(state: TournamentState): Promise<boolean> {
  try {
    const res = await apiClient.api.state.$put({
      json: state,
    });
    return res.ok;
  } catch {
    return false;
  }
}
