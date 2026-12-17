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
type Groups = readonly (string | null)[];

/** Qualifiers whose seed i has group groups[i - 1]. */
const withGroups = (groups: Groups): BracketQualifier[] =>
  groups.map((groupId, i) => ({ seed: i + 1, playerId: `p${i + 1}`, groupId }));

/** `count` groups with `perGroup` qualifiers each, seeded by finishing position then group order. */
function groupsOf(count: number, perGroup: number, total = count * perGroup): string[] {
  return Array.from({ length: total }, (_, i) => `G${(i % count) + 1}`);
}

/** Deterministic pseudo-random numbers for building test inputs (not part of the rules code). */
function lcg(seed: number): () => number {
  let x = seed >>> 0;
  return () => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    return x / 2 ** 32;
  };
}

/** Uneven groups: low group numbers are more likely. */
function randomGroups(n: number, seed: number): string[] {
  const rnd = lcg(seed * 7919 + n);
  const count = 1 + Math.floor(rnd() * Math.min(6, n));
  return Array.from({ length: n }, () => `G${Math.floor(rnd() * rnd() * count) + 1}`);
}

const seedOf = (m: BracketMatch, which: 'slotA' | 'slotB'): number | null => {
  const s = m[which];
  return s.kind === 'seed' ? s.seed : null;
};

/** First matches (play-in, or main round 1) between two known group-mates, counted from a bracket. */
function firstMatchClashes(b: Bracket, groups: Groups): number {
  return b.matches.filter((m) => {
    if (m.stage === 'third_place' || (m.stage === 'main' && m.round > 1)) return false;
    const x = seedOf(m, 'slotA');
    const y = seedOf(m, 'slotB');
    return x !== null && y !== null && groups[x - 1] !== null && groups[x - 1] === groups[y - 1];
  }).length;
}

const plainOf = (n: number, mode: BracketMode): Bracket =>
  buildBracket(withGroups(Array(n).fill(null)), mode);

const pairsOf = (b: Bracket, stage: BracketMatch['stage'], round: number) =>
  b.matches.filter((m) => m.stage === stage && m.round === round).map((m) => [seedOf(m, 'slotA'), seedOf(m, 'slotB')]);

/** What AC5 may not change: the shape, the byes, seeds 1..size/2, who plays in. */
function expectLegal(b: Bracket, n: number, mode: BracketMode): void {
  const plain = plainOf(n, mode);
  const shape = (x: Bracket) => x.matches.map((m) => [m.key, m.stage, m.round, m.stage === 'play_in' ? 0 : m.nextMatchKey]);
  expect(shape(b)).toEqual(shape(plain));
  expect(b.byes).toEqual(plain.byes);
  expect(b.size).toBe(plain.size);
  const seeds = b.matches.flatMap((m) => [seedOf(m, 'slotA'), seedOf(m, 'slotB')]).filter((s): s is number => s !== null);
  expect(seeds.sort((x, y) => x - y)).toEqual(Array.from({ length: n }, (_, i) => i + 1));
  const where = (x: Bracket, seed: number) => {
    for (const m of x.matches) {
      if (m.stage === 'third_place') continue;
      if (seedOf(m, 'slotA') === seed) return `${m.key}A`;
      if (seedOf(m, 'slotB') === seed) return `${m.key}B`;
    }
    return null;
  };
  for (let s = 1; s <= Math.min(n, plain.size / 2); s++) expect(where(b, s)).toBe(where(plain, s));
  const playIn = (x: Bracket) =>
    x.matches.filter((m) => m.stage === 'play_in').flatMap((m) => [seedOf(m, 'slotA')!, seedOf(m, 'slotB')!]).sort((p, r) => p - r);
  expect(playIn(b)).toEqual(playIn(plain));
  // the winner of each play-in goes to a weaker slot of main round 1
  for (const m of b.matches.filter((x) => x.stage === 'play_in')) {
    const next = b.matches.find((x) => x.key === m.nextMatchKey)!;
    expect(next.round).toBe(1);
    expect((m.nextSlot === 'A' ? next.slotA : next.slotB)).toEqual({ kind: 'winner', matchKey: m.key });
  }
}

describe('buildBracket keeps group-mates apart (RUL-011 AC5)', () => {
  for (const mode of modes) {
    describe(`worked examples, mode ${mode}`, () => {
      for (const [count, perGroup, n] of [[5, 2, 10], [3, 2, 6], [7, 2, 14]] as const) {
        it(`RUL-011 AC5: ${count} groups top ${perGroup} (${n} qualifiers) have no group-mates in a first match`, () => {
          const groups = groupsOf(count, perGroup);
          const b = buildBracket(withGroups(groups), mode);
          expect(b.groupClashes).toBe(0);
          expect(firstMatchClashes(b, groups)).toBe(0);
        });
      }
    });
  }

  it('RUL-011 AC5: 3 groups top 2, byes: the two weakest seeds swap slots to separate group 3', () => {
    expect(pairsOf(plainOf(6, 'byes'), 'main', 1)).toEqual([[4, 5], [3, 6]]);
    expect(pairsOf(buildBracket(withGroups(groupsOf(3, 2))), 'main', 1)).toEqual([[4, 6], [3, 5]]);
  });

  it('RUL-011 AC5: 3 groups top 2, play-in: the play-in pairs are separated the same way', () => {
    const b = buildBracket(withGroups(groupsOf(3, 2)), 'play_in');
    expect(pairsOf(b, 'play_in', 0)).toEqual([[3, 5], [4, 6]]);
  });

  it('RUL-011 AC5: 14 qualifiers where only seeds 5 and 12 clash: seeds 11 and 12 swap, nobody else moves', () => {
    const groups = Array.from({ length: 14 }, (_, i) => `U${i + 1}`);
    groups[4] = 'X';
    groups[11] = 'X';
    expect(pairsOf(plainOf(14, 'byes'), 'main', 1)).toEqual([[8, 9], [4, 13], [5, 12], [7, 10], [3, 14], [6, 11]]);
    const b = buildBracket(withGroups(groups));
    expect(b.groupClashes).toBe(0);
    expect(pairsOf(b, 'main', 1)).toEqual([[8, 9], [4, 13], [5, 11], [7, 10], [3, 14], [6, 12]]);
    expectLegal(b, 14, 'byes');
  });

  it('RUL-011 AC5: n=5 play-in, groups A B B A B: seed 3 moves so that nobody meets a group-mate', () => {
    const groups = ['A', 'B', 'B', 'A', 'B'];
    const b = buildBracket(withGroups(groups), 'play_in');
    expect(b.groupClashes).toBe(0);
    expect(pairsOf(b, 'play_in', 0)).toEqual([[4, 5]]);
    // seed 1 now meets seed 3 (A v B) and seed 2 meets the winner of 4v5
    expect(pairsOf(b, 'main', 1)).toEqual([[1, 3], [2, null]]);
    expectLegal(b, 5, 'play_in');
  });

  it('RUL-011 AC5: impossible cases return the fewest group-mate meetings', () => {
    expect(buildBracket(withGroups(['A', 'A'])).groupClashes).toBe(1);
    expect(buildBracket(withGroups(['A', 'A']), 'play_in').groupClashes).toBe(1);
    expect(buildBracket(withGroups(['A', 'A', 'A', 'B'])).groupClashes).toBe(1);
    expect(buildBracket(withGroups(Array(8).fill('A'))).groupClashes).toBe(4);
    // 11 from one group in play-in mode: 3 play-in pairs and 1 real main pair (4 v 5)
    expect(buildBracket(withGroups(Array(11).fill('A')), 'play_in').groupClashes).toBe(4);
  });

  it('RUL-011 AC5: a group too big for the pairs costs exactly the surplus (8 qualifiers, 4 pairs)', () => {
    for (let c = 0; c <= 8; c++) {
      const groups = [...Array(c).fill('A'), ...Array(8 - c).fill('B')];
      expect(buildBracket(withGroups(groups)).groupClashes).toBe(Math.max(0, c - 4) + Math.max(0, 8 - c - 4));
    }
  });

  it('RUL-011 AC5: without a group (null) the bracket is the plain seeding and never clashes', () => {
    for (const mode of modes) {
      for (let n = 2; n <= 20; n++) {
        const b = plainOf(n, mode);
        expect(b.groupClashes).toBe(0);
        expect(buildBracket(withGroups(Array.from({ length: n }, (_, i) => `U${i}`)), mode)).toEqual(b);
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
          const groups = randomGroups(n, 11);
          const b = buildBracket(withGroups(groups), mode);
          expectLegal(b, n, mode);
          expect(firstMatchClashes(b, groups)).toBeLessThanOrEqual(firstMatchClashes(plainOf(n, mode), groups));
          expect(b.groupClashes).toBe(firstMatchClashes(b, groups));
        });
      }
    }
  });

  it('RUL-011 AC5: 64 and 63 qualifiers, one group or two, give the closed-form answer', () => {
    // one group: every pair of the bracket is a clash; byes mode of 64 has 32 first matches
    expect(buildBracket(withGroups(Array(64).fill('A'))).groupClashes).toBe(32);
    expect(buildBracket(withGroups(Array(64).fill('A')), 'play_in').groupClashes).toBe(32);
    // two groups of equal size can always be separated
    for (const n of [64, 63, 48, 40]) {
      for (const mode of modes) {
        expect(buildBracket(withGroups(groupsOf(2, n / 2, n)), mode).groupClashes).toBe(0);
      }
    }
  });
});

describe('RUL-011 AC5: the placement is optimal (brute force over every legal placement)', () => {
  function* permutations<T>(items: readonly T[]): Generator<T[]> {
    if (items.length <= 1) {
      yield [...items];
      return;
    }
    for (let i = 0; i < items.length; i++) {
      for (const tail of permutations([...items.slice(0, i), ...items.slice(i + 1)])) yield [items[i]!, ...tail];
    }
  }

  /** Every way to split the players into pairs. */
  function* pairings(players: readonly number[]): Generator<[number, number][]> {
    if (players.length === 0) {
      yield [];
      return;
    }
    const [first, ...rest] = players;
    for (let i = 0; i < rest.length; i++) {
      for (const tail of pairings([...rest.slice(0, i), ...rest.slice(i + 1)])) yield [[first!, rest[i]!], ...tail];
    }
  }

  /**
   * Fewest group-mate first matches over every legal draw, written straight from the rules of the
   * ticket and independent of the implementation. Fixed: seeds 1..size/2 in their places, the
   * byes, and which players play in. Free: the real seeds and the play-in winners over the weaker
   * places of main round 1, and who plays whom among the play-in players.
   */
  function fewestClashes(groups: Groups, mode: BracketMode): number {
    const n = groups.length;
    const size = mode === 'byes' ? nextPowerOfTwo(n) : prevPowerOfTwo(n);
    const k = mode === 'play_in' ? n - size : 0;
    const half = size / 2;
    const realEnd = mode === 'byes' ? n : size - k;
    const same = (a: number, b: number) => groups[a - 1] !== null && groups[a - 1] === groups[b - 1];

    // main round 1: place 'W' (a winner, no group) or a real seed on slots half+1..(n or size)
    const slots: number[] = [];
    const tokens: (number | 'W')[] = [];
    for (let t = half + 1; t <= (mode === 'byes' ? n : size); t++) {
      slots.push(t);
      tokens.push(t <= realEnd ? t : 'W');
    }
    let main = Infinity;
    for (const perm of permutations(tokens)) {
      let c = 0;
      perm.forEach((tok, i) => {
        const opponent = size + 1 - slots[i]!;
        if (tok !== 'W' && opponent <= realEnd && same(tok, opponent)) c++;
      });
      main = Math.min(main, c);
    }
    let playIn = 0;
    if (k > 0) {
      playIn = Infinity;
      const players = Array.from({ length: 2 * k }, (_, i) => size - k + 1 + i);
      for (const pairs of pairings(players)) {
        playIn = Math.min(playIn, pairs.filter(([x, y]) => same(x, y)).length);
      }
    }
    return main + playIn;
  }

  const cases: [string, Groups, BracketMode][] = [];
  for (const mode of modes) {
    for (let n = 2; n <= 14; n++) {
      cases.push([`n = ${n}, all one group`, Array(n).fill('A'), mode]);
      cases.push([`n = ${n}, two alternating groups`, groupsOf(2, 1, n), mode]);
      cases.push([`n = ${n}, three groups of seeds in blocks`, Array.from({ length: n }, (_, i) => `G${Math.floor((i * 3) / n)}`), mode]);
      for (let trial = 1; trial <= 8; trial++) cases.push([`n = ${n}, random uneven groups ${trial}`, randomGroups(n, trial), mode]);
    }
    cases.push(['2 groups, total 5', groupsOf(2, 3, 5), mode]);
    // seeds 4 and 5 are group-mates and meet in plain play-in and byes draws
    cases.push(['4 groups, total 11', ['G1', 'G2', 'G3', 'G4', 'G4', 'G1', 'G2', 'G3', 'G1', 'G2', 'G3'], mode]);
    cases.push(['n = 5, A B B A B', ['A', 'B', 'B', 'A', 'B'], mode]);
  }

  for (const [name, groups, mode] of cases) {
    it(`RUL-011 AC5: ${mode}, ${name}: as few group-mate first matches as any legal draw`, () => {
      const b = buildBracket(withGroups(groups), mode);
      expectLegal(b, groups.length, mode);
      expect(b.groupClashes).toBe(fewestClashes(groups, mode));
      expect(firstMatchClashes(b, groups)).toBe(b.groupClashes);
    });
  }
});

describe('RUL-011 AC5: among the placements with the fewest clashes, the fewest players move (byes mode)', () => {
  function* permutations<T>(items: readonly T[]): Generator<T[]> {
    if (items.length <= 1) {
      yield [...items];
      return;
    }
    for (let i = 0; i < items.length; i++) {
      for (const tail of permutations([...items.slice(0, i), ...items.slice(i + 1)])) yield [items[i]!, ...tail];
    }
  }

  for (let n = 3; n <= 14; n++) {
    it(`RUL-011 AC5: n = ${n}: no clash-free (or fewest-clash) placement moves fewer players`, () => {
      const size = nextPowerOfTwo(n);
      const half = size / 2;
      const slots = Array.from({ length: n - half }, (_, i) => half + 1 + i);
      for (let trial = 0; trial < 10; trial++) {
        const groups = randomGroups(n, trial + 100);
        const same = (a: number, b: number) => groups[a - 1] === groups[b - 1];
        let fewest = Infinity;
        let fewestMoved = Infinity;
        for (const perm of permutations(slots)) {
          const clashes = perm.filter((seed, i) => same(seed, size + 1 - slots[i]!)).length;
          const moved = perm.filter((seed, i) => seed !== slots[i]).length;
          if (clashes < fewest || (clashes === fewest && moved < fewestMoved)) {
            fewest = clashes;
            fewestMoved = moved;
          }
        }
        const b = buildBracket(withGroups(groups));
        const actual = new Map<number, number>();
        for (const m of b.matches.filter((x) => x.stage === 'main' && x.round === 1)) {
          // the weaker side of a pair is slotB; its plain seed is the slot
          const a = seedOf(m, 'slotA')!;
          actual.set(size + 1 - a, seedOf(m, 'slotB')!);
        }
        const moved = slots.filter((slot) => actual.get(slot) !== undefined && actual.get(slot) !== slot).length;
        expect(b.groupClashes).toBe(fewest);
        expect(moved).toBe(fewestMoved);
      }
    });
  }
});
