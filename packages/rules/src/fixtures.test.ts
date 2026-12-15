import { describe, expect, it } from 'vitest';
import { bergerRounds } from './fixtures';

describe('Berger fixtures for even groups (RUL-004 AC2, AC4, AC5)', () => {
  it('RUL-004 AC2: generates correct rounds and pairs for a group of 4', () => {
    const rounds = bergerRounds(4);
    expect(rounds).toHaveLength(3);

    // Round 1: 1-4 and 2-3 (order within pair or round)
    expect(rounds[0]).toEqual([
      [1, 4],
      [2, 3],
    ]);

    // Round 2: 4-3 and 1-2
    expect(rounds[1]).toEqual([
      [4, 3],
      [1, 2],
    ]);

    // Round 3: 2-4 and 3-1
    expect(rounds[2]).toEqual([
      [2, 4],
      [3, 1],
    ]);
  });

  it('RUL-004 AC4 & AC5: generates valid Berger fixtures for group of 6 (every pair meets once, nobody plays twice in a round)', () => {
    const n = 6;
    const rounds = bergerRounds(n);
    expect(rounds).toHaveLength(n - 1); // 5 rounds

    const allPairs = new Set<string>();

    rounds.forEach((round, rIndex) => {
      const playersInRound = new Set<number>();
      expect(round).toHaveLength(n / 2); // 3 matches per round

      round.forEach(([p1, p2]) => {
        expect(p1).toBeGreaterThanOrEqual(1);
        expect(p1).toBeLessThanOrEqual(n);
        expect(p2).toBeGreaterThanOrEqual(1);
        expect(p2).toBeLessThanOrEqual(n);
        expect(p1).not.toBe(p2);

        // Nobody plays twice in a round
        expect(playersInRound.has(p1)).toBe(false);
        expect(playersInRound.has(p2)).toBe(false);
        playersInRound.add(p1);
        playersInRound.add(p2);

        // Canonical pair string to check every pair meets exactly once
        const canonical = p1 < p2 ? `${p1}-${p2}` : `${p2}-${p1}`;
        expect(allPairs.has(canonical)).toBe(false);
        allPairs.add(canonical);
      });

      expect(playersInRound.size).toBe(n);
      expect(rIndex).toBeGreaterThanOrEqual(0);
    });

    // Total unique pairs for n players = n * (n - 1) / 2 = 6 * 5 / 2 = 15
    expect(allPairs.size).toBe(15);
  });
});
