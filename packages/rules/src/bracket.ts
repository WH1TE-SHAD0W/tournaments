/**
 * Single-elimination bracket with a third-place match (RUL-011 AC1), in byes mode (AC2) or
 * play-in mode (AC3).
 *
 * Group-mates are kept apart in a player's first match wherever possible (RUL-011 AC5, see
 * `bracketPlacement.ts`).
 *
 * Pure: no I/O, clock or randomness. The shape is meant to be extended by match counts (a later
 * issue of RUL-011) and mapped onto the `matches` table (round,
 * next_match_id, loser_next_match_id): every match has a stable key, a round, two slot sources
 * and the links to the next match for its winner and its loser.
 */

import { placeGroupMates } from './bracketPlacement.js';
import type { Qualifier } from './qualifiers.js';

/**
 * What `buildBracket` needs of a qualifier. `groupId` is null for a division that goes straight
 * to a bracket (DIV-005 item 3): such a player is nobody's group-mate.
 */
export type BracketQualifier = Pick<Qualifier, 'seed' | 'playerId'> & { readonly groupId: string | null };

/** Where a slot of a bracket match gets its player from. */
export type SlotSource =
  | { readonly kind: 'seed'; readonly seed: number; readonly playerId: string }
  | { readonly kind: 'winner'; readonly matchKey: string }
  /** The loser of a semi-final; only the third-place match has these. */
  | { readonly kind: 'loser'; readonly matchKey: string };

/** How the bracket is made a power of two: top seeds get byes (default) or the lowest play in. */
export type BracketMode = 'byes' | 'play_in';

export type SlotName = 'A' | 'B';

export interface BracketMatch {
  /** Stable key, `R<round>M<position>` (main bracket) or `P<position>` (play-in); `T1` for the
   * third-place match; unique. */
  readonly key: string;
  /** `play_in` is the preliminary round (play-in mode only); `main` is the bracket proper
   * (the final is its last match); `third_place` is the match between the semi-final losers. */
  readonly stage: 'play_in' | 'main' | 'third_place';
  /** Main bracket: 1 is its first round, the last round is the final. Play-in matches: 0.
   * The third-place match has the round of the final. */
  readonly round: number;
  /**
   * 1-based position within the round, top of the draw first. The third-place match is position 2
   * of the final's round (the final is position 1); use `stage` or the list order, not the
   * position, to tell them apart.
   */
  readonly position: number;
  readonly slotA: SlotSource;
  readonly slotB: SlotSource;
  /** Key of the match the winner goes to; null for the final and the third-place match. */
  readonly nextMatchKey: string | null;
  /** Slot of the next match the winner takes; null for the final and the third-place match. */
  readonly nextSlot: SlotName | null;
  /** Semi-finals only: key of the third-place match the loser goes to; otherwise null. */
  readonly loserNextMatchKey: string | null;
  /** Semi-finals only: slot of the third-place match the loser takes; otherwise null. */
  readonly loserNextSlot: SlotName | null;
}

/** Key of the third-place match, present when the bracket has two real semi-finals (4+ qualifiers). */
export const THIRD_PLACE_KEY = 'T1';

export interface Bracket {
  readonly mode: BracketMode;
  /**
   * Size of the main bracket: byes mode, the next power of two at or above the number of
   * qualifiers; play-in mode, the largest power of two not above it (0 for no qualifiers).
   */
  readonly size: number;
  /** Rounds of the main bracket (the play-in round is not counted). */
  readonly rounds: number;
  /**
   * Matches in order: play-in (round 0), then main rounds 1..rounds, each by position; within the
   * last round the third-place match comes immediately before the final, so the final is always
   * the last match. Matches that would only hold a bye are not listed.
   */
  readonly matches: readonly BracketMatch[];
  /** Byes mode: seeds that skip round 1 (empty in play-in mode); they are the slot sources of round 2 matches, best first. */
  readonly byes: readonly number[];
  /**
   * Number of first matches (a play-in, or a main round 1 match without a play-in winner) between
   * two players of the same group. 0 whenever separation was possible. Not counted, although
   * the players can meet in their first match or later: a seed against a play-in winner from its
   * group, two play-in winners from one group, a bye seed against a round 1 winner from its
   * group, and two bye seeds from one group meeting in round 2.
   */
  readonly groupClashes: number;
}

/** Next power of two at or above n (1 for n <= 1). */
export function nextPowerOfTwo(n: number): number {
  let p = 1;
  while (p < n) p *= 2;
  return p;
}

/**
 * Standard seeding order for a bracket of `size` (a power of two): the seeds in draw order, so
 * that neighbours (0-1, 2-3, ...) meet in round 1. Seeds 1 and 2 can only meet in the final,
 * seeds 1-4 only from the semi-finals. For 8: 1 8 4 5 2 7 3 6.
 */
export function seedingOrder(size: number): number[] {
  if (!Number.isInteger(size) || size < 1 || (size & (size - 1)) !== 0) {
    throw new RangeError('size must be a power of two');
  }
  let order = [1];
  while (order.length < size) {
    const total = order.length * 2;
    order = order.flatMap((s) => [s, total + 1 - s]);
  }
  return order;
}

/** Largest power of two at or below n (n >= 1). */
export function prevPowerOfTwo(n: number): number {
  let p = 1;
  while (p * 2 <= n) p *= 2;
  return p;
}

const playInKey = (position: number): string => `P${position}`;
const keyOf = (round: number, position: number): string => `R${round}M${position}`;

/**
 * Builds the bracket for seeded qualifiers (RUL-011 AC1-AC3). Byes mode: the bracket is the next
 * power of two and the top seeds get the byes. Play-in mode: the lowest qualifiers play a
 * preliminary round into a main bracket of the largest power of two not above n. With two real
 * semi-finals the semi-final losers play a third-place match. `qualifiers` need not be sorted;
 * seeds must be 1..n and player ids unique (a `RangeError` otherwise).
 *
 * Group-mates are kept apart in a player's first match wherever possible (AC5): seeds stay as
 * given and only the weaker side of each first-match pair is rearranged. The number of
 * group-mate first matches is the fewest there can be; the number of players who move is not
 * (see the tie rule in `bracketPlacement.ts`), but the result is deterministic and does not
 * depend on the input order.
 */
export function buildBracket(
  qualifiers: readonly BracketQualifier[],
  mode: BracketMode = 'byes',
): Bracket {
  const bySeed = [...qualifiers].sort((a, b) => a.seed - b.seed);
  const n = bySeed.length;
  bySeed.forEach((q, i) => {
    if (q.seed !== i + 1) throw new RangeError('seeds must be 1..n, each once');
  });
  if (new Set(bySeed.map((q) => q.playerId)).size !== n) {
    throw new RangeError('player ids must be unique');
  }
  if (n < 2) return { mode, size: n, rounds: 0, matches: [], byes: [], groupClashes: 0 };

  const size = mode === 'byes' ? nextPowerOfTwo(n) : prevPowerOfTwo(n);
  const rounds = Math.log2(size);
  const order = seedingOrder(size);
  const { occupant, unitAt } = placeGroupMates({
    mode,
    n,
    size,
    groupOf: (seed) => bySeed[seed - 1]!.groupId,
  });
  const seedSourceOf = (seed: number): SlotSource => ({
    kind: 'seed',
    seed,
    playerId: bySeed[seed - 1]!.playerId,
  });
  // Source for the real player placed in the draw slot named `slotSeed` (the seed that stands
  // there in the plain seeding); only valid for slots that do not hold a play-in winner.
  const playerAt = (slotSeed: number): SlotSource => seedSourceOf(occupant.get(slotSeed)!);

  // Play-in: the lowest 2k seeds (k = n - size) pair best against worst, seed size-k+j against
  // seed n-j+1 (the weaker side may be rearranged for AC5); the winner takes a weaker slot of
  // main round 1, by default the slot of the better seed.
  type Draft = Omit<BracketMatch, 'loserNextMatchKey' | 'loserNextSlot'>;
  const matches: Draft[] = [];
  const k = mode === 'play_in' ? n - size : 0;
  const slotOfUnit = new Map([...unitAt].map(([slot, j]) => [j, slot]));
  for (let j = 1; j <= k; j++) {
    const at = order.indexOf(slotOfUnit.get(j)!);
    matches.push({
      key: playInKey(j),
      stage: 'play_in',
      round: 0,
      position: j,
      slotA: seedSourceOf(size - k + j), // the better side of a play-in never moves
      slotB: playerAt(n - j + 1),
      nextMatchKey: keyOf(1, Math.floor(at / 2) + 1),
      nextSlot: at % 2 === 0 ? 'A' : 'B',
    });
  }
  const seedSource = (slotSeed: number): SlotSource =>
    unitAt.has(slotSeed)
      ? { kind: 'winner', matchKey: playInKey(unitAt.get(slotSeed)!) }
      : playerAt(slotSeed);

  // What feeds each draw position into round 2 (or round 1 itself when the bracket has one round).
  const byes: number[] = [];
  let feeders: SlotSource[] = [];
  for (let i = 0; i < size / 2; i++) {
    const a = order[2 * i]!;
    const b = order[2 * i + 1]!;
    if (b > n) {
      byes.push(a);
      feeders.push(seedSource(a));
    } else {
      feeders.push({ kind: 'winner', matchKey: keyOf(1, i + 1) });
      matches.push({
        key: keyOf(1, i + 1),
        stage: 'main',
        round: 1,
        position: i + 1,
        slotA: seedSource(a),
        slotB: seedSource(b),
        nextMatchKey: rounds > 1 ? keyOf(2, Math.floor(i / 2) + 1) : null,
        nextSlot: rounds > 1 ? (i % 2 === 0 ? 'A' : 'B') : null,
      });
    }
  }
  for (let round = 2; round <= rounds; round++) {
    const next: SlotSource[] = [];
    for (let p = 0; p < feeders.length / 2; p++) {
      const key = keyOf(round, p + 1);
      matches.push({
        key,
        stage: 'main',
        round,
        position: p + 1,
        slotA: feeders[2 * p]!,
        slotB: feeders[2 * p + 1]!,
        nextMatchKey: round < rounds ? keyOf(round + 1, Math.floor(p / 2) + 1) : null,
        nextSlot: round < rounds ? (p % 2 === 0 ? 'A' : 'B') : null,
      });
      next.push({ kind: 'winner', matchKey: key });
    }
    feeders = next;
  }

  // Third-place match: only with two real semi-finals (main stage, both feeding the final).
  const semis = rounds >= 2 ? matches.filter((m) => m.stage === 'main' && m.round === rounds - 1) : [];
  const hasThird = semis.length === 2;
  const withLinks: BracketMatch[] = matches.map((m) => {
    const i = hasThird ? semis.indexOf(m) : -1;
    return {
      ...m,
      loserNextMatchKey: i >= 0 ? THIRD_PLACE_KEY : null,
      loserNextSlot: i >= 0 ? (i === 0 ? 'A' : 'B') : null,
    };
  });
  if (hasThird) {
    const third: BracketMatch = {
      key: THIRD_PLACE_KEY,
      stage: 'third_place',
      round: rounds,
      position: 2,
      slotA: { kind: 'loser', matchKey: semis[0]!.key },
      slotB: { kind: 'loser', matchKey: semis[1]!.key },
      nextMatchKey: null,
      nextSlot: null,
      loserNextMatchKey: null,
      loserNextSlot: null,
    };
    withLinks.splice(withLinks.length - 1, 0, third); // the final stays last
  }
  const groupClashes = withLinks.filter((m) => {
    if (m.stage === 'third_place' || (m.stage === 'main' && m.round > 1)) return false;
    if (m.slotA.kind !== 'seed' || m.slotB.kind !== 'seed') return false;
    const g = bySeed[m.slotA.seed - 1]!.groupId;
    return g !== null && g === bySeed[m.slotB.seed - 1]!.groupId;
  }).length;
  return { mode, size, rounds, matches: withLinks, byes: byes.sort((x, y) => x - y), groupClashes };
}
