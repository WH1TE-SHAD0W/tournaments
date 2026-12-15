/**
 * Standings points computation and group ranking rules (RUL-007, RUL-008).
 */

export interface StandingsPointsConfig {
  readonly winPoints?: number; // default 2
  readonly playedLossPoints?: number; // default 1
  readonly walkoverLossPoints?: number; // default 0
}

export type MatchOutcomeType = 'win' | 'played_loss' | 'walkover_loss' | 'bye' | 'draw';

/**
 * Computes standings points awarded for a match outcome (RUL-007 AC1, AC2, AC3).
 */
export function calculateMatchPoints(
  outcome: MatchOutcomeType,
  config: StandingsPointsConfig = {}
): number {
  const win = config.winPoints ?? 2;
  const playedLoss = config.playedLossPoints ?? 1;
  const walkoverLoss = config.walkoverLossPoints ?? 0;

  switch (outcome) {
    case 'win':
      return win;
    case 'played_loss':
      return playedLoss;
    case 'walkover_loss':
      return walkoverLoss;
    case 'bye':
    case 'draw':
      return 0;
    default:
      return 0;
  }
}

export type RankingCriterion = 'matches_won' | 'set_diff' | 'point_diff' | 'head_to_head';

export interface GroupPlayerStats {
  readonly playerId: string;
  readonly matchesWon: number;
  readonly matchesPlayed: number;
  readonly setsWon: number;
  readonly setsLost: number;
  readonly pointsWon: number;
  readonly pointsLost: number;
  // Map of opponent playerId to match outcome/details between them for head-to-head
  readonly h2hAgainst?: Readonly<Record<string, {
    readonly matchesWon: number;
    readonly matchesLost: number;
    readonly setsWon: number;
    readonly setsLost: number;
    readonly pointsWon: number;
    readonly pointsLost: number;
  }>>;
}

export interface GroupRankingResult {
  readonly ranking: readonly string[]; // ordered playerIds
  readonly tiedGroups: readonly (readonly string[])[]; // ties that criteria could not break
}

/**
 * Ranks a group of players by the configured order of criteria (RUL-008).
 * Default criteria order: ['matches_won', 'set_diff', 'point_diff', 'head_to_head'].
 * Never breaks a tie silently; unresolvable ties are returned in tiedGroups.
 */
export function rankGroup(
  players: readonly GroupPlayerStats[],
  criteria: readonly RankingCriterion[] = ['matches_won', 'set_diff', 'point_diff', 'head_to_head']
): GroupRankingResult {
  if (players.length === 0) {
    return { ranking: [], tiedGroups: [] };
  }

  // Start with all players in a single tier
  let tiers: readonly (readonly GroupPlayerStats[])[] = [players];

  for (const criterion of criteria) {
    const nextTiers: GroupPlayerStats[][] = [];

    for (const tier of tiers) {
      if (tier.length <= 1) {
        nextTiers.push([...tier]);
        continue;
      }

      // Sort or group tier members by criterion
      const sorted = sortTierByCriterion(tier, criterion);
      const subGroups = groupTiesByCriterion(sorted, criterion);

      for (const sg of subGroups) {
        nextTiers.push(sg);
      }
    }

    tiers = nextTiers;
  }

  const ranking: string[] = [];
  const tiedGroups: string[][] = [];

  for (const tier of tiers) {
    if (tier.length === 1) {
      ranking.push(tier[0].playerId);
    } else {
      // Unresolved tie
      const tiedIds = tier.map(p => p.playerId);
      for (const id of tiedIds) {
        ranking.push(id);
      }
      tiedGroups.push(tiedIds);
    }
  }

  return { ranking, tiedGroups };
}

interface H2hMetrics {
  readonly matchesWon: number;
  readonly setDiff: number;
  readonly pointDiff: number;
}

function getH2hMetrics(player: GroupPlayerStats, tiedIds: Set<string>): H2hMetrics {
  let matchesWon = 0;
  let setsWon = 0;
  let setsLost = 0;
  let pointsWon = 0;
  let pointsLost = 0;

  if (player.h2hAgainst) {
    for (const [oppId, rec] of Object.entries(player.h2hAgainst)) {
      if (tiedIds.has(oppId)) {
        matchesWon += rec.matchesWon;
        setsWon += rec.setsWon;
        setsLost += rec.setsLost;
        pointsWon += rec.pointsWon;
        pointsLost += rec.pointsLost;
      }
    }
  }

  return {
    matchesWon,
    setDiff: setsWon - setsLost,
    pointDiff: pointsWon - pointsLost,
  };
}

function sortTierByCriterion(tier: readonly GroupPlayerStats[], criterion: RankingCriterion): GroupPlayerStats[] {
  const copy = [...tier];
  copy.sort((a, b) => {
    switch (criterion) {
      case 'matches_won':
        return b.matchesWon - a.matchesWon;
      case 'set_diff': {
        const diffA = a.setsWon - a.setsLost;
        const diffB = b.setsWon - b.setsLost;
        return diffB - diffA;
      }
      case 'point_diff': {
        const diffA = a.pointsWon - a.pointsLost;
        const diffB = b.pointsWon - b.pointsLost;
        return diffB - diffA;
      }
      case 'head_to_head': {
        if (tier.length === 2) {
          const h2hA = a.h2hAgainst?.[b.playerId];
          const h2hB = b.h2hAgainst?.[a.playerId];
          if (h2hA && h2hB) {
            const winsA = h2hA.matchesWon;
            const winsB = h2hB.matchesWon;
            if (winsA !== winsB) {
              return winsB - winsA;
            }
            const setDiffA = h2hA.setsWon - h2hA.setsLost;
            const setDiffB = h2hB.setsWon - h2hB.setsLost;
            if (setDiffA !== setDiffB) {
              return setDiffB - setDiffA;
            }
            const ptDiffA = h2hA.pointsWon - h2hA.pointsLost;
            const ptDiffB = h2hB.pointsWon - h2hB.pointsLost;
            return ptDiffB - ptDiffA;
          }
        } else if (tier.length > 2) {
          // RUL-008 AC3: Head-to-head between more than two tied players uses only the matches among them (mini-table matches won, then set diff, then point diff).
          const tiedIds = new Set(tier.map(p => p.playerId));
          const metricsA = getH2hMetrics(a, tiedIds);
          const metricsB = getH2hMetrics(b, tiedIds);

          if (metricsA.matchesWon !== metricsB.matchesWon) {
            return metricsB.matchesWon - metricsA.matchesWon;
          }
          if (metricsA.setDiff !== metricsB.setDiff) {
            return metricsB.setDiff - metricsA.setDiff;
          }
          if (metricsA.pointDiff !== metricsB.pointDiff) {
            return metricsB.pointDiff - metricsA.pointDiff;
          }
        }
        return 0;
      }
      default:
        return 0;
    }
  });
  return copy;
}

function groupTiesByCriterion(sorted: readonly GroupPlayerStats[], criterion: RankingCriterion): GroupPlayerStats[][] {
  const groups: GroupPlayerStats[][] = [];
  let currentGroup: GroupPlayerStats[] = [];

  for (let i = 0; i < sorted.length; i++) {
    const player = sorted[i];
    if (currentGroup.length === 0) {
      currentGroup.push(player);
    } else {
      const prev = currentGroup[currentGroup.length - 1];
      if (areEqualByCriterion(prev, player, criterion, sorted)) {
        currentGroup.push(player);
      } else {
        groups.push(currentGroup);
        currentGroup = [player];
      }
    }
  }
  if (currentGroup.length > 0) {
    groups.push(currentGroup);
  }
  return groups;
}

function areEqualByCriterion(a: GroupPlayerStats, b: GroupPlayerStats, criterion: RankingCriterion, tier: readonly GroupPlayerStats[]): boolean {
  switch (criterion) {
    case 'matches_won':
      return a.matchesWon === b.matchesWon;
    case 'set_diff':
      return (a.setsWon - a.setsLost) === (b.setsWon - b.setsLost);
    case 'point_diff':
      return (a.pointsWon - a.pointsLost) === (b.pointsWon - b.pointsLost);
    case 'head_to_head':
      if (tier.length === 2) {
        const h2hA = a.h2hAgainst?.[b.playerId];
        const h2hB = b.h2hAgainst?.[a.playerId];
        const winsA = h2hA?.matchesWon ?? 0;
        const winsB = h2hB?.matchesWon ?? 0;
        const setDiffA = (h2hA?.setsWon ?? 0) - (h2hA?.setsLost ?? 0);
        const setDiffB = (h2hB?.setsWon ?? 0) - (h2hB?.setsLost ?? 0);
        const ptDiffA = (h2hA?.pointsWon ?? 0) - (h2hA?.pointsLost ?? 0);
        const ptDiffB = (h2hB?.pointsWon ?? 0) - (h2hB?.pointsLost ?? 0);
        return winsA === winsB && setDiffA === setDiffB && ptDiffA === ptDiffB;
      } else if (tier.length > 2) {
        const tiedIds = new Set(tier.map(p => p.playerId));
        const metricsA = getH2hMetrics(a, tiedIds);
        const metricsB = getH2hMetrics(b, tiedIds);
        return metricsA.matchesWon === metricsB.matchesWon &&
               metricsA.setDiff === metricsB.setDiff &&
               metricsA.pointDiff === metricsB.pointDiff;
      }
      return true;
    default:
      return true;
  }
}
