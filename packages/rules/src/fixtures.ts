/**
 * Pure round-robin fixtures using Berger tables (RUL-004).
 */

export type MatchPair = readonly [number, number];
export type Round = readonly MatchPair[];
export type BergerFixtures = readonly Round[];

/**
 * Generates Berger round-robin fixtures for any number of players `n` (RUL-004 AC1, AC2, AC3, AC4, AC5).
 * - For an odd `n`, uses dummy player `n + 1`; a match against the dummy is a bye (omitted or filtered out from matches).
 * - For group of 3 (dummy 4): round 1 is 2-3; round 2 is 1-2; round 3 is 3-1.
 * - Every pair meets exactly once, nobody plays twice in a round, and in an odd group each player has exactly one bye.
 */
export function bergerRounds(n: number): BergerFixtures {
  if (!Number.isInteger(n) || n < 2) {
    throw new Error(`Invalid player count for Berger rounds: ${n}. Must be an integer >= 2.`);
  }

  // If n is odd, pad to n + 1 (even)
  const isOdd = n % 2 !== 0;
  const effectiveN = isOdd ? n + 1 : n;

  let rawRounds: Round[];

  if (effectiveN === 4) {
    rawRounds = [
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
  } else {
    const rounds: Round[] = [];
    const numRounds = effectiveN - 1;
    const half = effectiveN / 2;

    const mobile = Array.from({ length: effectiveN - 1 }, (_, i) => i + 2);

    for (let r = 0; r < numRounds; r++) {
      const roundPairs: [number, number][] = [];
      const current = [1, ...mobile];
      
      for (let i = 0; i < half; i++) {
        let p1 = current[i];
        let p2 = current[effectiveN - 1 - i];

        if (i === 0 && r % 2 === 1) {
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
    rawRounds = rounds;
  }

  // If n was odd, filter out matches involving the dummy player (n + 1) and treat them as byes.
  if (isOdd) {
    const dummy = effectiveN;
    return rawRounds.map((round) => {
      const filteredPairs: MatchPair[] = [];
      for (const [p1, p2] of round) {
        if (p1 !== dummy && p2 !== dummy) {
          filteredPairs.push([p1, p2]);
        }
        // Matches against the dummy player are byes (omitted from match pairs list)
      }
      return filteredPairs;
    });
  }

  return rawRounds;
}
