/**
 * Master match order computation across started divisions and groups (RUL-012 AC1).
 */

import { MatchPair, Round } from './fixtures.js';

export interface GroupFixtures {
  readonly divisionId: string;
  readonly groupId: string;
  readonly rounds: readonly Round[];
}

export interface ScheduledMatch {
  readonly divisionId: string;
  readonly groupId: string;
  readonly roundIndex: number;
  readonly matchIndex: number;
  readonly player1: number;
  readonly player2: number;
}

/**
 * Builds the master match order across started divisions and groups (RUL-012 AC1).
 * - Round 1 of every group, then round 2, etc., in Berger order within each round.
 */
export function masterMatchOrder(groupFixtures: readonly GroupFixtures[]): readonly ScheduledMatch[] {
  // Find the maximum number of rounds across all groups
  let maxRounds = 0;
  for (const gf of groupFixtures) {
    if (gf.rounds.length > maxRounds) {
      maxRounds = gf.rounds.length;
    }
  }

  const master: ScheduledMatch[] = [];

  for (let r = 0; r < maxRounds; r++) {
    for (const gf of groupFixtures) {
      const round = gf.rounds[r];
      if (round) {
        round.forEach((pair: MatchPair, mIdx: number) => {
          master.push({
            divisionId: gf.divisionId,
            groupId: gf.groupId,
            roundIndex: r,
            matchIndex: mIdx,
            player1: pair[0],
            player2: pair[1],
          });
        });
      }
    }
  }

  return master;
}
