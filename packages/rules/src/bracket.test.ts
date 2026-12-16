import { describe, expect, it } from 'vitest';
import { buildBracket, nextPowerOfTwo, seedingOrder, type Bracket, type SlotSource } from './bracket';

const qs = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ seed: i + 1, playerId: `p${i + 1}` }));

/** Seeds that meet in a given match, following winners down to the seeds that can reach each slot. */
function reachable(b: Bracket, src: SlotSource): number[] {
  if (src.kind === 'seed') return [src.seed];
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
    expect(buildBracket(qs(0))).toEqual({ size: 0, rounds: 0, matches: [], byes: [] });
    expect(buildBracket(qs(1))).toEqual({ size: 1, rounds: 0, matches: [], byes: [] });
  });

  it('RUL-011 AC1: 2 qualifiers are a single final', () => {
    const b = buildBracket(qs(2));
    expect(b.matches).toHaveLength(1);
    expect(b.matches[0]).toMatchObject({
      key: 'R1M1', round: 1, nextMatchKey: null, nextSlot: null,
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
    expect(b.matches).toHaveLength(5);
  });

  it('RUL-011 AC2: 10 qualifiers, bracket of 16, six byes for seeds 1-6', () => {
    const b = buildBracket(qs(10));
    expect(b.size).toBe(16);
    expect(b.rounds).toBe(4);
    expect(b.byes).toEqual([1, 2, 3, 4, 5, 6]);
    expect(b.matches.filter((m) => m.round === 1)).toHaveLength(2);
    const pairs = b.matches.filter((m) => m.round === 1).map((m) => [m.slotA, m.slotB].map((x) => (x as { seed: number }).seed));
    expect(pairs).toEqual([[8, 9], [7, 10]]);
    expect(b.matches).toHaveLength(9);
  });

  it('RUL-011 AC2: 14 qualifiers, bracket of 16, seeds 1 and 2 have the byes', () => {
    const b = buildBracket(qs(14));
    expect(b.byes).toEqual([1, 2]);
    expect(b.matches).toHaveLength(13);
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
    expect(() => buildBracket([{ seed: 1, playerId: 'a' }, { seed: 3, playerId: 'b' }])).toThrow(RangeError);
    expect(() => buildBracket([{ seed: 1, playerId: 'a' }, { seed: 1, playerId: 'b' }])).toThrow(RangeError);
  });

  describe('RUL-011 AC1/AC2 properties for 2..40 qualifiers', () => {
    for (let n = 2; n <= 40; n++) {
      it(`n = ${n}`, () => {
        const b = buildBracket(qs(n));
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
