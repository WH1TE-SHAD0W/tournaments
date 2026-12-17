/**
 * Advancing players through a built bracket (BRK-005 items 1 and 2).
 *
 * Pure: `advance` returns a new state and never changes its input. Nothing here throws on data;
 * a refused call returns a typed reason.
 *
 * A bracket from `buildBracket` only names where each slot gets its player from
 * (`SlotSource`). `BracketState` keeps that source on every slot and adds the player once it is
 * known, so the origin of a slot (a seed straight from the draw, a play-in winner, a semi-final
 * loser) is never lost: the server writes `slot.player` to the match row and keeps the links
 * (`nextMatchKey`/`nextSlot`, `loserNextMatchKey`/`loserNextSlot`, the 'A' or 'B' of #186) from
 * the bracket. A bye is not a match, so it never appears here; the bye seed is simply a known
 * player of its round 2 match from the start.
 *
 * Fewer than 4 qualifiers have no third-place match (RUL-011), so no loser is routed anywhere:
 * with 2 or 3 qualifiers only the final exists (BRK-006 then has placings 1 and 2 only; the
 * loser of the final is second, nobody is placed third by a match).
 *
 * Changing a winner later (SCO-012, #402, #429) is not done here: `advance` refuses a different
 * winner for a decided match (`already_decided`). To redo a bracket after a correction, build a
 * fresh state with `startBracket` and replay the recorded results with `advance`, round by
 * round, leaving out the matches that must be reset.
 */

import type { Bracket, BracketMatch, SlotName, SlotSource } from './bracket.js';

export interface KnownPlayer {
  readonly seed: number;
  readonly playerId: string;
}

export interface SlotState {
  /** Where the slot gets its player from; never changes. */
  readonly source: SlotSource;
  /** The player once known, otherwise null. */
  readonly player: KnownPlayer | null;
}

/** `waiting`: a player is not known yet; `ready`: both known, not played; `completed`: decided. */
export type MatchStatus = 'waiting' | 'ready' | 'completed';

export interface MatchState {
  readonly key: string;
  readonly stage: BracketMatch['stage'];
  readonly round: number;
  readonly position: number;
  readonly slotA: SlotState;
  readonly slotB: SlotState;
  readonly status: MatchStatus;
  readonly winnerId: string | null;
  readonly loserId: string | null;
}

export interface BracketState {
  readonly bracket: Bracket;
  /** In the order of `bracket.matches`. */
  readonly matches: readonly MatchState[];
  /** Winner of the final, once decided. */
  readonly championId: string | null;
}

export type AdvanceRefusal =
  | 'unknown_match'
  | 'players_not_known'
  | 'winner_not_in_match'
  | 'already_decided'
  | 'slot_taken';

export interface Filled {
  readonly matchKey: string;
  readonly slot: SlotName;
  readonly player: KnownPlayer;
  /** `winner` of the decided match or `loser` (a semi-final loser to the third-place match). */
  readonly as: 'winner' | 'loser';
}

export type AdvanceResult =
  | {
      readonly ok: true;
      /** False when the same result was given again: the state is returned unchanged. */
      readonly changed: boolean;
      readonly state: BracketState;
      /** Slots filled by this call. */
      readonly filled: readonly Filled[];
      /** Keys of the matches that became ready (both players known) by this call. */
      readonly ready: readonly string[];
    }
  | { readonly ok: false; readonly reason: AdvanceRefusal };

const statusOf = (a: SlotState, b: SlotState, decided: boolean): MatchStatus =>
  decided ? 'completed' : a.player && b.player ? 'ready' : 'waiting';

/** A fresh state: seeds are known, winners and losers are not. Play-in and round 1 matches are ready. */
export function startBracket(bracket: Bracket): BracketState {
  const slot = (source: SlotSource): SlotState => ({
    source,
    player: source.kind === 'seed' ? { seed: source.seed, playerId: source.playerId } : null,
  });
  return {
    bracket,
    matches: bracket.matches.map((m) => {
      const slotA = slot(m.slotA);
      const slotB = slot(m.slotB);
      return {
        key: m.key,
        stage: m.stage,
        round: m.round,
        position: m.position,
        slotA,
        slotB,
        status: statusOf(slotA, slotB, false),
        winnerId: null,
        loserId: null,
      };
    }),
    championId: null,
  };
}

/** Keys of the matches that can be played now, in bracket order. */
export function readyMatches(state: BracketState): string[] {
  return state.matches.filter((m) => m.status === 'ready').map((m) => m.key);
}

/**
 * Records the winner (a `playerId`) of a match: the winner goes to the linked slot of the next
 * match and, from a semi-final, the loser to the third-place match. Giving the same result again
 * changes nothing (`changed: false`).
 */
export function advance(state: BracketState, matchKey: string, winnerId: string): AdvanceResult {
  const index = state.matches.findIndex((m) => m.key === matchKey);
  if (index < 0) return { ok: false, reason: 'unknown_match' };
  const match = state.matches[index]!;
  const def = state.bracket.matches[index]!;
  if (!match.slotA.player || !match.slotB.player) return { ok: false, reason: 'players_not_known' };
  const [a, b] = [match.slotA.player, match.slotB.player];
  if (winnerId !== a.playerId && winnerId !== b.playerId) return { ok: false, reason: 'winner_not_in_match' };
  if (match.winnerId !== null) {
    if (match.winnerId === winnerId) return { ok: true, changed: false, state, filled: [], ready: [] };
    return { ok: false, reason: 'already_decided' };
  }
  const winner = winnerId === a.playerId ? a : b;
  const loser = winner === a ? b : a;

  const targets: { key: string; slot: SlotName; player: KnownPlayer; as: 'winner' | 'loser' }[] = [];
  if (def.nextMatchKey !== null && def.nextSlot !== null) {
    targets.push({ key: def.nextMatchKey, slot: def.nextSlot, player: winner, as: 'winner' });
  }
  if (def.loserNextMatchKey !== null && def.loserNextSlot !== null) {
    targets.push({ key: def.loserNextMatchKey, slot: def.loserNextSlot, player: loser, as: 'loser' });
  }
  for (const t of targets) {
    const target = state.matches.find((m) => m.key === t.key)!;
    const current = (t.slot === 'A' ? target.slotA : target.slotB).player;
    if (current !== null && current.playerId !== t.player.playerId) return { ok: false, reason: 'slot_taken' };
  }

  const matches = state.matches.map((m, i): MatchState => {
    if (i === index) return { ...m, status: 'completed', winnerId: winner.playerId, loserId: loser.playerId };
    const filling = targets.filter((t) => t.key === m.key);
    if (filling.length === 0) return m;
    let slotA = m.slotA;
    let slotB = m.slotB;
    for (const t of filling) {
      if (t.slot === 'A') slotA = { ...slotA, player: t.player };
      else slotB = { ...slotB, player: t.player };
    }
    return { ...m, slotA, slotB, status: statusOf(slotA, slotB, m.status === 'completed') };
  });
  const ready = matches.filter((m, i) => m.status === 'ready' && state.matches[i]!.status !== 'ready').map((m) => m.key);
  return {
    ok: true,
    changed: true,
    state: {
      bracket: state.bracket,
      matches,
      championId: def.stage === 'main' && def.nextMatchKey === null ? winner.playerId : state.championId,
    },
    filled: targets.map((t) => ({ matchKey: t.key, slot: t.slot, player: t.player, as: t.as })),
    ready,
  };
}
