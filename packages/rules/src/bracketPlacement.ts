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
 * Each choice is solved exactly, as an assignment problem (Hungarian algorithm), not by a
 * heuristic that can miss a solution. The result is the best one by these criteria, in order:
 * 1. the fewest group-mate first matches there can be;
 * 2. the fewest players moved from their own slot;
 * 3. the smallest total distance moved (the sum of |slot - own slot|);
 * 4. among equal ones, the stronger seeds are the ones that move (the weakest seeds keep their
 *    place first), so a lone clash is fixed by the clashing player and a neighbour above;
 * 5. at last, the strongest seed takes the earliest slot, then the next strongest, and so on.
 * With no group-mate pair nobody moves. The input order never matters (callers sort by seed).
 * Not counted: two undecided play-in winners, or a bye seed and the winner of its round 2
 * opponent, who may turn out to be group-mates.
 *
 * Example: 14 qualifiers where only seeds 5 and 12 share a group: seeds 11 and 12 swap slots
 * (two players move, one place each); no other pair changes.
 *
 * Cost: O(m^3) steps for m candidates, m <= n / 2, on BigInt costs (at most 32 candidates for
 * 64 qualifiers, a few milliseconds).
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

/** Minimum-cost perfect assignment (rows to columns) with BigInt costs; returns column per row. */
function hungarian(cost: readonly (readonly bigint[])[]): number[] {
  const m = cost.length;
  const INF = cost.flat().reduce((x, y) => x + y, BigInt(1)) * BigInt(4); // above any sum of costs
  const u: bigint[] = new Array(m + 1).fill(BigInt(0));
  const v: bigint[] = new Array(m + 1).fill(BigInt(0));
  const p: number[] = new Array(m + 1).fill(0);
  const way: number[] = new Array(m + 1).fill(0);
  for (let i = 1; i <= m; i++) {
    p[0] = i;
    let j0 = 0;
    const minv: bigint[] = new Array(m + 1).fill(INF);
    const used: boolean[] = new Array(m + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0]!;
      let delta = INF;
      let j1 = 0;
      for (let j = 1; j <= m; j++) {
        if (used[j]) continue;
        const cur = cost[i0 - 1]![j - 1]! - u[i0]! - v[j]!;
        if (cur < minv[j]!) {
          minv[j] = cur;
          way[j] = j0;
        }
        if (minv[j]! < delta) {
          delta = minv[j]!;
          j1 = j;
        }
      }
      for (let j = 0; j <= m; j++) {
        if (used[j]) {
          u[p[j]!] = u[p[j]!]! + delta;
          v[j] = v[j]! - delta;
        } else {
          minv[j] = minv[j]! - delta;
        }
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do {
      const j1 = way[j0]!;
      p[j0] = p[j1]!;
      j0 = j1;
    } while (j0 !== 0);
  }
  const result: number[] = new Array(m).fill(0);
  for (let j = 1; j <= m; j++) result[p[j]! - 1] = j - 1;
  return result;
}

/**
 * The best assignment of candidates to slots by the criteria in the file header. Candidates are in
 * the order of their own slots, slots ascending. Returns slot -> candidate.
 */
function assign(
  candidates: readonly Candidate[],
  slots: readonly number[],
  clash: (candidate: Candidate, slot: number) => boolean,
): Map<number, Candidate> {
  const m = candidates.length;
  const big = BigInt;
  const base = big(m + 1);
  // One unit of a criterion is worth more than the most that everything below it can add up to.
  const tieUnit = base ** big(m); // 5: slot as digits (all digits together < tieUnit / 1)
  const weightUnit = big(2) ** big(m) * tieUnit; // 4 is a sum of 2^r units of tieUnit: < weightUnit
  const movedUnit = big(m * (slots[m - 1]! + 1) + 1) * weightUnit; // 3 (units of weightUnit) sums below this
  const clashUnit = big(m + 1) * movedUnit; // 2 (units of movedUnit, at most m) sums below this
  const cost = candidates.map((c, r) =>
    slots.map((slot, q) => {
      const moved = slot !== c.natural;
      return (
        (clash(c, slot) ? clashUnit : big(0)) +
        (moved ? movedUnit + big(Math.abs(slot - c.natural)) * weightUnit + big(2) ** big(r) * tieUnit : big(0)) +
        big(q) * base ** big(m - 1 - r)
      );
    }),
  );
  const chosen = hungarian(cost);
  return new Map(candidates.map((c, r) => [slots[chosen[r]!]!, c]));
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
