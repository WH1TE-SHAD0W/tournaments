/**
 * The knock-on effect of changing the winner of a decided bracket match (BRK-005 item 3,
 * SCO-012 item 3): which later matches change, so the admin sees them before confirming.
 *
 * Pure and read-only: it does not apply the change. It works on the same stored match rows as
 * `advance` (`MatchRow`), never on the qualifiers, and finds links by match id, not by position. It follows the links to the end. A later
 * match whose players change had its recorded result played against other players, so that
 * result is no longer valid and what it fed on (its winner and loser) is unknown too; those
 * slots are reported with `after: null` until the matches are played again. A later match whose
 * two players stay the same keeps its result and feeds the same players on.
 *
 * Whether a match has started (a referee is scoring it) is not in the rows, so the caller
 * passes it in as a set of match keys. A set of keys keeps the function independent of how the
 * server stores live status, and a decided match counts as started without being listed. The
 * specs say matches not yet started are reset (BRK-005 item 3) and say nothing about those that
 * have started or are completed; the two lists are returned separately and the caller decides.
 */

import type { SlotName } from './bracket.js';
import type { MatchRow } from './bracketAdvance.js';

export interface SlotChange {
  readonly slot: SlotName;
  /** Player id standing in the slot now; null when the slot is still empty. */
  readonly before: string | null;
  /** Player id who would stand there after the change; null until the feeding match is played again. */
  readonly after: string | null;
}

export interface AffectedMatch {
  readonly matchId: string;
  readonly changes: readonly SlotChange[];
  /** True when the match has a result or is in the started set. */
  readonly started: boolean;
  /** True when the match has a result that stops being valid. */
  readonly completed: boolean;
}

export type KnockOnRefusal = 'unknown_match' | 'not_decided' | 'winner_not_in_match';

export type KnockOnResult =
  | {
      readonly ok: true;
      /** False when the winner stays the same: nothing is affected. */
      readonly changed: boolean;
      /** Affected matches that have not started: their slots are reset. In row order. */
      readonly notStarted: readonly AffectedMatch[];
      /** Affected matches that have started or are completed. In row order. */
      readonly started: readonly AffectedMatch[];
    }
  | { readonly ok: false; readonly reason: KnockOnRefusal };

interface Outcome {
  readonly winner: string | null;
  readonly loser: string | null;
}

/**
 * What changes if match `matchId`, already decided, had been won by `newWinnerId` instead.
 * `startedIds`: matches that have started but are not decided yet.
 */
export function knockOn(
  rows: readonly MatchRow[],
  matchId: string,
  newWinnerId: string,
  startedIds: ReadonlySet<string> = new Set(),
): KnockOnResult {
  const byId = new Map(rows.map((m) => [m.id, m]));
  const root = byId.get(matchId);
  if (!root) return { ok: false, reason: 'unknown_match' };
  if (root.winnerId === null || root.playerA === null || root.playerB === null) return { ok: false, reason: 'not_decided' };
  if (newWinnerId !== root.playerA && newWinnerId !== root.playerB) return { ok: false, reason: 'winner_not_in_match' };
  if (newWinnerId === root.winnerId) return { ok: true, changed: false, notStarted: [], started: [] };

  // Which match feeds each slot, and as winner or loser, from the links.
  const feeder = new Map<string, { from: string; as: 'winner' | 'loser' }>();
  for (const m of rows) {
    if (m.nextMatchId !== null && m.nextSlot !== null) feeder.set(`${m.nextMatchId}/${m.nextSlot}`, { from: m.id, as: 'winner' });
    if (m.loserNextMatchId !== null && m.loserNextSlot !== null) {
      feeder.set(`${m.loserNextMatchId}/${m.loserNextSlot}`, { from: m.id, as: 'loser' });
    }
  }

  const outcomes = new Map<string, Outcome>();
  const nowIn = new Map<string, readonly [string | null, string | null]>();
  const unknown: Outcome = { winner: null, loser: null };

  const outcomeOf = (id: string): Outcome => {
    const known = outcomes.get(id);
    if (known) return known;
    const m = byId.get(id)!;
    let result: Outcome;
    if (id === root.id) {
      result = newWinnerId === root.playerA ? { winner: root.playerA, loser: root.playerB } : { winner: root.playerB, loser: root.playerA };
    } else {
      const [a, b] = playersNow(id);
      const unchanged = a === m.playerA && b === m.playerB;
      if (!unchanged) result = unknown; // a changed match has no valid result
      else if (m.winnerId === null) result = unknown;
      else result = { winner: m.winnerId, loser: m.winnerId === a ? b : a };
    }
    outcomes.set(id, result);
    return result;
  };

  const playersNow = (id: string): readonly [string | null, string | null] => {
    const cached = nowIn.get(id);
    if (cached) return cached;
    const m = byId.get(id)!;
    const slot = (name: SlotName, old: string | null): string | null => {
      const f = feeder.get(`${id}/${name}`);
      if (!f) return old; // a seed straight from the draw
      const o = outcomeOf(f.from);
      return f.as === 'winner' ? o.winner : o.loser;
    };
    const result = [slot('A', m.playerA), slot('B', m.playerB)] as const;
    nowIn.set(id, result);
    return result;
  };

  const notStarted: AffectedMatch[] = [];
  const started: AffectedMatch[] = [];
  for (const m of rows) {
    if (m.id === root.id) continue;
    const [a, b] = playersNow(m.id);
    const changes: SlotChange[] = [];
    if (a !== m.playerA) changes.push({ slot: 'A', before: m.playerA, after: a });
    if (b !== m.playerB) changes.push({ slot: 'B', before: m.playerB, after: b });
    if (changes.length === 0) continue;
    const completed = m.winnerId !== null;
    const hasStarted = completed || startedIds.has(m.id);
    (hasStarted ? started : notStarted).push({ matchId: m.id, changes, started: hasStarted, completed });
  }
  return { ok: true, changed: true, notStarted, started };
}
