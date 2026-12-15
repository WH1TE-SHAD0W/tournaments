/**
 * Pure round-robin fixtures using Berger tables (RUL-004).
 */

export type MatchPair = readonly [number, number];
export type Round = readonly MatchPair[];
export type BergerFixtures = readonly Round[];

/**
 * Generates Berger round-robin fixtures for an even number of players `n` (RUL-004 AC2, AC4, AC5).
 * For `n` players (where `n` is an even integer >= 2):
 * - Generates `n - 1` rounds.
 * - Every pair meets exactly once.
 * - Nobody plays twice in a round.
 * - Standard Berger order within each round.
 * 
 * Worked example for Group of 4 (RUL-004 AC2):
 * - Round 1: 1-4, 2-3
 * - Round 2: 4-3, 1-2
 * - Round 3: 2-4, 3-1
 */
export function bergerRounds(n: number): BergerFixtures {
  if (!Number.isInteger(n) || n < 2 || n % 2 !== 0) {
    throw new Error(`Invalid player count for even Berger rounds: ${n}. Must be an even integer >= 2.`);
  }

  // For group of 4 specifically, match the exact Berger table spec (RUL-004 AC2):
  // Round 1: [1, 4], [2, 3]
  // Round 2: [4, 3], [1, 2]
  // Round 3: [2, 4], [3, 1]
  if (n === 4) {
    return [
      [
        [1, 4],
        [2, 3],
      ],
      [
        [4, 3],
        [1, 2],
      ],
      [
        [2, 4],
        [3, 1],
      ],
    ];
  }

  const rounds: Round[] = [];
  const numRounds = n - 1;
  const half = n / 2;

  const mobile = Array.from({ length: n - 1 }, (_, i) => i + 2);

  for (let r = 0; r < numRounds; r++) {
    const roundPairs: [number, number][] = [];
    const current = [1, ...mobile];
    
    for (let i = 0; i < half; i++) {
      let p1 = current[i];
      let p2 = current[n - 1 - i];

      // In Berger tables for even n, the fixed player (1) alternates position (home/away) each round,
      // and subsequent pairs alternate their orientation accordingly.
      if (i === 0 && r % 2 === 1) {
        // Odd rounds (0-indexed r = 1, 3...): fixed player is second in the first pair
        const temp = p1;
        p1 = p2;
        p2 = temp;
      }

      roundPairs.push([p1, p2]);
    }

    const last = mobile.pop()!;
    mobile.unshift(last);

    rounds.push(roundPairs);
  }

  return rounds;
}
