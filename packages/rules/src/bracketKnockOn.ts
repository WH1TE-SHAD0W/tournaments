/**
 * The knock-on effect of changing the winner of a decided bracket match (BRK-005 item 3,
 * SCO-012 item 3): which later matches change, so the admin sees them before confirming.
 *
 * Pure and read-only: it does not apply the change. It follows the links to the end. A later
 * match whose players change had its recorded result played against other players, so that
 * result is no longer valid and what it fed on (its winner and loser) is unknown too; those
 * slots are reported with `after: null` until the matches are played again. A later match whose
 * two players stay the same keeps its result and feeds the same players on.
 *
 * Whether a match has started (a referee is scoring it) is not in `BracketState`, so the caller
 * passes it in as a set of match keys. A set of keys keeps the function independent of how the
 * server stores live status, and a decided match counts as started without being listed. The
 * specs say matches not yet started are reset (BRK-005 item 3) and say nothing about those that
 * have started or are completed; the two lists are returned separately and the caller decides.
 */

import type { SlotName } from './bracket.js';
import type { BracketState, KnownPlayer } from './bracketAdvance.js';

export interface SlotChange {
  readonly slot: SlotName;
  /** Who stands in the slot now; null when the slot is still empty. */
  readonly before: KnownPlayer | null;
  /** Who would stand there after the change; null until the feeding match is played again. */
  readonly after: KnownPlayer | null;
}

export interface AffectedMatch {
  readonly matchKey: string;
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
      /** Affected matches that have not started: their slots are reset. Bracket order. */
      readonly notStarted: readonly AffectedMatch[];
      /** Affected matches that have started or are completed. Bracket order. */
      readonly started: readonly AffectedMatch[];
    }
  | { readonly ok: false; readonly reason: KnockOnRefusal };

const same = (a: KnownPlayer | null, b: KnownPlayer | null): boolean =>
  (a === null && b === null) || (a !== null && b !== null && a.playerId === b.playerId);

/**
 * What changes if match `matchKey`, already decided, had been won by `newWinnerId` instead.
 * `startedKeys`: matches that have started but are not decided yet.
 */
export function knockOn(
  state: BracketState,
  matchKey: string,
  newWinnerId: string,
  startedKeys: ReadonlySet<string> = new Set(),
): KnockOnResult {
  const root = state.matches.find((m) => m.key === matchKey);
  if (!root) return { ok: false, reason: 'unknown_match' };
  if (root.winnerId === null || !root.slotA.player || !root.slotB.player) return { ok: false, reason: 'not_decided' };
  const [a, b] = [root.slotA.player, root.slotB.player];
  if (newWinnerId !== a.playerId && newWinnerId !== b.playerId) return { ok: false, reason: 'winner_not_in_match' };
  if (newWinnerId === root.winnerId) return { ok: true, changed: false, notStarted: [], started: [] };

  // Winner and loser of each match in the changed world; undefined means "not known yet".
  const outcome = new Map<string, { winner: KnownPlayer | null; loser: KnownPlayer | null }>();
  outcome.set(root.key, newWinnerId === a.playerId ? { winner: a, loser: b } : { winner: b, loser: a });
  const notStarted: AffectedMatch[] = [];
  const started: AffectedMatch[] = [];

  state.matches.forEach((m, i) => {
    if (m.key === root.key) return;
    const def = state.bracket.matches[i]!;
    const resolve = (source: typeof def.slotA, old: KnownPlayer | null): KnownPlayer | null => {
      if (source.kind === 'seed') return old;
      const o = outcome.get(source.matchKey);
      if (o) return source.kind === 'winner' ? o.winner : o.loser;
      // the feeding match is outside the effect: it keeps its old result
      const feeder = state.matches.find((x) => x.key === source.matchKey)!;
      const id = source.kind === 'winner' ? feeder.winnerId : feeder.loserId;
      return old !== null && id === old.playerId ? old : null;
    };
    const nowA = resolve(def.slotA, m.slotA.player);
    const nowB = resolve(def.slotB, m.slotB.player);
    const changes: SlotChange[] = [];
    if (!same(m.slotA.player, nowA)) changes.push({ slot: 'A', before: m.slotA.player, after: nowA });
    if (!same(m.slotB.player, nowB)) changes.push({ slot: 'B', before: m.slotB.player, after: nowB });
    if (changes.length === 0) {
      // unchanged players: the old result, if any, stands and feeds on unchanged
      if (m.winnerId !== null) {
        outcome.set(m.key, {
          winner: m.slotA.player!.playerId === m.winnerId ? m.slotA.player : m.slotB.player,
          loser: m.slotA.player!.playerId === m.winnerId ? m.slotB.player : m.slotA.player,
        });
      }
      return;
    }
    outcome.set(m.key, { winner: null, loser: null }); // a changed match has no valid result
    const completed = m.winnerId !== null;
    const hasStarted = completed || startedKeys.has(m.key);
    (hasStarted ? started : notStarted).push({ matchKey: m.key, changes, started: hasStarted, completed });
  });
  return { ok: true, changed: true, notStarted, started };
}
