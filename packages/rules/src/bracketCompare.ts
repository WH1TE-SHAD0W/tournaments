/**
 * What each player would play under each bracket mode (RUL-011 AC4), so the admin can compare
 * before confirming. Counts come from the brackets `buildBracket` makes, by following each
 * player's matches, not from a second formula.
 */

import { buildBracket, type Bracket, type BracketMode, type BracketQualifier } from './bracket.js';

/**
 * How many matches a player plays: at least `fewest` (loses the first match) and at most `most`
 * (wins until the final). The third-place match counts for a semi-final loser, so it can raise
 * `fewest` (to 2 when the first match is a semi-final) but never `most`. A bye or a play-in
 * changes both numbers. Nobody plays a match with fewer than 2 qualifiers: both are 0.
 */
export interface MatchCount {
  readonly fewest: number;
  readonly most: number;
}

export interface PlayerComparison {
  readonly seed: number;
  readonly playerId: string;
  readonly counts: Readonly<Record<BracketMode, MatchCount>>;
}

export interface ModeComparison {
  /** Players in seed order. */
  readonly players: readonly PlayerComparison[];
  /** True when the two modes build the same bracket (the number of qualifiers is a power of two). */
  readonly sameInBothModes: boolean;
}

function countsIn(bracket: Bracket): Map<number, MatchCount> {
  const byKey = new Map(bracket.matches.map((m) => [m.key, m]));
  const result = new Map<number, MatchCount>();
  for (const first of bracket.matches) {
    for (const slot of [first.slotA, first.slotB]) {
      if (slot.kind !== 'seed') continue;
      let most = 1;
      for (let m = first; m.nextMatchKey !== null; most++) m = byKey.get(m.nextMatchKey)!;
      result.set(slot.seed, { fewest: first.loserNextMatchKey === null ? 1 : 2, most });
    }
  }
  return result;
}

/**
 * Match counts per player under byes mode and play-in mode. Group-mate separation does not
 * change any count (it only rearranges players who play the same number of rounds), but the
 * qualifiers are passed through to `buildBracket` unchanged.
 */
export function compareModes(qualifiers: readonly BracketQualifier[]): ModeComparison {
  const byes = buildBracket(qualifiers, 'byes');
  const playIn = buildBracket(qualifiers, 'play_in');
  const inByes = countsIn(byes);
  const inPlayIn = countsIn(playIn);
  const none: MatchCount = { fewest: 0, most: 0 };
  const players = [...qualifiers]
    .sort((a, b) => a.seed - b.seed)
    .map((q) => ({
      seed: q.seed,
      playerId: q.playerId,
      counts: { byes: inByes.get(q.seed) ?? none, play_in: inPlayIn.get(q.seed) ?? none },
    }));
  return { players, sameInBothModes: byes.size === playIn.size };
}
