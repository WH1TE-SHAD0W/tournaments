import { describe, expect, it } from 'vitest';
import { nextPowerOfTwo, prevPowerOfTwo, type BracketMode } from './bracket';
import { compareModes, type MatchCount } from './bracketCompare';

const qs = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ seed: i + 1, playerId: `p${i + 1}`, groupId: null }));

/** Counts by a separate rule, from n alone: who has a bye or plays in, and how deep the bracket is. */
function expected(n: number, mode: BracketMode, seed: number): MatchCount {
  if (n < 2) return { fewest: 0, most: 0 };
  const size = mode === 'byes' ? nextPowerOfTwo(n) : prevPowerOfTwo(n);
  const rounds = Math.log2(size);
  const playsIn = mode === 'play_in' && seed > size - (n - size);
  const hasBye = mode === 'byes' && seed <= size - n;
  const firstRound = playsIn ? 0 : hasBye ? 2 : 1;
  const hasThird = n >= 4;
  return {
    fewest: 1 + (hasThird && firstRound === rounds - 1 ? 1 : 0),
    most: rounds - firstRound + 1,
  };
}

const countsOf = (n: number, mode: BracketMode) => compareModes(qs(n)).players.map((p) => p.counts[mode]);

describe('compareModes (RUL-011 AC4)', () => {
  it('RUL-011 AC4: 10 qualifiers: seeds 1-6 play at most 3 matches, seeds 7-10 at most 4, in both modes', () => {
    for (const mode of ['byes', 'play_in'] as const) {
      const most = countsOf(10, mode).map((c) => c.most);
      expect(most).toEqual([3, 3, 3, 3, 3, 3, 4, 4, 4, 4]);
      expect(countsOf(10, mode).every((c) => c.fewest === 1)).toBe(true);
    }
  });

  it('RUL-011 AC4: 6 qualifiers: seeds 1-2 at most 2 matches, seeds 3-6 at most 3', () => {
    for (const mode of ['byes', 'play_in'] as const) {
      expect(countsOf(6, mode).map((c) => c.most)).toEqual([2, 2, 3, 3, 3, 3]);
    }
  });

  it('RUL-011 AC4: 5 qualifiers: the third-place match counts for semi-final losers, and both modes give the same counts', () => {
    // byes: bracket of 8, seeds 1-3 start in a semi-final (a loser plays the third-place match)
    expect(countsOf(5, 'byes')).toEqual([
      { fewest: 2, most: 2 }, { fewest: 2, most: 2 }, { fewest: 2, most: 2 },
      { fewest: 1, most: 3 }, { fewest: 1, most: 3 },
    ]);
    // play-in: bracket of 4, seeds 4 and 5 play in, seeds 1-3 start in a semi-final
    expect(countsOf(5, 'play_in')).toEqual([
      { fewest: 2, most: 2 }, { fewest: 2, most: 2 }, { fewest: 2, most: 2 },
      { fewest: 1, most: 3 }, { fewest: 1, most: 3 },
    ]);
  });

  it('RUL-011 AC4: both modes give equal counts for every n from 0 to 64', () => {
    for (let n = 0; n <= 64; n++) {
      for (const p of compareModes(qs(n)).players) expect(p.counts.byes).toEqual(p.counts.play_in);
    }
  });

  it('RUL-011 AC4: 2 and 3 qualifiers have no third-place match', () => {
    expect(countsOf(2, 'byes')).toEqual([{ fewest: 1, most: 1 }, { fewest: 1, most: 1 }]);
    expect(countsOf(3, 'byes')).toEqual([{ fewest: 1, most: 1 }, { fewest: 1, most: 2 }, { fewest: 1, most: 2 }]);
    expect(countsOf(3, 'play_in')).toEqual([{ fewest: 1, most: 1 }, { fewest: 1, most: 2 }, { fewest: 1, most: 2 }]);
  });

  it('RUL-011 AC4: 4 qualifiers: every first match is a semi-final, so everybody plays 2 to 2', () => {
    expect(countsOf(4, 'byes')).toEqual(Array(4).fill({ fewest: 2, most: 2 }));
  });

  it('RUL-011 AC4: fewer than 2 qualifiers play nothing', () => {
    expect(compareModes(qs(0))).toEqual({ players: [], sameBracket: true });
    expect(compareModes(qs(1)).players[0]!.counts).toEqual({
      byes: { fewest: 0, most: 0 },
      play_in: { fewest: 0, most: 0 },
    });
  });

  it('RUL-011 AC4: a power of two builds the same bracket in both modes', () => {
    for (const n of [2, 4, 8, 16, 64]) {
      const r = compareModes(qs(n));
      expect(r.sameBracket).toBe(true);
      expect(r.players.every((p) => p.counts.byes.most === Math.log2(n) && p.counts.byes.most === p.counts.play_in.most)).toBe(true);
    }
    for (const n of [3, 5, 6, 10, 63]) expect(compareModes(qs(n)).sameBracket).toBe(false);
  });

  describe('RUL-011 AC4: counts equal a separate rule', () => {
    for (let n = 0; n <= 64; n++) {
      it(`n = ${n}`, () => {
        const r = compareModes(qs(n));
        expect(r.players.map((p) => p.seed)).toEqual(Array.from({ length: n }, (_, i) => i + 1));
        for (const p of r.players) {
          for (const mode of ['byes', 'play_in'] as const) {
            expect(p.counts[mode]).toEqual(expected(n, mode, p.seed));
            expect(p.counts[mode].fewest).toBeLessThanOrEqual(p.counts[mode].most);
          }
        }
      });
    }
  });

  it('RUL-011 AC4: group-mate separation does not change the counts', () => {
    for (const n of [5, 6, 10, 11, 14]) {
      const grouped = qs(n).map((q) => ({ ...q, groupId: q.seed % 3 === 0 ? 'A' : 'B' }));
      expect(compareModes(grouped).players.map((p) => p.counts)).toEqual(compareModes(qs(n)).players.map((p) => p.counts));
    }
  });

  it('RUL-011 AC4: the input order does not matter', () => {
    expect(compareModes([...qs(7)].reverse())).toEqual(compareModes(qs(7)));
  });
});
