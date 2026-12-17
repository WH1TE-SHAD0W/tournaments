/**
 * Group-mate separation for the first match of a bracket (RUL-011 AC5).
 *
 * Seeds never change; only where a player (or a play-in winner) stands in the draw changes. A
 * slot is named by the seed that stands there in the plain standard seeding, so "slot 9" is the
 * place of seed 9 whoever is in it. A first match is a play-in pair or a pair of main round 1 in
 * which both players are known.
 *
 * Fixed: seeds 1..size/2 and the play-in slots among them, every bye, and the set of players
 * who play in. Free: everything else, as two independent choices that cannot affect each other:
 * 1. main round 1: the weaker side of the pairs (slots size/2+1..) is filled by the real seeds
 *    that skip the play-in and by the play-in winners, in any order. A winner is no group-mate of
 *    anyone yet, so winners are the natural fillers when a real seed would meet a group-mate;
 * 2. play-in mode: which of the lowest qualifiers faces which, among the weaker players of the
 *    play-in pairs (seeds size+1..n).
 * Each choice is solved exactly: it gets the fewest group-mate first matches there can be, since
 * a maximum matching on the group-mate-free pairings is found (augmenting paths, no heuristic
 * that can miss a solution). Not counted: two undecided play-in winners, or a bye seed and the
 * winner of its round 2 opponent, who may turn out to be group-mates.
 *
 * Tie rule (written down so the result is fixed): candidates are taken in order of the seed
 * they start from, and each tries the slots nearest to its own first (smaller slot on equal
 * distance), taking the first slot that is free of a group-mate or that its holder can give up
 * by moving on in the same way. With no group-mate pair nobody moves. The number of players who
 * move is NOT the fewest possible: a player pushed out of a slot moves to the next slot that
 * works, which can displace others (n = 8 with groups D C A B A A E F: only seed 6 has to move,
 * yet seeds 5, 6 and 7 all change slots although one swap of seeds 6 and 7 would do). Only the number of group-mate
 * first matches is guaranteed to be the fewest. The input order never matters (callers sort by
 * seed).
 *
 * Cost: one augmenting search per candidate, O(m * m^2) steps for m candidates, m <= n / 2
 * (at most about 32 * 32 * 32 for 64 qualifiers).
 */

export interface PlacementInput {
  readonly mode: 'byes' | 'play_in';
  /** Number of qualifiers (at least 2). */
  readonly n: number;
  /** Main bracket size (power of two). */
  readonly size: number;
  /** Group of a seed; null means "no group" (never a group-mate). */
  readonly groupOf: (seed: number) => string | null;
}

export interface Placement {
  /**
   * Slot seed -> seed of the real player in that slot. Slots that hold a play-in winner (those in
   * `unitAt`) still have an entry, which is meaningless: read `unitAt` first.
   */
  readonly occupant: ReadonlyMap<number, number>;
  /**
   * Play-in mode: main round 1 slot seed -> number j (1..k) of the play-in whose winner stands
   * there. Slots not in the map hold a real seed. Empty in byes mode.
   */
  readonly unitAt: ReadonlyMap<number, number>;
}

interface Candidate {
  readonly key: number;
  /** The slot it starts from. */
  readonly natural: number;
}

/**
 * Maximum matching on pairings that are not group-mate meetings, candidates in order, nearest
 * slot first; candidates left without a clash-free slot take the nearest free slot.
 * Returns slot -> candidate key.
 */
function assign(
  candidates: readonly Candidate[],
  slots: readonly number[],
  clash: (candidate: Candidate, slot: number) => boolean,
): Map<number, Candidate> {
  const preference = candidates.map((c) =>
    [...slots].sort((x, y) => Math.abs(x - c.natural) - Math.abs(y - c.natural) || x - y),
  );
  const owner = new Map<number, number>(); // slot -> candidate index
  const place = (i: number, seen: Set<number>): boolean => {
    for (const slot of preference[i]!) {
      if (seen.has(slot) || clash(candidates[i]!, slot)) continue;
      seen.add(slot);
      const holder = owner.get(slot);
      if (holder === undefined || place(holder, seen)) {
        owner.set(slot, i);
        return true;
      }
    }
    return false;
  };
  const left: number[] = [];
  candidates.forEach((_, i) => {
    if (!place(i, new Set())) left.push(i);
  });
  for (const i of left) owner.set(preference[i]!.find((slot) => !owner.has(slot))!, i);
  return new Map([...owner].map(([slot, i]) => [slot, candidates[i]!]));
}

export function placeGroupMates(input: PlacementInput): Placement {
  const { mode, n, size, groupOf } = input;
  const half = size / 2;
  const k = mode === 'play_in' ? n - size : 0;
  const occupant = new Map<number, number>();
  const unitAt = new Map<number, number>();
  for (let s = 1; s <= n; s++) occupant.set(s, s);
  const same = (a: number, b: number): boolean => {
    const g = groupOf(a);
    return g !== null && g === groupOf(b);
  };

  // 1. Main round 1, weaker side: real seeds up to `realEnd`, play-in winners after that.
  const realEnd = mode === 'byes' ? n : size - k;
  const slotsEnd = mode === 'byes' ? n : size;
  for (let t = realEnd + 1; t <= slotsEnd; t++) unitAt.set(t, t - realEnd);
  const weakerSlots: number[] = [];
  const candidates: Candidate[] = [];
  for (let t = half + 1; t <= slotsEnd; t++) {
    weakerSlots.push(t);
    candidates.push({ key: t <= realEnd ? t : -(t - realEnd), natural: t });
  }
  if (candidates.length > 1) {
    const placed = assign(candidates, weakerSlots, (c, slot) => {
      const opponent = size + 1 - slot; // seed 1..size/2, a real seed unless it plays in
      return c.key > 0 && opponent <= realEnd && same(c.key, opponent);
    });
    for (const t of weakerSlots) {
      const c = placed.get(t)!;
      if (c.key > 0) {
        occupant.set(t, c.key);
        unitAt.delete(t);
      } else {
        unitAt.set(t, -c.key);
      }
    }
  }

  // 2. Play-in pairs: who of the lowest qualifiers (size+1..n) faces which better player.
  if (k > 1) {
    const slots = Array.from({ length: k }, (_, i) => size + 1 + i);
    const placed = assign(
      slots.map((s) => ({ key: s, natural: s })),
      slots,
      (c, slot) => same(c.key, size - k + (n - slot + 1)),
    );
    for (const slot of slots) occupant.set(slot, placed.get(slot)!.key);
  }
  return { occupant, unitAt };
}
