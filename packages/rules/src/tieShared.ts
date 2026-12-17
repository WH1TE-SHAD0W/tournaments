/**
 * Helpers shared by the tie deciders (RUL-010). Not exported from the package index.
 */

import type { TiedPlayer } from './qualifiers.js';
import type { LevelPlayers, OpenTie, TieRefusal, TieSettlement } from './tieDecider.js';

export const refuse = (reason: TieRefusal['reason']): TieRefusal => ({ ok: false, reason });

export const byTiedPlayer = (a: TiedPlayer, b: TiedPlayer) =>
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
  let stillTied: { players: LevelPlayers; spots: number; position?: number } | null = null;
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
  if (stillTied !== null) return { ok: true, status: 'still_tied', settled, stillTied, eliminated };
  const orderOpen = [...settled, ...eliminated].some((r) => r.length > 1);
  return { ok: true, status: orderOpen ? 'order_open' : 'settled', settled, stillTied: null, eliminated };
}
