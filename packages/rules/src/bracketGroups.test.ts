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

describe('RUL-011 AC5: one clash is fixed by the nearest move, however many players there are (every n from 2 to 64)', () => {
  /** Slot of the weakest real seed in the weaker side of main round 1 and the seed it meets. */
  function weakestPair(n: number, mode: BracketMode): { seed: number; opponent: number; candidates: number } | null {
    const size = mode === 'byes' ? nextPowerOfTwo(n) : prevPowerOfTwo(n);
    const half = size / 2;
    const realEnd = mode === 'byes' ? n : size - (n - size);
    if (realEnd <= half) return null;
    return { seed: realEnd, opponent: size + 1 - realEnd, candidates: (mode === 'byes' ? n : size) - half };
  }

  for (const mode of modes) {
    it(`RUL-011 AC5: ${mode}: a lone group-mate pair at the weakest slot gives 0 clashes wherever one swap fixes it`, () => {
      for (let n = 2; n <= 64; n++) {
        const pair = weakestPair(n, mode);
        if (!pair || pair.candidates < 2) continue;
        const groups: (string | null)[] = Array.from({ length: n }, (_, i) => `solo${i + 1}`);
        groups[pair.seed - 1] = 'A';
        groups[pair.opponent - 1] = 'A';
        const b = buildBracket(withGroups(groups), mode);
        expect(b.groupClashes, `${mode} n=${n}`).toBe(0);
        expect(firstMatchClashes(b, groups), `${mode} n=${n}`).toBe(0);
      }
    });
  }

  it('RUL-011 AC5: 52 qualifiers, only seeds 13 and 52 share a group: the weakest seed trades places with its neighbour (byes)', () => {
    const groups = Array.from({ length: 52 }, (_, i) => `solo${i + 1}`);
    groups[12] = 'A';
    groups[51] = 'A';
    const b = buildBracket(withGroups(groups), 'byes');
    expect(b.groupClashes).toBe(0);
    const pairs = pairsOf(b, 'main', 1);
    expect(pairs).toContainEqual([13, 51]);
    expect(pairs).toContainEqual([14, 52]);
    expect(pairs).not.toContainEqual([13, 52]);
  });

  it('RUL-011 AC5: 52 qualifiers, only seeds 13 and 52 share a group: the two play-in players are not paired (play-in)', () => {
    const groups = Array.from({ length: 52 }, (_, i) => `solo${i + 1}`);
    groups[12] = 'A';
    groups[51] = 'A';
    const b = buildBracket(withGroups(groups), 'play_in');
    expect(b.groupClashes).toBe(0);
    const pairs = b.matches.filter((m) => m.stage === 'play_in').map((m) => [seedOf(m, 'slotA'), seedOf(m, 'slotB')]);
    expect(pairs).toContainEqual([13, 51]);
    expect(pairs).toContainEqual([14, 52]);
    expect(pairs).not.toContainEqual([13, 52]);
  });

  it('RUL-011 AC5: 29 qualifiers, only seeds 4 and 29 share a group: seed 29 trades with seed 28, the nearest, not with 27', () => {
    const groups = Array.from({ length: 29 }, (_, i) => `solo${i + 1}`);
    groups[3] = 'A';
    groups[28] = 'A';
    const b = buildBracket(withGroups(groups), 'byes');
    expect(b.groupClashes).toBe(0);
    const pairs = pairsOf(b, 'main', 1);
    expect(pairs).toContainEqual([4, 28]);
    expect(pairs).toContainEqual([5, 29]);
    expect(pairs).not.toContainEqual([6, 29]);
    // every other pair is where plain seeding puts it
    const plain = pairsOf(plainOf(29, 'byes'), 'main', 1);
    expect(pairs.filter((p) => !plain.some((q) => q[0] === p[0] && q[1] === p[1]))).toHaveLength(2);
  });
});

describe('RUL-011 AC5: the number of clashes is the proven minimum for every n (one large group)', () => {
  for (const mode of modes) {
    it(`RUL-011 AC5: ${mode}: with one group of c players the clashes are exactly the pigeonhole minimum, n = 2..64`, () => {
      for (let n = 2; n <= 64; n++) {
        const size = mode === 'byes' ? nextPowerOfTwo(n) : prevPowerOfTwo(n);
        const half = size / 2;
        const k = mode === 'play_in' ? n - size : 0;
        const rnd = lcg(n * 31 + (mode === 'byes' ? 1 : 2));
        for (let trial = 0; trial < 6; trial++) {
          // the players who actually play a first match: all but the byes (byes: seeds 1..size-n)
          const concerned = mode === 'byes' ? Array.from({ length: n - (size - n) }, (_, i) => size - n + 1 + i) : Array.from({ length: n }, (_, i) => i + 1);
          const inGroup = new Set<number>();
          const c = trial === 0 ? concerned.length : Math.floor(rnd() * (concerned.length + 1));
          const pool = [...concerned];
          for (let i = 0; i < c; i++) inGroup.add(pool.splice(Math.floor(rnd() * pool.length), 1)[0]!);
          const groups = Array.from({ length: n }, (_, i) => (inGroup.has(i + 1) ? 'A' : `solo${i + 1}`));
          let expected: number;
          if (mode === 'byes') {
            expected = Math.max(0, inGroup.size - (n - half));
          } else {
            const mainCount = [...inGroup].filter((s) => s <= size - k).length;
            const playInCount = inGroup.size - mainCount;
            expected = Math.max(0, mainCount - half) + Math.max(0, playInCount - k);
          }
          const b = buildBracket(withGroups(groups), mode);
          if (b.groupClashes !== expected) throw new Error(`${mode} n=${n} c=${inGroup.size}: ${b.groupClashes} clashes, minimum ${expected}`);
          if (firstMatchClashes(b, groups) !== expected) throw new Error(`${mode} n=${n}: the matches show a different count`);
        }
      }
    });
  }
});

describe('RUL-011 AC5: clashes, then players moved, then total distance, are each the least possible (brute force)', () => {
  function* permutations<T>(items: readonly T[]): Generator<T[]> {
    if (items.length <= 1) {
      yield [...items];
      return;
    }
    for (let i = 0; i < items.length; i++) {
      for (const tail of permutations([...items.slice(0, i), ...items.slice(i + 1)])) yield [items[i]!, ...tail];
    }
  }
  type Score = [number, number, number];
  const less = (a: Score, b: Score): boolean => a[0] !== b[0] ? a[0] < b[0] : a[1] !== b[1] ? a[1] < b[1] : a[2] < b[2];

  /** Best [clashes, players moved, total distance] over every placement of the candidates, by the rules. */
  function best(naturals: readonly number[], clashOf: (key: number, slot: number) => boolean, keys: readonly number[]): Score {
    let top: Score = [Infinity, Infinity, Infinity];
    for (const perm of permutations(keys)) {
      const score: Score = [0, 0, 0];
      perm.forEach((key, i) => {
        const slot = naturals[i]!;
        if (clashOf(key, slot)) score[0]++;
        const own = naturals[keys.indexOf(key)]!;
        if (own !== slot) {
          score[1]++;
          score[2] += Math.abs(own - slot);
        }
      });
      if (less(score, top)) top = score;
    }
    return top;
  }

  const cases: [BracketMode, number][] = [];
  for (let n = 3; n <= 14; n++) cases.push(['byes', n]);
  for (let n = 3; n <= 22; n++) cases.push(['play_in', n]);

  for (const [mode, n] of cases) {
    it(`RUL-011 AC5: ${mode}, n = ${n}: no legal placement has fewer clashes, fewer players moved or less distance (in that order)`, () => {
      const size = mode === 'byes' ? nextPowerOfTwo(n) : prevPowerOfTwo(n);
      const half = size / 2;
      const k = mode === 'play_in' ? n - size : 0;
      const realEnd = mode === 'byes' ? n : size - k;
      const slotsEnd = mode === 'byes' ? n : size;
      for (let trial = 0; trial < 8; trial++) {
        const groups = randomGroups(n, trial + 200);
        const same = (a: number, b: number) => groups[a - 1] === groups[b - 1];
        const b = buildBracket(withGroups(groups), mode);

        // main round 1, weaker side. Keys: a real seed s > 0; the winner of play-in j is -j.
        const slots = Array.from({ length: slotsEnd - half }, (_, i) => half + 1 + i);
        const keys = slots.map((t) => (t <= realEnd ? t : -(t - realEnd)));
        const clashMain = (key: number, slot: number) => key > 0 && size + 1 - slot <= realEnd && same(key, size + 1 - slot);
        const expectedMain = best(slots, clashMain, keys);
        const at = new Map<number, number>();
        for (const m of b.matches.filter((x) => x.stage === 'main' && x.round === 1)) {
          const keyOf = (s: BracketMatch['slotA']): number => (s.kind === 'seed' ? s.seed : -Number(s.kind === 'winner' ? s.matchKey.slice(1) : NaN));
          const strongKey = keyOf(m.slotA);
          const strongSlot = strongKey > 0 ? strongKey : realEnd - strongKey; // a play-in winner on the fixed side
          at.set(size + 1 - strongSlot, keyOf(m.slotB));
        }
        const actualMain: Score = [0, 0, 0];
        for (const slot of slots) {
          const key = at.get(slot)!;
          const own = slot <= realEnd ? slot : -(slot - realEnd);
          if (clashMain(key, slot)) actualMain[0]++;
          if (key !== own) {
            actualMain[1]++;
            const ownSlot = key > 0 ? key : realEnd - key;
            actualMain[2] += Math.abs(ownSlot - slot);
          }
        }
        expect(actualMain, `main ${mode} n=${n} trial ${trial}`).toEqual(expectedMain);

        if (k > 1) {
          const pSlots = Array.from({ length: k }, (_, i) => size + 1 + i);
          const opponentOf = (slot: number) => size - k + (n - slot + 1);
          const expectedPlayIn = best(pSlots, (key, slot) => same(key, opponentOf(slot)), pSlots);
          const actualPlayIn: Score = [0, 0, 0];
          for (const m of b.matches.filter((x) => x.stage === 'play_in')) {
            const strong = seedOf(m, 'slotA')!;
            const weak = seedOf(m, 'slotB')!;
            const slot = size - k + n + 1 - strong;
            if (same(weak, strong)) actualPlayIn[0]++;
            if (weak !== slot) {
              actualPlayIn[1]++;
              actualPlayIn[2] += Math.abs(weak - slot);
            }
          }
          expect(actualPlayIn, `play-in ${n} trial ${trial}`).toEqual(expectedPlayIn);
        }
      }
    });
  }
});
