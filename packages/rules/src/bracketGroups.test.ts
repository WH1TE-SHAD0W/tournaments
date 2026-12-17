import { describe, expect, it } from 'vitest';
import {
  buildBracket,
  nextPowerOfTwo,
  prevPowerOfTwo,
  type Bracket,
  type BracketMatch,
  type BracketMode,
  type BracketQualifier,
} from './bracket';

const modes: BracketMode[] = ['byes', 'play_in'];

/** Qualifiers whose seed i has group groups[i - 1]. */
const withGroups = (groups: readonly string[]): BracketQualifier[] =>
  groups.map((groupId, i) => ({ seed: i + 1, playerId: `p${i + 1}`, groupId }));

/** `count` groups, `perGroup` qualifiers each, seeded by finishing position then group order. */
function fromGroups(count: number, perGroup: number): BracketQualifier[] {
  const groups: string[] = [];
  for (let position = 0; position < perGroup; position++) {
    for (let g = 0; g < count; g++) groups.push(`G${g + 1}`);
  }
  return withGroups(groups);
}

/** Deterministic pseudo-random numbers for building test inputs (not part of the rules code). */
function lcg(seed: number): () => number {
  let x = seed >>> 0;
  return () => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    return x / 2 ** 32;
  };
}

function randomGroups(n: number, seed: number): string[] {
  const rnd = lcg(seed * 7919 + n);
  const count = 1 + Math.floor(rnd() * Math.min(6, n));
  // uneven on purpose: low group numbers are more likely
  return Array.from({ length: n }, () => `G${Math.floor(rnd() * rnd() * count) + 1}`);
}

const seedOf = (m: BracketMatch, which: 'slotA' | 'slotB'): number | null => {
  const s = m[which];
  return s.kind === 'seed' ? s.seed : null;
};

/** Group-mate meetings in first matches (both players known) and in their possible next match. */
function clashes(matches: readonly BracketMatch[], groupOf: (seed: number) => string) {
  let first = 0;
  let next = 0;
  for (const m of matches) {
    const a = seedOf(m, 'slotA');
    const b = seedOf(m, 'slotB');
    if (a !== null && b !== null && groupOf(a) === groupOf(b)) first++;
    for (const [x, other] of [[a, m.slotB], [b, m.slotA]] as const) {
      if (x === null || other.kind !== 'winner') continue;
      const feeder = matches.find((f) => f.key === other.matchKey)!;
      for (const w of [seedOf(feeder, 'slotA'), seedOf(feeder, 'slotB')]) {
        if (w !== null && groupOf(w) === groupOf(x)) next++;
      }
    }
  }
  return { first, next };
}

const slotsOf = (b: Bracket) => b.matches.flatMap((m) => [m.slotA, m.slotB]);

describe('buildBracket keeps group-mates apart (RUL-011 AC5)', () => {
  for (const mode of modes) {
    describe(`worked examples, mode ${mode}`, () => {
      for (const [count, perGroup, n] of [[5, 2, 10], [3, 2, 6], [7, 2, 14]] as const) {
        it(`RUL-011 AC5: ${count} groups top ${perGroup} (${n} qualifiers) have no group-mates in a first match`, () => {
          const q = fromGroups(count, perGroup);
          const b = buildBracket(q, mode);
          const groupOf = (s: number) => q[s - 1]!.groupId!;
          expect(b.groupClashes).toBe(0);
          expect(clashes(b.matches, groupOf).first).toBe(0);
        });
      }
    });
  }

  it('RUL-011 AC5: 3 groups top 2, byes: the two weakest seeds swap slots to separate group 3', () => {
    const q = fromGroups(3, 2); // seeds 3 and 6 are both group G3; plain pairs are 4v5 and 3v6
    const pairs = (b: Bracket) =>
      b.matches.filter((m) => m.round === 1).map((m) => [seedOf(m, 'slotA'), seedOf(m, 'slotB')]);
    expect(pairs(buildBracket(withGroups(q.map((_, i) => `U${i}`))))).toEqual([[4, 5], [3, 6]]);
    expect(pairs(buildBracket(q))).toEqual([[4, 6], [3, 5]]);
  });

  it('RUL-011 AC5: 3 groups top 2, play-in: the play-in pairs are separated the same way', () => {
    const b = buildBracket(fromGroups(3, 2), 'play_in');
    const pre = b.matches.filter((m) => m.stage === 'play_in').map((m) => [seedOf(m, 'slotA'), seedOf(m, 'slotB')]);
    expect(pre).toEqual([[3, 5], [4, 6]]);
  });

  it('RUL-011 AC5: impossible cases return the fewest group-mate meetings', () => {
    expect(buildBracket(withGroups(['A', 'A'])).groupClashes).toBe(1);
    expect(buildBracket(withGroups(['A', 'A']), 'play_in').groupClashes).toBe(1);
    // three of four from one group: someone must meet a group-mate
    expect(buildBracket(withGroups(['A', 'A', 'A', 'B'])).groupClashes).toBe(1);
    // one group only: every first match is a group-mate match
    expect(buildBracket(withGroups(Array(8).fill('A'))).groupClashes).toBe(4);
    expect(buildBracket(withGroups(Array(11).fill('A')), 'play_in').groupClashes).toBe(4);
  });

  it('RUL-011 AC5: without group ids the bracket is the plain seeding', () => {
    for (const mode of modes) {
      for (let n = 2; n <= 20; n++) {
        const plain = Array.from({ length: n }, (_, i) => ({ seed: i + 1, playerId: `p${i + 1}` }));
        const unique = withGroups(plain.map((_, i) => `U${i}`));
        expect(buildBracket(unique, mode)).toEqual(buildBracket(plain, mode));
        expect(buildBracket(plain, mode).groupClashes).toBe(0);
      }
    }
  });

  it('RUL-011 AC5: the result does not depend on the order of the input', () => {
    for (const mode of modes) {
      for (let n = 2; n <= 30; n++) {
        const q = withGroups(randomGroups(n, 3));
        expect(buildBracket([...q].reverse(), mode)).toEqual(buildBracket(q, mode));
      }
    }
  });

  describe('RUL-011 AC5: byes, play-in and the top seeds stay fixed, 2..64 qualifiers', () => {
    for (const mode of modes) {
      for (let n = 2; n <= 64; n++) {
        it(`${mode}, n = ${n}`, () => {
          const q = withGroups(randomGroups(n, 11));
          const plain = buildBracket(q.map((x) => ({ seed: x.seed, playerId: x.playerId })), mode);
          const b = buildBracket(q, mode);
          // same shape: keys, rounds, links, byes, size
          const shape = (x: Bracket) => x.matches.map((m) => [m.key, m.stage, m.round, m.nextMatchKey, m.nextSlot, m.loserNextMatchKey]);
          expect(shape(b)).toEqual(shape(plain));
          expect(b.byes).toEqual(plain.byes);
          expect(b.size).toBe(plain.size);
          // every seed exactly once
          const seeds = slotsOf(b).flatMap((s) => (s.kind === 'seed' ? [s.seed] : []));
          expect(seeds.sort((x, y) => x - y)).toEqual(Array.from({ length: n }, (_, i) => i + 1));
          // seeds 1..size/2 and every bye seed stay in their slot; play-ins hold the same seeds
          const at = (x: Bracket, seed: number) =>
            x.matches.flatMap((m) => [m.slotA, m.slotB].map((s, i) => [m.key, i, s] as const))
              .find(([, , s]) => s.kind === 'seed' && s.seed === seed);
          for (let s = 1; s <= Math.min(n, plain.size / 2); s++) expect(at(b, s)![0] + at(b, s)![1]).toBe(at(plain, s)![0] + at(plain, s)![1]);
          const playInSeeds = (x: Bracket) =>
            x.matches.filter((m) => m.stage === 'play_in').flatMap((m) => [seedOf(m, 'slotA')!, seedOf(m, 'slotB')!]).sort((p, r) => p - r);
          expect(playInSeeds(b)).toEqual(playInSeeds(plain));
          // never worse than the plain seeding
          const groupOf = (s: number) => q[s - 1]!.groupId!;
          expect(clashes(b.matches, groupOf).first).toBeLessThanOrEqual(clashes(plain.matches, groupOf).first);
          expect(b.groupClashes).toBe(clashes(b.matches, groupOf).first);
        });
      }
    }
  });

  it('RUL-011 AC5: 64 qualifiers are placed in well under a second', () => {
    for (const mode of modes) {
      for (const groups of [fromGroups(2, 32).map((x) => x.groupId!), randomGroups(64, 1), Array(64).fill('A')]) {
        buildBracket(withGroups(groups), mode);
        buildBracket(withGroups(groups.slice(0, 63)), mode);
      }
    }
    expect(true).toBe(true); // the 2 s test timeout is the time bound
  }, 2000);
});

describe('RUL-011 AC5: the placement is optimal (brute force over every allowed placement)', () => {
  /** Slots (seeds standing there in the plain draw) whose players may move, per kind. */
  function classes(n: number, mode: BracketMode): number[][] {
    const size = mode === 'byes' ? nextPowerOfTwo(n) : prevPowerOfTwo(n);
    const half = size / 2;
    const range = (lo: number, hi: number) => Array.from({ length: Math.max(0, hi - lo) }, (_, i) => lo + 1 + i);
    if (mode === 'byes') return [range(half, n)];
    return [range(half, size - (n - size)), range(size, n)].filter((c) => c.length > 0);
  }

  function* permutations<T>(items: readonly T[]): Generator<T[]> {
    if (items.length <= 1) {
      yield [...items];
      return;
    }
    for (let i = 0; i < items.length; i++) {
      const rest = [...items.slice(0, i), ...items.slice(i + 1)];
      for (const tail of permutations(rest)) yield [items[i]!, ...tail];
    }
  }

  function* placements(cls: number[][]): Generator<Map<number, number>> {
    if (cls.length === 0) {
      yield new Map();
      return;
    }
    const [first, ...others] = cls;
    for (const perm of permutations(first!)) {
      for (const rest of placements(others)) {
        const m = new Map(rest);
        first!.forEach((slot, i) => m.set(slot, perm[i]!));
        yield m;
      }
    }
  }

  const relabel = (matches: readonly BracketMatch[], occ: Map<number, number>): BracketMatch[] =>
    matches.map((m) => {
      const map = (s: BracketMatch['slotA']) => (s.kind === 'seed' ? { ...s, seed: occ.get(s.seed) ?? s.seed } : s);
      return { ...m, slotA: map(m.slotA), slotB: map(m.slotB) };
    });

  type Score = [number, number, number, ...number[]];
  const compare = (a: Score, b: Score): number => {
    for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) return (a[i] ?? 0) - (b[i] ?? 0);
    return 0;
  };

  for (const mode of modes) {
    for (let n = 2; n <= 15; n++) {
      it(`RUL-011 AC5: ${mode}, n = ${n}: fewest meetings, then least movement, then the tie rule`, () => {
        const cls = classes(n, mode);
        const plainQ = Array.from({ length: n }, (_, i) => ({ seed: i + 1, playerId: `p${i + 1}` }));
        const base = buildBracket(plainQ, mode).matches;
        for (let trial = 0; trial < 12; trial++) {
          const groups = trial === 0 ? Array(n).fill('A') : trial === 1 ? fromGroups(2, Math.ceil(n / 2)).map((x) => x.groupId!).slice(0, n) : randomGroups(n, trial);
          const groupOf = (s: number) => groups[s - 1]!;

          let best: { score: Score; occ: Map<number, number> } | null = null;
          for (const occ of placements(cls)) {
            const c = clashes(relabel(base, occ), groupOf);
            let displacement = 0;
            for (const [t, s] of occ) displacement += Math.abs(s - t);
            // tie rule: strongest seed takes the earliest slot, then the next strongest, ...
            const slotOf = new Map([...occ].map(([t, s]) => [s, t]));
            const tie = [...slotOf.keys()].sort((x, y) => x - y).map((s) => slotOf.get(s)!);
            const score: Score = [c.first, c.next, displacement, ...tie];
            if (!best || compare(score, best.score) < 0) best = { score, occ };
          }

          const actual = buildBracket(withGroups(groups), mode);
          const occ = new Map<number, number>();
          actual.matches.forEach((m, i) => {
            for (const w of ['slotA', 'slotB'] as const) {
              const was = base[i]![w];
              const now = m[w];
              if (was.kind === 'seed' && now.kind === 'seed' && was.seed !== now.seed) occ.set(was.seed, now.seed);
            }
          });
          // identity entries are implicit
          const expected = new Map([...best!.occ].filter(([t, s]) => t !== s));
          expect([...occ].sort((x, y) => x[0] - y[0])).toEqual([...expected].sort((x, y) => x[0] - y[0]));
          expect(actual.groupClashes).toBe(best!.score[0]);
        }
      });
    }
  }
});
