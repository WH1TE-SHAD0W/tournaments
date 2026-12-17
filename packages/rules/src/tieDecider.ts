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
 * Players tied for `spots` open places. This is a `lastSpotTie` of `qualifiers`
 * (`position`, `spots`, `players`); an entry of `groupTies` fits with `spots` = its `qualified`, the group
 * id on every player and no `position`.
 */
export interface OpenTie {
  readonly players: readonly TiedPlayer[];
  readonly spots: number;
  /**
   * The finishing position the players share, when they come from different groups. It decides which
   * last-placed players of larger groups are left out of the differences (RUL-009 item 2). Leave it out
   * for players of one group: nothing is left out.
   */
  readonly position?: number;
}

/** An entry of `groupTies` as an open tie: the same decider settles it (spots = the spots it has). */
export function groupTieToOpenTie(tie: GroupTie): OpenTie {
  return { players: tie.players.map((playerId) => ({ playerId, groupId: tie.groupId })), spots: tie.spots };
}

/** What is settled and what is not; the common result of every decider. */
export interface TieSettlement {
  readonly ok: true;
  /** Players who take a spot, best first. */
  readonly settled: readonly TiedPlayer[];
  /** Players still tied for the remaining spots, or null when the tie is settled. */
  readonly stillTied: { readonly players: readonly TiedPlayer[]; readonly spots: number } | null;
  /** Players who lose their claim to a spot. */
  readonly eliminated: readonly TiedPlayer[];
}

export type TieRefusal = {
  readonly ok: false;
  readonly reason:
    | 'unknown_player'
    | 'invalid_spots'
    | 'play_in_needs_two_players'
    | 'play_in_needs_one_spot'
    | 'result_has_no_winner'
    | 'result_is_for_other_players'
    | 'mini_round_robin_needs_three_players'
    | 'results_missing'
    | 'duplicate_result'
    | 'invalid_seed';
};

export const refuse = (reason: TieRefusal['reason']): TieRefusal => ({ ok: false, reason });

/** Fills the spots with the ranked blocks (best first); a block that does not fit stays tied. */
export function settleBlocks(blocks: readonly (readonly TiedPlayer[])[], spots: number): TieSettlement {
  const settled: TiedPlayer[] = [];
  const eliminated: TiedPlayer[] = [];
  let stillTied: TieSettlement['stillTied'] = null;
  let open = spots;
  for (const block of blocks) {
    if (open <= 0) {
      eliminated.push(...block);
    } else if (block.length <= open) {
      settled.push(...block);
      open -= block.length;
    } else {
      stillTied = { players: block, spots: open };
      open = 0;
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
 * - `head_to_head`: only when the tied players are of one group and have all played each other; then the
 *   matches among them count (matches won, then set and point difference, as the mini-table of RUL-008).
 *   Otherwise nothing is separated.
 * Players the criterion does not separate stay tied; nothing is broken by order or id.
 */
export function applyTieCriterion(
  tie: OpenTie,
  groups: readonly RankedGroup[],
  criterion: TieCriterion,
): TieSettlement | TieRefusal {
  if (!Number.isInteger(tie.spots) || tie.spots < 0 || tie.spots > tie.players.length) return refuse('invalid_spots');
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
    if (!sameGroup || !allPlayed || ids.length < 2) return settleBlocks([[...tie.players]], tie.spots);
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
    return settleBlocks(toBlocks([...rows].sort(cmp), cmp), tie.spots);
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
  return settleBlocks(toBlocks([...rows].sort(cmp), cmp), tie.spots);
}

/** A match to schedule for a decider: pure data, no id (the scheduler gives it one). */
export interface DeciderMatch {
  readonly stage: 'decider';
  readonly player1Id: string;
  readonly player2Id: string;
}

/**
 * The play-in match for a tie of exactly two players and one spot (RUL-010 items 1, 2). Other numbers
 * are refused with a reason. Player 1 is the first of the two as given.
 */
export function playInMatch(tie: OpenTie): { readonly ok: true; readonly match: DeciderMatch } | TieRefusal {
  if (tie.players.length !== 2) return refuse('play_in_needs_two_players');
  if (tie.spots !== 1) return refuse('play_in_needs_one_spot');
  return { ok: true, match: { stage: 'decider', player1Id: tie.players[0].playerId, player2Id: tie.players[1].playerId } };
}

/**
 * Who takes the spot, given the result of the play-in. A walkover is a result like any other; a retirement
 * awards the match to the opponent. A result without a winner, or for other players, is refused.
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
  return { ok: true, settled: [winner], stillTied: null, eliminated: [loser] };
}
