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
 * The ranking criteria in their default order (RUL-008 item 1, the owner's revised order of 2026-12-19): win percentage
 * (matches won / matches played), head-to-head, set difference, point difference. The admin's decision or a draw is not
 * one of them: it always comes after.
 */
export const RANKING_CRITERIA = ['win_pct', 'head_to_head', 'set_diff', 'point_diff'] as const;
export type RankingCriterion = (typeof RANKING_CRITERIA)[number];

/** RUL-008 item 1: the default order. */
export const DEFAULT_RANKING_CRITERIA: readonly RankingCriterion[] = RANKING_CRITERIA;

/** A criterion name an order stored before 2026-12-19 can hold: "matches won", read as win percentage (RUL-008 item 2). */
export const STORED_RANKING_CRITERIA = [...RANKING_CRITERIA, 'matches_won'] as const;
export type StoredRankingCriterion = (typeof STORED_RANKING_CRITERIA)[number];

/** The default list before 2026-12-19, the only order stored without the admin moving anything. */
const EARLIER_DEFAULT: readonly StoredRankingCriterion[] = ['matches_won', 'set_diff', 'point_diff', 'head_to_head'];

/**
 * RUL-008 item 2 Default: the full order to rank by, from the stored one. The earlier default list is read as today's
 * default; "matches won" is read as win percentage; a stored order that leaves out criteria is followed by them in the
 * default order. Nothing stored is the default.
 */
export function resolveRankingCriteria(stored: readonly StoredRankingCriterion[] | null | undefined): RankingCriterion[] {
  const list = stored ?? [];
  if (list.length === EARLIER_DEFAULT.length && list.every((c, i) => c === EARLIER_DEFAULT[i])) return [...RANKING_CRITERIA];
  const unique = [...new Set(list.map((c): RankingCriterion => (c === 'matches_won' ? 'win_pct' : c)))];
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

/** An exact fraction with a positive denominator, compared without rounding (higher is better). */
interface Fraction { readonly num: number; readonly den: number }
const whole = (n: number): Fraction => ({ num: n, den: 1 });
const compare = (a: Fraction, b: Fraction): number => Math.sign(a.num * b.den - b.num * a.den);

/** A comparable value of one player for a criterion other than head-to-head. */
type Value = (p: GroupPlayerStats) => Fraction;

function valueOf(criterion: Exclude<RankingCriterion, 'head_to_head'>): Value {
  switch (criterion) {
    case 'win_pct':
      // RUL-008 item 1 Default: matches won / matches played (a walkover is played by both); no counted match is 0%.
      return (p) => (p.matchesPlayed > 0 ? { num: p.matchesWon, den: p.matchesPlayed } : whole(0));
    case 'set_diff':
      return (p) => whole(p.setsWon - p.setsLost);
    case 'point_diff':
      return (p) => whole(p.pointsWon - p.pointsLost);
  }
}

/** Splits a tier into blocks of equal value, best first; players with equal value keep their input order. */
function splitBy(tier: readonly GroupPlayerStats[], value: Value): GroupPlayerStats[][] {
  const scored = tier.map((p, i) => ({ p, v: value(p), i }));
  scored.sort((x, y) => compare(y.v, x.v) || x.i - y.i);
  const blocks: GroupPlayerStats[][] = [];
  let prev: Fraction | null = null;
  for (const { p, v } of scored) {
    if (prev !== null && compare(prev, v) === 0) blocks[blocks.length - 1]!.push(p);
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
