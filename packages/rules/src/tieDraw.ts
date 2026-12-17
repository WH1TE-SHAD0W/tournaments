/**
 * The random-draw decider (RUL-010 item 3): the same seed gives the same result.
 */

import { createSeededRng } from './rng.js';
import type { OpenTie, TieRefusal, TieSettlement } from './tieDecider.js';
import { byTiedPlayer, checkTie, refuse, settleBlocks } from './tieShared.js';

/** The largest seed: the generator keeps 32 bits. */
export const MAX_SEED = 2 ** 32 - 1;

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
 * of the shuffle are chosen; more spots than players is refused (`invalid_spots`). The seed is a whole
 * number from 0 to 2^32 - 1 (`invalid_seed` otherwise). The result is the common `TieSettlement` plus `draw`: the seed and the chosen ids, which is
 * what the division stores (`tie_draw`).
 */
export function drawTie(tie: OpenTie, seed: number): TieDrawResult {
  if (!Number.isInteger(seed) || seed < 0 || seed > MAX_SEED) return refuse('invalid_seed');
  const refused = checkTie(tie);
  if (refused) return refused;
  const rng = createSeededRng(seed);
  const order = [...tie.players].sort(byTiedPlayer);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  // Each drawn player is a rank of one: the draw gives a full order, so nothing is left level.
  const result = settleBlocks(order.map((x) => [x]), tie);
  const chosen = result.settled.flat().map((x) => x.playerId);
  return { ...result, draw: { seed, chosen } };
}
