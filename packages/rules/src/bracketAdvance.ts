/**
 * Advancing players through a bracket stored as match rows (BRK-005 items 1 and 2; the rules
 * part, the server part is #422).
 *
 * The state is plain data, one `MatchRow` per bracket match with the columns the server stores
 * (`matches`: id, round, player A and B, winner, next match and slot, loser's next match and
 * slot; #186). There is no stage: the final is found by its links (see `champion`). `advance`
 * uses only those rows, never the qualifiers, so it works on what is stored even after a later
 * group correction would give other seeds. `rowsFromBracket` makes the first set of rows from a
 * bracket that `buildBracket` built.
 *
 * Pure: `advance` returns new rows and never changes its input. Nothing throws on data; a
 * refused call returns a typed reason. Links are looked up by match id, never by position.
 *
 * A bye is not a match, so it has no row: the bye seed is simply the known player of its round 2
 * match from the start. With 3 qualifiers there are two matches (the first, then the final) and
 * no third-place match, so the loser of the first match is routed nowhere; what that means for
 * the placings is BRK-006, not decided here.
 *
 * Changing a winner later (SCO-012, #402, #429) is not done by `advance`: it refuses a different
 * winner for a decided match (`already_decided`); `knockOn` (bracketKnockOn.ts) shows the effect.
 */

import type { Bracket, SlotName } from './bracket.js';

export interface MatchRow {
  readonly id: string;
  readonly round: number;
  readonly playerA: string | null;
  readonly playerB: string | null;
  readonly winnerId: string | null;
  readonly nextMatchId: string | null;
  readonly nextSlot: SlotName | null;
  readonly loserNextMatchId: string | null;
  readonly loserNextSlot: SlotName | null;
}

/** `waiting`: a player is not known yet; `ready`: both known, not played; `completed`: decided. */
export type MatchStatus = 'waiting' | 'ready' | 'completed';

export const matchStatus = (m: MatchRow): MatchStatus =>
  m.winnerId !== null ? 'completed' : m.playerA !== null && m.playerB !== null ? 'ready' : 'waiting';

/**
 * Rows for a fresh bracket, in bracket order. Players are known where the slot is a seed: a
 * play-in, a round 1 match without a play-in winner, and with byes any round 2 match whose two
 * players both have byes (for 5 qualifiers seeds 2 and 3). The ids are the bracket's match keys.
 */
export function rowsFromBracket(bracket: Bracket): MatchRow[] {
  return bracket.matches.map((m) => ({
    id: m.key,
    round: m.round,
    playerA: m.slotA.kind === 'seed' ? m.slotA.playerId : null,
    playerB: m.slotB.kind === 'seed' ? m.slotB.playerId : null,
    winnerId: null,
    nextMatchId: m.nextMatchKey,
    nextSlot: m.nextSlot,
    loserNextMatchId: m.loserNextMatchKey,
    loserNextSlot: m.loserNextSlot,
  }));
}

/** Ids of the matches that can be played now, in row order. */
export function readyMatches(rows: readonly MatchRow[]): string[] {
  return rows.filter((m) => matchStatus(m) === 'ready').map((m) => m.id);
}

/**
 * Winner of the final, once decided. The final is found by its links: it leads nowhere and no
 * loser link points to it (the third-place match also leads nowhere, but the semi-finals send
 * their losers to it).
 */
export function champion(rows: readonly MatchRow[]): string | null {
  const loserTargets = new Set(rows.flatMap((m) => (m.loserNextMatchId === null ? [] : [m.loserNextMatchId])));
  return rows.find((m) => m.nextMatchId === null && !loserTargets.has(m.id))?.winnerId ?? null;
}

export type AdvanceRefusal =
  | 'unknown_match'
  | 'players_not_known'
  | 'winner_not_in_match'
  | 'already_decided'
  | 'slot_taken'
  | 'missing_target'
  /** A link names a next match but no slot (or the reverse). */
  | 'invalid_link';

export interface Filled {
  readonly matchId: string;
  readonly slot: SlotName;
  readonly playerId: string;
  /** The player is the `winner` of the decided match, or its `loser` (a semi-final loser). */
  readonly as: 'winner' | 'loser';
}

export type AdvanceResult =
  | {
      readonly ok: true;
      /** False when nothing had to change (the result was recorded and the slots are filled). */
      readonly changed: boolean;
      readonly rows: readonly MatchRow[];
      /** Slots filled by this call. */
      readonly filled: readonly Filled[];
      /** Ids of the matches that became ready (both players known) by this call. */
      readonly ready: readonly string[];
    }
  | { readonly ok: false; readonly reason: AdvanceRefusal };

/**
 * Records `winnerId` as the winner of match `matchId`: the winner goes to the linked slot of the
 * next match and, from a semi-final, the loser to the third-place match.
 *
 * It does not matter whether the rows already hold the winner: if the winner is stored but a
 * linked slot is still empty, the slot is filled (so storing the result first cannot make the
 * winner skip the next match). Giving the same result again once the slots are filled changes
 * nothing (`changed: false`).
 */
export function advance(rows: readonly MatchRow[], matchId: string, winnerId: string): AdvanceResult {
  const byId = new Map(rows.map((m) => [m.id, m]));
  const match = byId.get(matchId);
  if (!match) return { ok: false, reason: 'unknown_match' };
  if (match.playerA === null || match.playerB === null) return { ok: false, reason: 'players_not_known' };
  if (winnerId !== match.playerA && winnerId !== match.playerB) return { ok: false, reason: 'winner_not_in_match' };
  if (match.winnerId !== null && match.winnerId !== winnerId) return { ok: false, reason: 'already_decided' };
  const loserId = winnerId === match.playerA ? match.playerB : match.playerA;
  if ((match.nextMatchId === null) !== (match.nextSlot === null)) return { ok: false, reason: 'invalid_link' };
  if ((match.loserNextMatchId === null) !== (match.loserNextSlot === null)) return { ok: false, reason: 'invalid_link' };

  const targets: { id: string; slot: SlotName; playerId: string; as: 'winner' | 'loser' }[] = [];
  if (match.nextMatchId !== null && match.nextSlot !== null) {
    targets.push({ id: match.nextMatchId, slot: match.nextSlot, playerId: winnerId, as: 'winner' });
  }
  if (match.loserNextMatchId !== null && match.loserNextSlot !== null) {
    targets.push({ id: match.loserNextMatchId, slot: match.loserNextSlot, playerId: loserId, as: 'loser' });
  }
  const filled: Filled[] = [];
  for (const t of targets) {
    const target = byId.get(t.id);
    if (!target) return { ok: false, reason: 'missing_target' };
    const current = t.slot === 'A' ? target.playerA : target.playerB;
    if (current !== null && current !== t.playerId) return { ok: false, reason: 'slot_taken' };
    if (current === null) filled.push({ matchId: t.id, slot: t.slot, playerId: t.playerId, as: t.as });
  }
  if (match.winnerId !== null && filled.length === 0) {
    return { ok: true, changed: false, rows, filled: [], ready: [] };
  }

  const next = rows.map((m): MatchRow => {
    let row = m;
    if (m.id === matchId) row = { ...row, winnerId };
    for (const f of filled) {
      if (f.matchId === m.id) row = f.slot === 'A' ? { ...row, playerA: f.playerId } : { ...row, playerB: f.playerId };
    }
    return row;
  });
  const ready = next.filter((m, i) => matchStatus(m) === 'ready' && matchStatus(rows[i]!) !== 'ready').map((m) => m.id);
  return { ok: true, changed: true, rows: next, filled, ready };
}
