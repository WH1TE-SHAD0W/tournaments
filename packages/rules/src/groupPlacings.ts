/**
 * Final placings of a division without a bracket (BRK-006 item 4, DIV-005 item 4): a division whose groups hold fewer
 * than 6 players plays one group and its standings are the final placings.
 *
 * Takes the group's standings rows in their ranked order (RUL-008, the positions the public table shows: players the
 * ranking cannot separate share a position). Only eligible players get a place (BRK-006 item 3: a club player or a
 * withdrawn player is skipped and the next eligible player moves up); places stop at 4, as a bracket's do. A block of
 * eligible players that shares a position shares the place.
 *
 * Pure: no I/O, no clock, no randomness.
 */

import type { FinalPlace } from './finalPlacings.js';

/** The fewest players in a division's groups that still go on to a bracket (DIV-005 items 3 and 4). */
export const SMALL_DIVISION_LIMIT = 6;

export interface GroupStandingRow {
  readonly playerId: string;
  /** The row's position in the group ranking; tied rows share it. */
  readonly position: number;
  /** False for a player who takes no place (a club player, a withdrawn player). */
  readonly eligible: boolean;
}

export interface GroupPlacing {
  readonly place: FinalPlace;
  readonly playerId: string;
}

/**
 * Whether a division skips the bracket (DIV-005 item 4): it plays one group (BRK-006 item 4: "its one group's
 * standings") and that group holds fewer than 6 players. A division of two or more groups keeps its bracket even when
 * withdrawals leave it under 6, since standings of several groups do not make one order of places.
 */
export function skipsBracket(groupCount: number, playersInGroups: number): boolean {
  return groupCount === 1 && playersInGroups < SMALL_DIVISION_LIMIT;
}

export function groupPlacings(rows: readonly GroupStandingRow[]): GroupPlacing[] {
  const eligible = rows.filter((r) => r.eligible);
  const out: GroupPlacing[] = [];
  for (const row of eligible) {
    // The place is one more than the eligible players ranked strictly above this row's position, so a tied block
    // shares the place of its first member and the next player after it skips the shared places.
    const place = 1 + eligible.filter((other) => other.position < row.position).length;
    if (place > 4) continue;
    out.push({ place: place as FinalPlace, playerId: row.playerId });
  }
  return out;
}
