/**
 * Single-elimination bracket in byes mode (RUL-011 AC1 single elimination, AC2 byes).
 *
 * Pure: no I/O, clock or randomness. The shape is meant to be extended by the play-in mode,
 * the third-place match, group-mate separation and match counts (later issues of RUL-011) and
 * mapped onto the `matches` table (round, next_match_id): every match has a stable key, a round,
 * two slot sources and the link to the next match.
 */

import type { Qualifier } from './qualifiers.js';

/** Where a slot of a bracket match gets its player from. */
export type SlotSource =
  | { readonly kind: 'seed'; readonly seed: number; readonly playerId: string }
  | { readonly kind: 'winner'; readonly matchKey: string };

/** How the bracket is made a power of two: top seeds get byes (default) or the lowest play in. */
export type BracketMode = 'byes' | 'play_in';

export type SlotName = 'A' | 'B';

export interface BracketMatch {
  /** Stable key, `R<round>M<position>` (main bracket) or `P<position>` (play-in); unique. */
  readonly key: string;
  /** `play_in` is the preliminary round (play-in mode only); `main` is the bracket proper. */
  readonly stage: 'play_in' | 'main';
  /** Main bracket: 1 is its first round, the last round is the final. Play-in matches: 0. */
  readonly round: number;
  /** 1-based position within the round, top of the draw first. */
  readonly position: number;
  readonly slotA: SlotSource;
  readonly slotB: SlotSource;
  /** Key of the match the winner goes to; null for the final. */
  readonly nextMatchKey: string | null;
  /** Slot of the next match the winner takes; null for the final. */
  readonly nextSlot: SlotName | null;
}

export interface Bracket {
  readonly mode: BracketMode;
  /**
   * Size of the main bracket: byes mode, the next power of two at or above the number of
   * qualifiers; play-in mode, the largest power of two not above it (0 for no qualifiers).
   */
  readonly size: number;
  /** Rounds of the main bracket (the play-in round is not counted). */
  readonly rounds: number;
  /** Matches by stage (play-in first), round, then position. Matches that would only hold a bye are not listed. */
  readonly matches: readonly BracketMatch[];
  /** Seeds that skip round 1 (they are the slot sources of round 2 matches), best first. */
  readonly byes: readonly number[];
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
 * Builds the bracket for seeded qualifiers (RUL-011 AC1, AC2): the bracket is the next power of
 * two and the top seeds get the byes. `qualifiers` need not be sorted; seeds must be 1..n.
 */
export function buildBracket(
  qualifiers: readonly Pick<Qualifier, 'seed' | 'playerId'>[],
  mode: BracketMode = 'byes',
): Bracket {
  const bySeed = [...qualifiers].sort((a, b) => a.seed - b.seed);
  const n = bySeed.length;
  bySeed.forEach((q, i) => {
    if (q.seed !== i + 1) throw new RangeError('seeds must be 1..n, each once');
  });
  if (n < 2) return { mode, size: n, rounds: 0, matches: [], byes: [] };

  const size = mode === 'byes' ? nextPowerOfTwo(n) : prevPowerOfTwo(n);
  const rounds = Math.log2(size);
  const order = seedingOrder(size);
  const plainSource = (seed: number): SlotSource => ({
    kind: 'seed',
    seed,
    playerId: bySeed[seed - 1]!.playerId,
  });

  // Play-in: the lowest 2k seeds (k = n - size) pair best against worst, seed size-k+j against
  // seed n-j+1; the winner takes the main-bracket slot of the better seed.
  const matches: BracketMatch[] = [];
  const k = mode === 'play_in' ? n - size : 0;
  for (let j = 1; j <= k; j++) {
    const slotSeed = size - k + j;
    const at = order.indexOf(slotSeed);
    matches.push({
      key: playInKey(j),
      stage: 'play_in',
      round: 0,
      position: j,
      slotA: plainSource(slotSeed),
      slotB: plainSource(n - j + 1),
      nextMatchKey: keyOf(1, Math.floor(at / 2) + 1),
      nextSlot: at % 2 === 0 ? 'A' : 'B',
    });
  }
  const seedSource = (seed: number): SlotSource =>
    mode === 'play_in' && seed > size - k
      ? { kind: 'winner', matchKey: playInKey(seed - (size - k)) }
      : plainSource(seed);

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
  return { mode, size, rounds, matches, byes: byes.sort((x, y) => x - y) };
}
