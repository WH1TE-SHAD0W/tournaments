import { describe, expect, it } from 'vitest';
import { bergerRounds } from './fixtures';

describe('Berger fixtures for even and odd groups (RUL-004 AC1, AC2, AC3, AC4, AC5)', () => {
  it('RUL-004 AC2: generates correct rounds and pairs for a group of 4', () => {
    const rounds = bergerRounds(4);
    expect(rounds).toHaveLength(3);

    expect(rounds[0]).toEqual([
      [1, 4],
      [2, 3],
    ]);

    expect(rounds[1]).toEqual([
      [4, 3],
      [1, 2],
    ]);

    expect(rounds[2]).toEqual([
      [2, 4],
      [3, 1],
    ]);
  });

  it('RUL-004 AC1 & AC3: odd group of 3 uses dummy player 4; match against dummy is a bye. Group of 3 is 2-3 / 1-2 / 3-1', () => {
    const rounds = bergerRounds(3);
    expect(rounds).toHaveLength(3);

    // Round 1: dummy 4 plays player 1 (bye for player 1), match is 2-3
    expect(rounds[0]).toEqual([[2, 3]]);

    // Round 2: dummy 4 plays player 3 (bye for player 3), match is 1-2
    expect(rounds[1]).toEqual([[1, 2]]);

    // Round 3: dummy 4 plays player 2 (bye for player 2), match is 3-1 (or 1-3)
    // Checking that 3-1 / 1-3 is present
    expect(rounds[2]).toHaveLength(1);
    const [p1, p2] = rounds[2][0];
    expect(new Set([p1, p2])).toEqual(new Set([1, 3]));
  });

  it('RUL-004 AC4: generates valid Berger properties for every group size from 3 to 6 (every pair meets once, nobody plays twice in a round, odd groups have one bye per player)', () => {
    for (let n = 3; n <= 6; n++) {
      const rounds = bergerRounds(n);
      expect(rounds).toHaveLength(n % 2 === 0 ? n - 1 : n);

      const allPairs = new Set<string>();
      const playerByeCounts = new Map<number, number>();
      for (let i = 1; i <= n; i++) {
        playerByeCounts.set(i, 0);
      }

      const playerRoundCounts = new Map<number, number>();
      for (let i = 1; i <= n; i++) {
        playerRoundCounts.set(i, 0);
      }

      rounds.forEach((round) => {
        const playersInRound = new Set<number>();
        expect(round).toHaveLength(Math.floor(n / 2));

        round.forEach(([p1, p2]) => {
          expect(p1).toBeGreaterThanOrEqual(1);
          expect(p1).toBeLessThanOrEqual(n);
          expect(p2).toBeGreaterThanOrEqual(1);
          expect(p2).toBeLessThanOrEqual(n);
          expect(p1).not.toBe(p2);

          expect(playersInRound.has(p1)).toBe(false);
          expect(playersInRound.has(p2)).toBe(false);
          playersInRound.add(p1);
          playersInRound.add(p2);

          playerRoundCounts.set(p1, (playerRoundCounts.get(p1) || 0) + 1);
          playerRoundCounts.set(p2, (playerRoundCounts.get(p2) || 0) + 1);

          const canonical = p1 < p2 ? `${p1}-${p2}` : `${p2}-${p1}`;
          expect(allPairs.has(canonical)).toBe(false);
          allPairs.add(canonical);
        });

        if (n % 2 !== 0) {
          const restingPlayers = [];
          for (let i = 1; i <= n; i++) {
            if (!playersInRound.has(i)) {
              restingPlayers.push(i);
            }
          }
          expect(restingPlayers).toHaveLength(1);
          const restedPlayer = restingPlayers[0];
          playerByeCounts.set(restedPlayer, (playerByeCounts.get(restedPlayer) || 0) + 1);
        }
      });

      const expectedPairs = (n * (n - 1)) / 2;
      expect(allPairs.size).toBe(expectedPairs);

      if (n % 2 !== 0) {
        for (let i = 1; i <= n; i++) {
          expect(playerByeCounts.get(i)).toBe(1);
        }
      }
    }
  });
});
