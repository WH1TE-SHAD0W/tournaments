/**
 * The random-draw decider (RUL-010 item 3): the same seed gives the same result.
 */

import { createSeededRng } from './rng.js';
import type { OpenTie, TieRefusal, TieSettlement } from './tieDecider.js';
import { byTiedPlayer, refuse, settleBlocks } from './tieShared.js';

/** What a draw leaves to store: the seed and the chosen players' ids, in the order they were drawn. */
export interface TieDraw {
  readonly seed: number;
  readonly chosen: readonly string[];
}

export type TieDrawResult = (TieSettlement & { readonly draw: TieDraw }) | TieRefusal;

/**
 * Draws the players who take the open spots. The players are put in a fixed order first (group, then
 * player id; this only numbers them and ranks nobody) and shuffled with a seeded generator, so the same
 * seed and the same players give the same result whatever order they are passed in. The first `spots`
 * of the shuffle are chosen; any number of players and spots works (more spots than players chooses
 * everyone). The result is the common `TieSettlement` plus `draw`: the seed and the chosen ids, which is
 * what the division stores (`tie_draw`).
 */
export function drawTie(tie: OpenTie, seed: number): TieDrawResult {
  if (!Number.isSafeInteger(seed)) return refuse('invalid_seed');
  if (tie.players.length === 0) return refuse('empty_tie');
  if (new Set(tie.players.map((p) => `${p.groupId}\u0000${p.playerId}`)).size !== tie.players.length) return refuse('duplicate_player');
  if (!Number.isInteger(tie.spots) || tie.spots < 0) return refuse('invalid_spots');
  const rng = createSeededRng(seed);
  const order = [...tie.players].sort(byTiedPlayer);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  // Each drawn player is a rank of one: the draw gives a full order, so nothing is left level.
  const result = settleBlocks(order.map((x) => [x]), { ...tie, spots: Math.min(tie.spots, order.length) });
  const chosen = result.settled.flat().map((x) => x.playerId);
  return { ...result, draw: { seed, chosen } };
}
