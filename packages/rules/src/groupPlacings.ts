/**
 * Final placings of a division without a bracket (BRK-006 item 4, DIV-005 items 4 to 6): it plays one group
 * and that group's standings are the final placings. Also whether a division has a bracket at all (`skipsBracket`) and
 * how many of a single group advance to one (`oneGroupAdvancing`, BRK-002 item 4).
 *
 * Takes the group's standings rows in their ranked order (RUL-008, the positions the public table shows: players the
 * ranking cannot separate share a position). Only eligible players get a place (BRK-006 item 3: a club player or a
 * withdrawn player is skipped and the next eligible player moves up); places stop at 4, as a bracket's do. A block of
 * eligible players that shares a position shares the place.
 *
 * Pure: no I/O, no clock, no randomness.
 */

import type { FinalPlace } from './finalPlacings.js';

/**
 * A division with fewer players than this always plays one group (DIV-005 item 3), and while its organiser has not
 * chosen, such a group is not followed by a bracket (item 5).
 */
export const SMALL_DIVISION_LIMIT = 6;

/** The fewest eligible players a bracket from one group needs, and the fewest who may advance to it (DIV-005 item 6, BRK-002 item 4). */
export const ONE_GROUP_BRACKET_MIN = 4;

/** The organiser's choice for a division of one group (DIV-005 item 5); null is automatic. */
export type OneGroupPlayoff = 'on' | 'off';

export interface BracketQuestion {
  /** How many groups the division plays. */
  readonly groupCount: number;
  /** Players in its groups who are not withdrawn. */
  readonly players: number;
  /** Of those, the ones who may advance: not club players (ADM-018). */
  readonly eligible: number;
  readonly choice: OneGroupPlayoff | null;
}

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
 * Whether a division has no bracket and ends with its group standings (DIV-005 items 4 to 6). Only a division of one
 * group can: the standings of several groups do not make one order of places, so two or more always go on to a bracket.
 * One group with fewer than 4 eligible players never has one; otherwise the organiser's choice decides, and without a
 * choice a group of 6 or more has a bracket and a smaller one does not.
 */
export function skipsBracket({ groupCount, players, eligible, choice }: BracketQuestion): boolean {
  if (groupCount !== 1) return false;
  if (eligible < ONE_GROUP_BRACKET_MIN) return true;
  return choice === null ? players < SMALL_DIVISION_LIMIT : choice === 'off';
}

/**
 * How many advance from a single group that has a bracket (BRK-002 item 4): the number set when it is from 4 to the
 * number of eligible players, else everyone (a stored number under 4, the usual 2 included, counts as everyone).
 */
export function oneGroupAdvancing(set: number, eligible: number): number {
  return set >= ONE_GROUP_BRACKET_MIN && set < eligible ? set : eligible;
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
