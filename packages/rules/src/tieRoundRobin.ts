/**
 * The mini round-robin decider (RUL-010 items 1, 2): Berger fixtures among the tied players, then the
 * group ranking order on those matches alone.
 */

import { bergerRounds } from './fixtures.js';
import type { FinishedMatch } from './groupTable.js';
import { playerMatchResult } from './matchResult.js';
import type { TiedPlayer } from './qualifiers.js';
import { rankGroup, type GroupPlayerStats, type RankingCriterion } from './standings.js';
import { refuse, settleBlocks, type OpenTie, type TieRefusal, type TieSettlement } from './tieDecider.js';

/** A match of the mini round-robin to schedule: pure data, no id (the scheduler gives it one). */
export interface MiniRoundRobinMatch {
  readonly stage: 'decider';
  /** 1-based round of the Berger fixtures. */
  readonly round: number;
  readonly player1Id: string;
  readonly player2Id: string;
}

const byTiedPlayer = (a: TiedPlayer, b: TiedPlayer) =>
  a.groupId < b.groupId ? -1 : a.groupId > b.groupId ? 1 : a.playerId < b.playerId ? -1 : a.playerId > b.playerId ? 1 : 0;

/**
 * The fixtures for three or more tied players: Berger rounds over the players (RUL-004), numbered in
 * group-then-player-id order so that the fixtures do not depend on the order the players are passed in.
 * That order only numbers the players; it ranks nobody. Fewer than three is refused.
 */
export function miniRoundRobinMatches(
  tie: OpenTie,
): { readonly ok: true; readonly matches: readonly MiniRoundRobinMatch[] } | TieRefusal {
  if (tie.players.length < 3) return refuse('mini_round_robin_needs_three_players');
  const numbered = [...tie.players].sort(byTiedPlayer);
  const matches: MiniRoundRobinMatch[] = [];
  bergerRounds(numbered.length).forEach((round, r) => {
    for (const [a, b] of round) {
      matches.push({ stage: 'decider', round: r + 1, player1Id: numbered[a - 1].playerId, player2Id: numbered[b - 1].playerId });
    }
  });
  return { ok: true, matches };
}

/**
 * Settles the spots from the finished matches of the mini round-robin, ranked on those matches alone
 * with the group ranking order (RUL-008; `criteria` as configured, default matches won, set difference,
 * point difference, head-to-head). A walkover counts as in RUL-014, so a withdrawn player's matches
 * (walkovers) are results like any other.
 *
 * Every fixture needs a finished result (`results_missing` otherwise); a result for other players or a
 * second result for a pair is refused. Players the ranking cannot separate stay tied: the result says
 * `stillTied` with the open spots, so that the admin can choose another decider; nothing is broken by
 * order or id.
 */
export function settleMiniRoundRobin(
  tie: OpenTie,
  results: readonly FinishedMatch[],
  criteria?: readonly RankingCriterion[],
): TieSettlement | TieRefusal {
  const planned = miniRoundRobinMatches(tie);
  if (!planned.ok) return planned;
  if (!Number.isInteger(tie.spots) || tie.spots < 0 || tie.spots > tie.players.length) return refuse('invalid_spots');

  const ids = new Set(tie.players.map((p) => p.playerId));
  const seen = new Set<string>();
  for (const m of results) {
    if (!ids.has(m.player1Id) || !ids.has(m.player2Id) || m.player1Id === m.player2Id) return refuse('result_is_for_other_players');
    const key = [m.player1Id, m.player2Id].sort().join('|');
    if (seen.has(key)) return refuse('duplicate_result');
    seen.add(key);
  }
  const finished = results.filter((m) => playerMatchResult(m, m.player1Id) !== null);
  const done = new Set(finished.map((m) => [m.player1Id, m.player2Id].sort().join('|')));
  const needed = planned.matches.map((m) => [m.player1Id, m.player2Id].sort().join('|'));
  if (needed.some((k) => !done.has(k))) return refuse('results_missing');

  const stats: GroupPlayerStats[] = tie.players.map((p) => {
    let matchesWon = 0;
    let matchesPlayed = 0;
    let setsWon = 0;
    let setsLost = 0;
    let pointsWon = 0;
    let pointsLost = 0;
    const h2h: Record<string, { matchesWon: number; matchesLost: number; setsWon: number; setsLost: number; pointsWon: number; pointsLost: number }> = {};
    for (const m of finished) {
      const r = playerMatchResult(m, p.playerId);
      if (!r) continue;
      const opponent = m.player1Id === p.playerId ? m.player2Id : m.player1Id;
      matchesPlayed++;
      if (r.won) matchesWon++;
      setsWon += r.setsFor;
      setsLost += r.setsAgainst;
      pointsWon += r.pointsFor;
      pointsLost += r.pointsAgainst;
      h2h[opponent] = {
        matchesWon: r.won ? 1 : 0,
        matchesLost: r.won ? 0 : 1,
        setsWon: r.setsFor,
        setsLost: r.setsAgainst,
        pointsWon: r.pointsFor,
        pointsLost: r.pointsAgainst,
      };
    }
    return { playerId: p.playerId, matchesWon, matchesPlayed, setsWon, setsLost, pointsWon, pointsLost, h2hAgainst: h2h };
  });

  const ranked = rankGroup(stats, criteria);
  const byId = new Map(tie.players.map((p) => [p.playerId, p]));
  const tiedWith = new Map<string, readonly string[]>();
  for (const t of ranked.tiedGroups) for (const id of t) tiedWith.set(id, t);
  const blocks: TiedPlayer[][] = [];
  const placed = new Set<string>();
  for (const id of ranked.ranking) {
    if (placed.has(id)) continue;
    const group = tiedWith.get(id) ?? [id];
    for (const g of group) placed.add(g);
    blocks.push(group.map((g) => byId.get(g) as TiedPlayer).sort(byTiedPlayer)); // a tie: this order ranks nobody
  }
  return settleBlocks(blocks, tie.spots);
}
