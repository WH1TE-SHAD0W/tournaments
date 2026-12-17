/**
 * Settling a tie for a qualifying spot (RUL-010): the division's own criterion first (item 4), then the
 * decider the admin picks, here the play-in match (items 1 and 2). Every step returns the same shape,
 * `TieSettlement`, so the mini round-robin and the random draw can be handled alike.
 */

import type { FinishedMatch } from './groupTable.js';
import { playerMatchResult } from './matchResult.js';
import { crossGroupTally, type GroupTie, type RankedGroup, type TiedPlayer } from './qualifiers.js';

/** The division's tie-break criterion (`tie_decider` of the division): head-to-head is the default. */
export type TieCriterion = 'head_to_head' | 'sets_diff' | 'points_diff';

/**
 * Players tied for `spots` places. This is a `lastSpotTie` of `qualifiers` (`position`, `spots`,
 * `players`), or a `groupTie` through `groupTieToOpenTie`. When `spots` is neither 0 nor the number of
 * players the tie decides who qualifies; when it is 0 or all of them it decides only their order
 * (the seeds, or who is left out first).
 */
export interface OpenTie {
  readonly players: readonly TiedPlayer[];
  readonly spots: number;
  /**
   * The finishing position the players share. Needed when they come from different groups: it decides
   * which last-placed players of larger groups are left out of the differences (RUL-009 item 2).
   */
  readonly position?: number;
}

/** An entry of `groupTies` as an open tie: the places its provisional order gave it are its spots. */
export function groupTieToOpenTie(tie: GroupTie): OpenTie {
  return { players: tie.players.map((playerId) => ({ playerId, groupId: tie.groupId })), spots: tie.qualified };
}

/**
 * Players who are level: no criterion put one above another. Their order in the list is by group and
 * player id so that the output is stable; it ranks nobody.
 */
export type LevelPlayers = readonly TiedPlayer[];

/**
 * What is settled and what is not; the common result of every decider. Players are grouped in ranks:
 * one rank holds players who are level, so a level pair is never listed as if one was above the other.
 */
export interface TieSettlement {
  readonly ok: true;
  /** Ranks that fit in the spots, best first. A rank with several players is level: their order is open. */
  readonly settled: readonly LevelPlayers[];
  /** Level players who do not all fit in the remaining spots: they still compete for `spots`. */
  readonly stillTied: {
    readonly players: LevelPlayers;
    readonly spots: number;
    /** The tie's `position`, kept so that it can go to the next decider. */
    readonly position?: number;
  } | null;
  /** Ranks that did not get a spot, best first (level players share a rank). */
  readonly eliminated: readonly LevelPlayers[];
}

export type TieRefusal = {
  readonly ok: false;
  readonly reason:
    | 'empty_tie'
    | 'duplicate_player'
    | 'position_required'
    | 'unknown_player'
    | 'invalid_spots'
    | 'play_in_needs_two_players'
    | 'result_has_no_winner'
    | 'result_is_for_other_players'
    | 'mini_round_robin_needs_three_players'
    | 'results_missing'
    | 'duplicate_result'
    | 'invalid_seed';
};

export const refuse = (reason: TieRefusal['reason']): TieRefusal => ({ ok: false, reason });

const byTiedPlayer = (a: TiedPlayer, b: TiedPlayer) =>
  a.groupId < b.groupId ? -1 : a.groupId > b.groupId ? 1 : a.playerId < b.playerId ? -1 : a.playerId > b.playerId ? 1 : 0;

/** The checks every decider shares: a tie has players, each once, and a whole number of spots. */
export function checkTie(tie: OpenTie): TieRefusal | null {
  if (tie.players.length === 0) return refuse('empty_tie');
  if (new Set(tie.players.map((p) => `${p.groupId}\u0000${p.playerId}`)).size !== tie.players.length) return refuse('duplicate_player');
  if (!Number.isInteger(tie.spots) || tie.spots < 0 || tie.spots > tie.players.length) return refuse('invalid_spots');
  return null;
}

/**
 * Fills the spots with ranked blocks of level players (best first). A block that fits is settled as one
 * rank; a block that does not fit stays tied; the rest are eliminated. Level players are never put in an
 * order.
 */
export function settleBlocks(blocks: readonly LevelPlayers[], tie: OpenTie): TieSettlement {
  const settled: LevelPlayers[] = [];
  const eliminated: LevelPlayers[] = [];
  let stillTied: TieSettlement['stillTied'] = null;
  let open = tie.spots;
  for (const raw of blocks) {
    const block = [...raw].sort(byTiedPlayer); // stable output only; ranks nobody
    if (stillTied !== null || open <= 0) {
      eliminated.push(block);
    } else if (block.length <= open) {
      settled.push(block);
      open -= block.length;
    } else {
      stillTied = tie.position === undefined ? { players: block, spots: open } : { players: block, spots: open, position: tie.position };
    }
  }
  return { ok: true, settled, stillTied, eliminated };
}

/** Groups a best-first list into blocks of players equal under `cmp` (0 means equal). */
function toBlocks<T extends { readonly player: TiedPlayer }>(sorted: readonly T[], cmp: (a: T, b: T) => number): TiedPlayer[][] {
  const blocks: { first: T; players: TiedPlayer[] }[] = [];
  for (const item of sorted) {
    const last = blocks[blocks.length - 1];
    if (last && cmp(last.first, item) === 0) last.players.push(item.player);
    else blocks.push({ first: item, players: [item.player] });
  }
  return blocks.map((b) => b.players);
}

/**
 * Tries the division's criterion on a tie (RUL-010 item 4) and returns who is settled and who stays tied.
 * - `sets_diff` and `points_diff`: the difference counted as in RUL-009 item 2 (results against the
 *   last-placed players of larger groups are left out).
 * - `head_to_head`: only when the tied players are of one group and have all played each other (a match
 *   with a winner counts, a walkover too); then the matches among them count (matches won, then set
 *   and point difference, as the mini-table of RUL-008). Otherwise nothing is separated.
 * Players the criterion does not separate stay level; nothing is broken by order or id. Players of
 * different groups need `position`.
 */
export function applyTieCriterion(
  tie: OpenTie,
  groups: readonly RankedGroup[],
  criterion: TieCriterion,
): TieSettlement | TieRefusal {
  const invalid = checkTie(tie);
  if (invalid) return invalid;
  if (new Set(tie.players.map((p) => p.groupId)).size > 1 && tie.position === undefined) return refuse('position_required');
  const byGroup = new Map(groups.map((g) => [g.groupId, g]));
  const members = tie.players.map((player) => ({ player, group: byGroup.get(player.groupId) }));
  if (members.some((m) => !m.group || !m.group.ranking.includes(m.player.playerId))) return refuse('unknown_player');

  if (criterion === 'head_to_head') {
    const home = members[0].group as RankedGroup;
    const sameGroup = members.every((m) => m.group === home);
    const ids = tie.players.map((p) => p.playerId);
    const mutual = home.matches.filter((m) => ids.includes(m.player1Id) && ids.includes(m.player2Id));
    const allPlayed = ids.every((a) =>
      ids.every((b) => a === b || mutual.some((m) => playerMatchResult(m, a) && (m.player1Id === b || m.player2Id === b))),
    );
    if (!sameGroup || !allPlayed || ids.length < 2) return settleBlocks([tie.players], tie);
    const rows = members.map(({ player }) => {
      let won = 0;
      let sets = 0;
      let points = 0;
      for (const m of mutual) {
        const r = playerMatchResult(m, player.playerId);
        if (!r) continue;
        if (r.won) won++;
        sets += r.setsFor - r.setsAgainst;
        points += r.pointsFor - r.pointsAgainst;
      }
      return { player, won, sets, points };
    });
    const cmp = (a: (typeof rows)[number], b: (typeof rows)[number]) => b.won - a.won || b.sets - a.sets || b.points - a.points;
    return settleBlocks(toBlocks([...rows].sort(cmp), cmp), tie);
  }

  const smallest =
    tie.position === undefined
      ? Infinity
      : groups.filter((g) => g.ranking.length >= (tie.position as number)).reduce((m, g) => Math.min(m, g.ranking.length), Infinity);
  const rows = members.map(({ player, group }) => {
    const g = group as RankedGroup;
    const t = crossGroupTally(player.playerId, g.matches, new Set(g.ranking.slice(smallest)));
    return { player, value: criterion === 'sets_diff' ? t.setDiff : t.pointDiff };
  });
  const cmp = (a: (typeof rows)[number], b: (typeof rows)[number]) => b.value - a.value;
  return settleBlocks(toBlocks([...rows].sort(cmp), cmp), tie);
}

/** A match to schedule for a decider: pure data, no id (the scheduler gives it one). */
export interface DeciderMatch {
  readonly stage: 'decider';
  readonly player1Id: string;
  readonly player2Id: string;
}

/**
 * The play-in match for a tie of exactly two players (RUL-010 items 1, 2). With one spot it decides who
 * takes it; with none or two it decides only their order. Other numbers of players are refused.
 * Player 1 is the first of the two in group-then-id order, so the match does not depend on how the tie
 * was passed in.
 */
export function playInMatch(tie: OpenTie): { readonly ok: true; readonly match: DeciderMatch } | TieRefusal {
  const invalid = checkTie(tie);
  if (invalid) return invalid;
  if (tie.players.length !== 2) return refuse('play_in_needs_two_players');
  const [a, b] = [...tie.players].sort(byTiedPlayer);
  return { ok: true, match: { stage: 'decider', player1Id: a.playerId, player2Id: b.playerId } };
}

/**
 * Who takes the spot, or how the two rank, given the result of the play-in. A walkover is a result like
 * any other; a retirement awards the match to the opponent. A result without a winner, or for other
 * players, is refused. The winner ranks above the loser; the spots decide which of them is settled.
 */
export function settlePlayIn(tie: OpenTie, result: FinishedMatch): TieSettlement | TieRefusal {
  const planned = playInMatch(tie);
  if (!planned.ok) return planned;
  const [a, b] = tie.players;
  const pair = [result.player1Id, result.player2Id];
  if (!pair.includes(a.playerId) || !pair.includes(b.playerId) || result.player1Id === result.player2Id) {
    return refuse('result_is_for_other_players');
  }
  if (result.winnerId !== a.playerId && result.winnerId !== b.playerId) return refuse('result_has_no_winner');
  const winner = result.winnerId === a.playerId ? a : b;
  const loser = winner === a ? b : a;
  return settleBlocks([[winner], [loser]], tie);
}
