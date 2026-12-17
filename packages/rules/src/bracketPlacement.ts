/**
 * Group-mate separation for the first match of a bracket (RUL-011 AC5).
 *
 * Seeds never change; only which draw slot a player occupies does. A slot is named by the seed
 * that stands there in the plain standard seeding (`seedingOrder`), so "slot 9" is the slot of
 * seed 9 whoever sits in it.
 *
 * Allowed placements: only the weaker player of each first-match pair may move, and only among
 * the weaker-player slots of the same kind:
 * - byes mode: the real seeds above size/2 move among the slots of seeds size/2+1..n;
 * - play-in mode: the lowest qualifiers (seeds size+1..n) move among the play-in slots of the
 *   weaker side, and the main-round-1 seeds above size/2 move among their own slots.
 * Everything else is fixed: seeds 1..size/2 (so seeds 1 and 2 stay in opposite halves and seeds
 * 1-4 only meet from the semi-finals), every bye, and the set of players in the play-in.
 *
 * Objective, compared in this order (the first difference decides):
 * 1. fewest pairs whose first match is against a group-mate;
 * 2. fewest possible group-mate meetings in the next match (a player with a bye against the two
 *    possible winners of its round-2 opponent; a seed against the possible winners of a play-in);
 * 3. smallest total seed displacement, the sum over moved players of |seed - slot seed|;
 * 4. tie rule: the strongest seed takes the earliest draw slot (slot seed ascending), then the
 *    next strongest, and so on.
 * The four are folded into one integer cost per (player, slot) and solved exactly as an
 * assignment problem (Hungarian algorithm, O(m^3) for m movable players, m <= n/2): the result
 * is optimal, not a heuristic, and never depends on input order.
 */

export interface PlacementInput {
  readonly mode: 'byes' | 'play_in';
  /** Number of qualifiers. */
  readonly n: number;
  /** Main bracket size (power of two). */
  readonly size: number;
  /** `seedingOrder(size)`. */
  readonly order: readonly number[];
  /** Group of a seed; undefined means "no group" (never a group-mate). */
  readonly groupOf: (seed: number) => string | undefined;
}

const sameGroup = (a: string | undefined, b: string | undefined): boolean =>
  a !== undefined && a === b;

interface Problem {
  /** Slot seeds the movable players may occupy, ascending; the players are the same seeds. */
  readonly slots: readonly number[];
  /** Group-mate clash counts of putting `seed` into slot `t`: [first match, next match]. */
  readonly clashes: (seed: number, t: number) => readonly [number, number];
}

function problems(input: PlacementInput): Problem[] {
  const { mode, n, size, order, groupOf } = input;
  const range = (lo: number, hi: number): number[] =>
    Array.from({ length: Math.max(0, hi - lo) }, (_, i) => lo + 1 + i);
  const half = size / 2;
  const hit = (seed: number, other: number | undefined): number =>
    other !== undefined && sameGroup(groupOf(seed), groupOf(other)) ? 1 : 0;

  if (mode === 'byes') {
    const slots = range(half, n);
    return [
      {
        slots,
        clashes: (seed, t) => {
          const i = Math.floor(order.indexOf(t) / 2);
          const partner = i ^ 1;
          let bye: number | undefined;
          if (2 * partner + 1 < size && order[2 * partner + 1]! > n) bye = order[2 * partner];
          return [hit(seed, size + 1 - t), hit(seed, bye)];
        },
      },
    ];
  }

  const k = n - size;
  const list: Problem[] = [];
  const realWeaker = range(half, size - k);
  if (realWeaker.length > 0) {
    list.push({ slots: realWeaker, clashes: (seed, t) => [hit(seed, size + 1 - t), 0] });
  }
  if (k > 0) {
    list.push({
      slots: range(size, n),
      clashes: (seed, t) => {
        const j = n - t + 1;
        const opponent = k - j + 1; // who the winner of play-in j meets in main round 1
        return [hit(seed, size - k + j), opponent <= size - k ? hit(seed, opponent) : 0];
      },
    });
  }
  return list;
}

/** Minimum-cost perfect assignment (rows to columns) with BigInt costs; returns column per row. */
function hungarian(cost: readonly (readonly bigint[])[]): number[] {
  const m = cost.length;
  const INF = BigInt(1) << BigInt(400);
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
 * Returns, for every slot seed, the seed that sits there (identity when nobody has to move).
 * Pure and deterministic; see the file header for the allowed placements and the objective.
 */
export function placeGroupMates(input: PlacementInput): Map<number, number> {
  const occupant = new Map<number, number>();
  for (let s = 1; s <= input.n; s++) occupant.set(s, s);

  for (const { slots, clashes } of problems(input)) {
    const m = slots.length;
    if (m < 2) continue;
    const big = BigInt;
    const base = big(m + 1);
    const tieSpan = base ** big(m);
    const displaceSpan = big(m * input.size + 1) * tieSpan;
    const nextSpan = big(m + 1) * displaceSpan;
    const cost = slots.map((seed, r) =>
      slots.map((t, q) => {
        const [first, next] = clashes(seed, t);
        return (
          big(first) * nextSpan +
          big(next) * displaceSpan +
          big(Math.abs(seed - t)) * tieSpan +
          big(q) * base ** big(m - 1 - r)
        );
      }),
    );
    const chosen = hungarian(cost);
    slots.forEach((seed, r) => occupant.set(slots[chosen[r]!]!, seed));
  }
  return occupant;
}
