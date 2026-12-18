/**
 * Final placings of a division's bracket (BRK-006 item 1; the rules part, the server part is #430).
 *
 * Works on the same stored match rows as `advance` (`MatchRow`, bracketAdvance.ts): the final and the
 * third-place match are found by their links, never by position or stage. A row's `winnerId` must be set
 * only for a decided match (completed, walkover or retired); the caller leaves it null for anything else.
 *
 * - The final leads nowhere and no loser link points to it: its winner is 1st, its loser 2nd.
 * - The third-place match is the target of the semi-finals' loser links: its winner is 3rd, its loser 4th.
 * - Without a third-place match (fewer than four qualifiers, so fewer than two real semi-finals) the loser of
 *   the one match that feeds the final is 3rd and nobody is 4th (BRK-006 Default); with only a final (two
 *   qualifiers) there are places 1 and 2 only.
 *
 * Pure: no I/O, no clock, nothing thrown on data; a bracket that is not finished returns a typed reason.
 */

import type { MatchRow } from './bracketAdvance.js';

export type FinalPlace = 1 | 2 | 3 | 4;

export interface Placing {
  readonly place: FinalPlace;
  readonly playerId: string;
}

export type FinalPlacingsRefusal =
  /** No row is a final (an empty bracket, or links that leave no single final). */
  | 'no_final'
  /** The final has no winner yet. */
  | 'final_not_decided'
  /** The third-place match exists and has no winner yet. */
  | 'third_place_not_decided'
  /** A decided match's winner is not one of its two players. */
  | 'winner_not_in_match';

export type FinalPlacingsResult =
  | { readonly ok: true; readonly placings: readonly Placing[] }
  | { readonly ok: false; readonly reason: FinalPlacingsRefusal };

/** The loser of a decided match with both players known, or null. */
function loserOf(m: MatchRow): string | null {
  if (m.winnerId === null || m.playerA === null || m.playerB === null) return null;
  if (m.winnerId === m.playerA) return m.playerB;
  if (m.winnerId === m.playerB) return m.playerA;
  return null;
}

const decidedPair = (m: MatchRow): boolean =>
  m.winnerId !== null && m.playerA !== null && m.playerB !== null && (m.winnerId === m.playerA || m.winnerId === m.playerB);

/**
 * BRK-006 item 1: places 1 to 4 once the final and (where there is one) the third-place match are decided.
 * Returned in place order.
 */
export function finalPlacings(rows: readonly MatchRow[]): FinalPlacingsResult {
  const loserTargets = new Set(rows.flatMap((m) => (m.loserNextMatchId === null ? [] : [m.loserNextMatchId])));
  const finals = rows.filter((m) => m.nextMatchId === null && !loserTargets.has(m.id));
  if (finals.length !== 1) return { ok: false, reason: 'no_final' };
  const final = finals[0]!;
  const thirds = rows.filter((m) => loserTargets.has(m.id));
  if (thirds.length > 1) return { ok: false, reason: 'no_final' };
  const third = thirds[0] ?? null;

  if (final.winnerId === null) return { ok: false, reason: 'final_not_decided' };
  if (!decidedPair(final)) return { ok: false, reason: 'winner_not_in_match' };
  const placings: Placing[] = [
    { place: 1, playerId: final.winnerId },
    { place: 2, playerId: loserOf(final)! },
  ];

  if (third !== null) {
    if (third.winnerId === null) return { ok: false, reason: 'third_place_not_decided' };
    if (!decidedPair(third)) return { ok: false, reason: 'winner_not_in_match' };
    placings.push({ place: 3, playerId: third.winnerId }, { place: 4, playerId: loserOf(third)! });
    return { ok: true, placings };
  }

  // No third-place match: the loser of the single match that feeds the final is 3rd (BRK-006 Default).
  const feeders = rows.filter((m) => m.nextMatchId === final.id);
  if (feeders.length === 1) {
    const semi = feeders[0]!;
    if (!decidedPair(semi)) return { ok: false, reason: 'winner_not_in_match' };
    placings.push({ place: 3, playerId: loserOf(semi)! });
  }
  return { ok: true, placings };
}
