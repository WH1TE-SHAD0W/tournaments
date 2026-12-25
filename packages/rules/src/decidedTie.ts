/**
 * The result of a finished decider for the players who are still in the tie (RUL-010 item 2: the result stands when one
 * of its players withdraws or gets a club mark).
 */

import type { TiedPlayer } from './qualifiers.js';
import type { LevelPlayers, OpenTie, TieRefusal, TieSettlement } from './tieDecider.js';
import { checkTie, refuse, settleBlocks } from './tieShared.js';

/**
 * Fills the open spots of `tie` from `order`: the decider's ranks of all its players, best first. The players who are no
 * longer in the tie are taken out and the others keep their order; level players stay one rank. A player of the tie who is
 * not in the order is refused (`result_is_for_other_players`): that tie needs its own decider.
 */
export function settleDecided(order: readonly LevelPlayers[], tie: OpenTie): TieSettlement | TieRefusal {
  const refused = checkTie(tie);
  if (refused) return refused;
  const byId = new Map(tie.players.map((p) => [p.playerId, p]));
  const ranks = order
    .map((rank) => rank.map((p) => byId.get(p.playerId)).filter((p): p is TiedPlayer => p !== undefined))
    .filter((rank) => rank.length > 0);
  const left = ranks.flat();
  if (left.length !== tie.players.length || new Set(left).size !== left.length) return refuse('result_is_for_other_players');
  return settleBlocks(ranks, tie);
}
