import { describe, expect, it } from 'vitest';
import { buildBracket, nextPowerOfTwo, prevPowerOfTwo, seedingOrder, type Bracket, type SlotSource } from './bracket';

/** The single-elimination part: without the third-place match. */
const noThird = (b: Bracket): Bracket => ({ ...b, matches: b.matches.filter((m) => m.stage !== 'third_place') });

const qs = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ seed: i + 1, playerId: `p${i + 1}`, groupId: null }));

/** Seeds that meet in a given match, following winners down to the seeds that can reach each slot. */
function reachable(b: Bracket, src: SlotSource): number[] {
  if (src.kind === 'seed') return [src.seed];
  if (src.kind === 'loser') return [];
  const m = b.matches.find((x) => x.key === src.matchKey)!;
  return [...reachable(b, m.slotA), ...reachable(b, m.slotB)];
}

/** Earliest round (1 = first) in which two seeds can meet. */
function meetingRound(b: Bracket, x: number, y: number): number {
  let best = Infinity;
  for (const m of b.matches) {
    const a = reachable(b, m.slotA);
    const c = reachable(b, m.slotB);
    if ((a.includes(x) && c.includes(y)) || (a.includes(y) && c.includes(x))) best = Math.min(best, m.round);
  }
  return best;
}

describe('buildBracket byes mode (RUL-011)', () => {
  it('RUL-011 AC2: next power of two', () => {
    expect([0, 1, 2, 3, 4, 5, 8, 9, 16, 17].map(nextPowerOfTwo)).toEqual([1, 1, 2, 4, 4, 8, 8, 16, 16, 32]);
  });

  it('RUL-011 AC1: standard seeding order', () => {
    expect(seedingOrder(1)).toEqual([1]);
    expect(seedingOrder(2)).toEqual([1, 2]);
    expect(seedingOrder(4)).toEqual([1, 4, 2, 3]);
    expect(seedingOrder(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6]);
    expect(seedingOrder(16)).toEqual([1, 16, 8, 9, 4, 13, 5, 12, 2, 15, 7, 10, 3, 14, 6, 11]);
    expect(() => seedingOrder(6)).toThrow(RangeError);
  });

  it('RUL-011 AC1: 0 and 1 qualifiers give no matches', () => {
    expect(buildBracket(qs(0))).toEqual({ mode: 'byes', size: 0, rounds: 0, matches: [], byes: [], groupClashes: 0 });
    expect(buildBracket(qs(1))).toEqual({ mode: 'byes', size: 1, rounds: 0, matches: [], byes: [], groupClashes: 0 });
  });

  it('RUL-011 AC1: 2 qualifiers are a single final', () => {
    const b = buildBracket(qs(2));
    expect(b.matches).toHaveLength(1);
    expect(b.matches[0]).toMatchObject({
      key: 'R1M1', stage: 'main', round: 1, nextMatchKey: null, nextSlot: null,
      slotA: { kind: 'seed', seed: 1 }, slotB: { kind: 'seed', seed: 2 },
    });
  });

  it('RUL-011 AC2: 3 qualifiers, seed 1 has the bye and waits in the final', () => {
    const b = buildBracket(qs(3));
    expect(b.size).toBe(4);
    expect(b.byes).toEqual([1]);
    expect(b.matches.map((m) => m.key)).toEqual(['R1M2', 'R2M1']);
    expect(b.matches[0]).toMatchObject({ slotA: { seed: 2 }, slotB: { seed: 3 }, nextMatchKey: 'R2M1', nextSlot: 'B' });
    expect(b.matches[1]).toMatchObject({ slotA: { kind: 'seed', seed: 1 }, slotB: { kind: 'winner', matchKey: 'R1M2' } });
  });

  it('RUL-011 AC2: 6 qualifiers, bracket of 8, seeds 1 and 2 have byes', () => {
    const b = buildBracket(qs(6));
    expect(b.size).toBe(8);
    expect(b.byes).toEqual([1, 2]);
    const r1 = b.matches.filter((m) => m.round === 1).map((m) => [m.slotA, m.slotB].map((s) => (s as { seed: number }).seed));
    expect(r1).toEqual([[4, 5], [3, 6]]);
    expect(b.matches).toHaveLength(6);
  });

  it('RUL-011 AC2: 10 qualifiers, bracket of 16, six byes for seeds 1-6', () => {
    const b = buildBracket(qs(10));
    expect(b.size).toBe(16);
    expect(b.rounds).toBe(4);
    expect(b.byes).toEqual([1, 2, 3, 4, 5, 6]);
    expect(b.matches.filter((m) => m.round === 1)).toHaveLength(2);
    const pairs = b.matches.filter((m) => m.round === 1).map((m) => [m.slotA, m.slotB].map((x) => (x as { seed: number }).seed));
    expect(pairs).toEqual([[8, 9], [7, 10]]);
    expect(b.matches).toHaveLength(10);
  });

  it('RUL-011 AC2: 14 qualifiers, bracket of 16, seeds 1 and 2 have the byes', () => {
    const b = buildBracket(qs(14));
    expect(b.byes).toEqual([1, 2]);
    expect(b.matches).toHaveLength(14);
  });

  it('RUL-011 AC2: exact powers of two have no byes', () => {
    for (const n of [2, 4, 8, 16, 32]) {
      const b = buildBracket(qs(n));
      expect(b.byes).toEqual([]);
      expect(b.size).toBe(n);
      expect(b.matches.filter((m) => m.round === 1)).toHaveLength(n / 2);
    }
  });

  it('RUL-011 AC1: input order does not matter; player ids ride along', () => {
    const shuffled = [...qs(5)].reverse();
    expect(buildBracket(shuffled)).toEqual(buildBracket(qs(5)));
    expect(buildBracket(qs(2)).matches[0]!.slotB).toEqual({ kind: 'seed', seed: 2, playerId: 'p2' });
  });

  it('RUL-011 AC1: rejects seeds that are not 1..n', () => {
    expect(() => buildBracket([{ seed: 1, playerId: 'a', groupId: null }, { seed: 3, playerId: 'b', groupId: null }])).toThrow(RangeError);
    expect(() => buildBracket([{ seed: 1, playerId: 'a', groupId: null }, { seed: 1, playerId: 'b', groupId: null }])).toThrow(RangeError);
    // the same player twice is refused too
    expect(() => buildBracket([{ seed: 1, playerId: 'a', groupId: null }, { seed: 2, playerId: 'a', groupId: null }])).toThrow(RangeError);
  });

  describe('RUL-011 AC1/AC2 properties for 2..40 qualifiers', () => {
    for (let n = 2; n <= 40; n++) {
      it(`n = ${n}`, () => {
        const b = noThird(buildBracket(qs(n)));
        const size = nextPowerOfTwo(n);
        expect(b.size).toBe(size);
        expect(b.rounds).toBe(Math.log2(size));

        // every seed appears once as a seed source; a single elimination has n - 1 matches
        const seeds = b.matches.flatMap((m) => [m.slotA, m.slotB]).flatMap((s) => (s.kind === 'seed' ? [s.seed] : []));
        expect([...seeds].sort((x, y) => x - y)).toEqual(Array.from({ length: n }, (_, i) => i + 1));
        expect(b.matches).toHaveLength(n - 1);

        // byes only for the top seeds, and as many as size - n
        expect(b.byes).toEqual(Array.from({ length: size - n }, (_, i) => i + 1));
        for (const m of b.matches.filter((x) => x.round === 1)) {
          expect(b.byes).not.toContain((m.slotA as { seed: number }).seed);
        }
        const r2Seeds = b.matches.filter((m) => m.round === 2).flatMap((m) => [m.slotA, m.slotB]).flatMap((s) => (s.kind === 'seed' ? [s.seed] : []));
        if (b.rounds > 1) expect(r2Seeds.sort((x, y) => x - y)).toEqual(b.byes);

        // keys unique, links consistent: each next slot is the winner of exactly that match
        expect(new Set(b.matches.map((m) => m.key)).size).toBe(b.matches.length);
        const finals = b.matches.filter((m) => m.nextMatchKey === null);
        expect(finals).toHaveLength(1);
        expect(finals[0]!.round).toBe(b.rounds);
        for (const m of b.matches) {
          if (m.nextMatchKey === null) continue;
          const next = b.matches.find((x) => x.key === m.nextMatchKey)!;
          expect(next.round).toBe(m.round + 1);
          const slot = m.nextSlot === 'A' ? next.slotA : next.slotB;
          expect(slot).toEqual({ kind: 'winner', matchKey: m.key });
        }

        // seeds 1 and 2 meet only in the final, 1-4 only from the semi-finals
        expect(meetingRound(b, 1, 2)).toBe(b.rounds);
        if (n >= 4) {
          // top half holds 1 and 4, bottom half 2 and 3: they meet in the semi-finals at the earliest
          expect(meetingRound(b, 1, 4)).toBe(b.rounds - 1);
          expect(meetingRound(b, 2, 3)).toBe(b.rounds - 1);
          for (const [x, y] of [[1, 3], [2, 4], [3, 4]] as const) {
            expect(meetingRound(b, x, y)).toBe(b.rounds);
          }
        }
      });
    }
  });
});

const seedOf = (s: SlotSource): number => (s as { seed: number }).seed;

describe('buildBracket play-in mode (RUL-011 AC3)', () => {
  it('RUL-011 AC3: previous power of two', () => {
    expect([1, 2, 3, 4, 7, 8, 9, 15, 16, 17].map(prevPowerOfTwo)).toEqual([1, 2, 2, 4, 4, 8, 8, 8, 16, 16]);
  });

  it('RUL-011 AC3: 0 and 1 qualifiers give no matches', () => {
    expect(buildBracket(qs(0), 'play_in')).toEqual({ mode: 'play_in', size: 0, rounds: 0, matches: [], byes: [], groupClashes: 0 });
    expect(buildBracket(qs(1), 'play_in')).toEqual({ mode: 'play_in', size: 1, rounds: 0, matches: [], byes: [], groupClashes: 0 });
  });

  it('RUL-011 AC3: 2 qualifiers are a single final, no preliminary round', () => {
    const b = buildBracket(qs(2), 'play_in');
    expect(b.matches.map((m) => [m.key, m.stage])).toEqual([['R1M1', 'main']]);
  });

  it('RUL-011 AC3: 3 qualifiers, seeds 2 and 3 play in for the second final slot', () => {
    const b = buildBracket(qs(3), 'play_in');
    expect(b.size).toBe(2);
    expect(b.matches[0]).toMatchObject({
      key: 'P1', stage: 'play_in', round: 0, nextMatchKey: 'R1M1', nextSlot: 'B',
      slotA: { seed: 2 }, slotB: { seed: 3 },
    });
    expect(b.matches[1]).toMatchObject({
      key: 'R1M1', slotA: { kind: 'seed', seed: 1 }, slotB: { kind: 'winner', matchKey: 'P1' },
    });
  });

  it('RUL-011 AC3: 10 qualifiers, 7v10 and 8v9 play in, then a full bracket of 8', () => {
    const b = buildBracket(qs(10), 'play_in');
    expect(b.size).toBe(8);
    expect(b.rounds).toBe(3);
    const pre = b.matches.filter((m) => m.stage === 'play_in');
    expect(pre.map((m) => [seedOf(m.slotA), seedOf(m.slotB)])).toEqual([[7, 10], [8, 9]]);
    expect(b.matches.filter((m) => m.round === 1)).toHaveLength(4);
    expect(b.matches).toHaveLength(10);
    // winners of 7v10 and 8v9 take the slots of seeds 7 and 8: 2 v 7 and 1 v 8 in the main round 1
    const r1 = b.matches.filter((m) => m.round === 1);
    expect(r1[0]).toMatchObject({ slotA: { seed: 1 }, slotB: { kind: 'winner', matchKey: 'P2' } });
    expect(r1[2]).toMatchObject({ slotA: { seed: 2 }, slotB: { kind: 'winner', matchKey: 'P1' } });
  });

  it('RUL-011 AC3: exact powers of two have no preliminary round', () => {
    for (const n of [2, 4, 8, 16, 32]) {
      const b = buildBracket(qs(n), 'play_in');
      expect(b.matches.filter((m) => m.stage === 'play_in')).toHaveLength(0);
      expect(b.matches).toEqual(buildBracket(qs(n), 'byes').matches);
    }
  });

  describe('RUL-011 AC3 properties for 2..40 qualifiers', () => {
    for (let n = 2; n <= 40; n++) {
      it(`n = ${n}`, () => {
        const b = noThird(buildBracket(qs(n), 'play_in'));
        const main = prevPowerOfTwo(n);
        const k = n - main;
        expect(b.size).toBe(main);
        expect(b.rounds).toBe(Math.log2(main));
        expect(b.byes).toEqual([]);

        const pre = b.matches.filter((m) => m.stage === 'play_in');
        expect(pre).toHaveLength(k);
        expect(pre.every((m) => m.round === 0)).toBe(true);
        // only the lowest 2k seeds play in, each once
        const played = pre.flatMap((m) => [seedOf(m.slotA), seedOf(m.slotB)]).sort((x, y) => x - y);
        expect(played).toEqual(Array.from({ length: 2 * k }, (_, i) => n - 2 * k + i + 1));

        // main bracket is full: every slot of round 1 is a seed or a play-in winner
        const r1 = b.matches.filter((m) => m.round === 1);
        expect(r1).toHaveLength(main / 2);
        const seeds = b.matches.filter((m) => m.stage === 'main').flatMap((m) => [m.slotA, m.slotB])
          .flatMap((s) => (s.kind === 'seed' ? [s.seed] : []));
        expect(seeds.sort((x, y) => x - y)).toEqual(Array.from({ length: main - k }, (_, i) => i + 1));
        expect(b.matches).toHaveLength(n - 1);

        // unique keys, consistent links
        expect(new Set(b.matches.map((m) => m.key)).size).toBe(b.matches.length);
        expect(b.matches.filter((m) => m.nextMatchKey === null)).toHaveLength(1);
        for (const m of b.matches) {
          if (m.nextMatchKey === null) continue;
          const next = b.matches.find((x) => x.key === m.nextMatchKey)!;
          expect(next.stage).toBe('main');
          expect(next.round).toBe(m.round + 1);
          expect(m.nextSlot === 'A' ? next.slotA : next.slotB).toEqual({ kind: 'winner', matchKey: m.key });
        }
        // standard seeding still holds for the main bracket
        expect(meetingRound(b, 1, 2)).toBe(b.rounds);
      });
    }
  });
});

describe('buildBracket third-place match (RUL-011 AC1)', () => {
  const modes = ['byes', 'play_in'] as const;

  it('RUL-011 AC1: 0 to 3 qualifiers have no third-place match in either mode', () => {
    for (const mode of modes) {
      for (let n = 0; n <= 3; n++) {
        expect(buildBracket(qs(n), mode).matches.some((m) => m.stage === 'third_place')).toBe(false);
      }
    }
  });

  for (const mode of modes) {
    describe(`mode ${mode}, 2..64 qualifiers`, () => {
      for (let n = 2; n <= 64; n++) {
        it(`RUL-011 AC1: n = ${n}`, () => {
          const b = buildBracket(qs(n), mode);
          const thirds = b.matches.filter((m) => m.stage === 'third_place');
          const last = b.matches[b.matches.length - 1]!;
          // the final is the last match, in the last round of the main stage, and goes nowhere
          expect(last).toMatchObject({ stage: 'main', round: b.rounds, nextMatchKey: null, nextSlot: null });
          const withLoserLinks = b.matches.filter((m) => m.loserNextMatchKey !== null);

          if (n < 4) {
            expect(thirds).toHaveLength(0);
            expect(withLoserLinks).toHaveLength(0);
            return;
          }
          expect(thirds).toHaveLength(1);
          const third = thirds[0]!;
          expect(third).toMatchObject({ key: 'T1', round: b.rounds, position: 2, nextMatchKey: null, nextSlot: null });
          expect(third.key).not.toBe(last.key);
          expect(b.matches[b.matches.length - 2]).toBe(third); // just before the final

          // exactly two loser links, from the two semi-finals, to slot A and slot B
          expect(withLoserLinks).toHaveLength(2);
          expect(withLoserLinks.map((m) => m.loserNextSlot).sort()).toEqual(['A', 'B']);
          for (const semi of withLoserLinks) {
            expect(semi).toMatchObject({ stage: 'main', round: b.rounds - 1, nextMatchKey: last.key, loserNextMatchKey: 'T1' });
            const slot = semi.loserNextSlot === 'A' ? third.slotA : third.slotB;
            expect(slot).toEqual({ kind: 'loser', matchKey: semi.key });
          }
          // the final's slots are the winners of the same two semi-finals
          expect([last.slotA, last.slotB]).toEqual(
            withLoserLinks.map((m) => ({ kind: 'winner', matchKey: m.key })),
          );
          expect(b.matches.filter((m) => m.stage === 'play_in').some((m) => m.loserNextMatchKey !== null)).toBe(false);
          expect(new Set(b.matches.map((m) => m.key)).size).toBe(b.matches.length);
        });
      }
    });
  }

  it('RUL-011 AC1: worked example, 5 groups top 2 (10 qualifiers, bracket of 16)', () => {
    const b = buildBracket(qs(10));
    expect(b.size).toBe(16);
    expect(b.matches.map((m) => m.key).slice(-4)).toEqual(['R3M1', 'R3M2', 'T1', 'R4M1']);
    const semis = b.matches.filter((m) => m.loserNextMatchKey === 'T1').map((m) => m.key);
    expect(semis).toEqual(['R3M1', 'R3M2']);
  });

  it('RUL-011 AC1: worked example, 3 groups top 2 (6 qualifiers) with the byes seeds in the semi-finals', () => {
    const b = buildBracket(qs(6));
    const semis = b.matches.filter((m) => m.loserNextMatchKey === 'T1');
    expect(semis.map((m) => m.key)).toEqual(['R2M1', 'R2M2']);
    expect(semis[0]!.slotA).toMatchObject({ kind: 'seed', seed: 1 });
    expect(semis[1]!.slotA).toMatchObject({ kind: 'seed', seed: 2 });
  });

  it('RUL-011 AC1: worked example, 7 groups top 2 (14 qualifiers; a tie for the last spot is settled by a decider, so the count stays 14)', () => {
    const b = buildBracket(qs(14));
    expect(b.size).toBe(16);
    expect(b.matches.filter((m) => m.loserNextMatchKey === 'T1')).toHaveLength(2);
  });

  it('RUL-011 AC1: 15 qualifiers fill a bracket of 16 with one bye', () => {
    const b = buildBracket(qs(15));
    expect(b.size).toBe(16);
    expect(b.byes).toEqual([1]);
    expect(b.matches.filter((m) => m.loserNextMatchKey === 'T1')).toHaveLength(2);
  });

  it('RUL-011 AC3: play-in pairs sum to a constant and winners take the slot of the better seed', () => {
    for (let n = 3; n <= 64; n++) {
      const b = buildBracket(qs(n), 'play_in');
      const pre = b.matches.filter((m) => m.stage === 'play_in');
      const order = seedingOrder(b.size);
      for (const m of pre) {
        expect(seedOf(m.slotA) + seedOf(m.slotB)).toBe(2 * b.size + 1);
        expect(seedOf(m.slotA)).toBeLessThan(seedOf(m.slotB));
        const at = order.indexOf(seedOf(m.slotA));
        expect(m.nextMatchKey).toBe(`R1M${Math.floor(at / 2) + 1}`);
        expect(m.nextSlot).toBe(at % 2 === 0 ? 'A' : 'B');
      }
    }
  });
});
