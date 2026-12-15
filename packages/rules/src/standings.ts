/**
 * Standings points computation rules (RUL-007).
 */

export interface StandingsPointsConfig {
  readonly winPoints?: number; // default 2
  readonly playedLossPoints?: number; // default 1
  readonly walkoverLossPoints?: number; // default 0
}

export type MatchOutcomeType = 'win' | 'played_loss' | 'walkover_loss' | 'bye' | 'draw';

/**
 * Computes standings points awarded for a match outcome (RUL-007 AC1, AC2, AC3).
 * - Win gives winPoints (default 2).
 * - Played loss (including retirement) gives playedLossPoints (default 1).
 * - Walkover loss gives walkoverLossPoints (default 0).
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
