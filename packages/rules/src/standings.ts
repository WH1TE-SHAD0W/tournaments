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

/**
 * Every ranking criterion, in the order a completed list takes (RUL-008 items 1 and 2). `standings_points` are the points of
 * RUL-007; `point_ratio` is points won divided by points lost. `matches_won` is not in item 1's order but stays a criterion
 * the admin can choose: a completed list has it last, after the ratio.
 */
export const RANKING_CRITERIA = ['standings_points', 'set_diff', 'point_diff', 'head_to_head', 'point_ratio', 'matches_won'] as const;
export type RankingCriterion = (typeof RANKING_CRITERIA)[number];

/** RUL-008 item 1: the owner's order of 2026-12-19. The admin's decision or a draw always comes after it. */
export const DEFAULT_RANKING_CRITERIA: readonly RankingCriterion[] = ['standings_points', 'set_diff', 'point_diff', 'head_to_head', 'point_ratio'];

/** The only order that could be stored before RUL-008 changed on 2026-12-19 (it was the default then). */
const EARLIER_DEFAULT: readonly RankingCriterion[] = ['matches_won', 'set_diff', 'point_diff', 'head_to_head'];

/**
 * RUL-008 item 2 Default: the full order to rank by, from the stored one. Nothing valid stored, or the earlier default, is
 * item 1's order with matches won after it; any other order is followed by the criteria it leaves out, in that same order.
 */
export function resolveRankingCriteria(stored: readonly RankingCriterion[] | null | undefined): RankingCriterion[] {
  if (!stored || stored.length === 0) return [...RANKING_CRITERIA];
  if (stored.length === EARLIER_DEFAULT.length && stored.every((c, i) => c === EARLIER_DEFAULT[i])) return [...RANKING_CRITERIA];
  const unique = [...new Set(stored)];
  return [...unique, ...RANKING_CRITERIA.filter((c) => !unique.includes(c))];
}

export interface HeadToHeadRecord {
  readonly matchesWon: number;
  readonly matchesLost: number;
  readonly setsWon: number;
  readonly setsLost: number;
  readonly pointsWon: number;
  readonly pointsLost: number;
}

export interface GroupPlayerStats {
  readonly playerId: string;
  /** RUL-007 standings points. Left out (a mini round-robin, where all play the same matches), matches won stand in for them. */
  readonly standingsPoints?: number;
  readonly matchesWon: number;
  readonly matchesPlayed: number;
  readonly setsWon: number;
  readonly setsLost: number;
  readonly pointsWon: number;
  readonly pointsLost: number;
  /** The results against each opponent, for head-to-head (RUL-008 item 3). */
  readonly h2hAgainst?: Readonly<Record<string, HeadToHeadRecord>>;
}

export interface GroupRankingResult {
  readonly ranking: readonly string[]; // ordered playerIds
  readonly tiedGroups: readonly (readonly string[])[]; // ties that criteria could not break
}

/**
 * Ranks a group of players by the configured order of criteria (RUL-008). Each criterion splits the blocks the earlier ones
 * left level; head-to-head is repeated on the players its mini-table leaves level (item 3). Never breaks a tie silently:
 * what no criterion separates is returned in `tiedGroups` (item 4), its players next to each other in input order.
 */
export function rankGroup(
  players: readonly GroupPlayerStats[],
  criteria: readonly RankingCriterion[] = DEFAULT_RANKING_CRITERIA,
): GroupRankingResult {
  let tiers: GroupPlayerStats[][] = players.length === 0 ? [] : [[...players]];
  for (const criterion of criteria) {
    tiers = tiers.flatMap((tier) => (tier.length <= 1 ? [tier] : criterion === 'head_to_head' ? splitHeadToHead(tier) : splitBy(tier, valueOf(criterion))));
  }
  const ranking: string[] = [];
  const tiedGroups: string[][] = [];
  for (const tier of tiers) {
    for (const p of tier) ranking.push(p.playerId);
    if (tier.length > 1) tiedGroups.push(tier.map((p) => p.playerId));
  }
  return { ranking, tiedGroups };
}

/** A comparable value (higher is better) of one player for a criterion other than head-to-head. */
type Value = (p: GroupPlayerStats) => Ratio;
/** An exact fraction; `den` 0 with `num` > 0 is above every finite ratio. */
interface Ratio { readonly num: number; readonly den: number }
const whole = (n: number): Ratio => ({ num: n, den: 1 });

function valueOf(criterion: Exclude<RankingCriterion, 'head_to_head'>): Value {
  switch (criterion) {
    case 'standings_points':
      return (p) => whole(p.standingsPoints ?? p.matchesWon);
    case 'matches_won':
      return (p) => whole(p.matchesWon);
    case 'set_diff':
      return (p) => whole(p.setsWon - p.setsLost);
    case 'point_diff':
      return (p) => whole(p.pointsWon - p.pointsLost);
    case 'point_ratio':
      return (p) => pointRatio(p.pointsWon, p.pointsLost);
  }
}

/** RUL-008 item 1 Default: points won / points lost; 0:0 counts as 1. */
function pointRatio(won: number, lost: number): Ratio {
  if (won === 0 && lost === 0) return whole(1);
  return { num: won, den: lost };
}

/** Compares two ratios exactly (cross-multiplied, no rounding). x:0 is above any finite ratio; between two, more won first. */
function compareRatio(a: Ratio, b: Ratio): number {
  if (a.den === 0 && b.den === 0) return Math.sign(a.num - b.num);
  if (a.den === 0) return 1;
  if (b.den === 0) return -1;
  return Math.sign(a.num * b.den - b.num * a.den);
}

/** Splits a tier into blocks of equal value, best first; players with equal value keep their input order. */
function splitBy(tier: readonly GroupPlayerStats[], value: Value): GroupPlayerStats[][] {
  const scored = tier.map((p, i) => ({ p, v: value(p), i }));
  scored.sort((x, y) => compareRatio(y.v, x.v) || x.i - y.i);
  const blocks: GroupPlayerStats[][] = [];
  let prev: Ratio | null = null;
  for (const { p, v } of scored) {
    if (prev !== null && compareRatio(prev, v) === 0) blocks[blocks.length - 1]!.push(p);
    else blocks.push([p]);
    prev = v;
  }
  return blocks;
}

/**
 * RUL-008 item 3: the mini-table of the matches among the tied players only (matches won, then set and point difference),
 * counting the matches played so far; the players it leaves level are compared again among themselves, until it separates
 * no one more.
 */
function splitHeadToHead(tier: readonly GroupPlayerStats[]): GroupPlayerStats[][] {
  const ids = new Set(tier.map((p) => p.playerId));
  const mini = (p: GroupPlayerStats) => {
    let won = 0, sets = 0, points = 0;
    for (const [opp, rec] of Object.entries(p.h2hAgainst ?? {})) {
      if (!ids.has(opp)) continue;
      won += rec.matchesWon;
      sets += rec.setsWon - rec.setsLost;
      points += rec.pointsWon - rec.pointsLost;
    }
    return { won, sets, points };
  };
  const m = new Map(tier.map((p) => [p.playerId, mini(p)]));
  let blocks: GroupPlayerStats[][] = [[...tier]];
  for (const key of ['won', 'sets', 'points'] as const) {
    blocks = blocks.flatMap((b) => (b.length <= 1 ? [b] : splitBy(b, (p) => whole(m.get(p.playerId)![key]))));
  }
  if (blocks.length === 1) return blocks;
  return blocks.flatMap((b) => (b.length <= 1 ? [b] : splitHeadToHead(b)));
}
