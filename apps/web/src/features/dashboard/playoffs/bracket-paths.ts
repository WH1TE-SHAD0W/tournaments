import type { PublicBracketMatch } from './bracket-api';
import type { Slot } from './bracket-layout';

/**
 * Each finalist's path to the final (DSH-005 item 2). Pure, no text and no DOM.
 *
 * A finalist is a player already placed in the final. From the final, each finalist's slot is followed back to the
 * match that fed it, as long as that match holds the same player, and on through the slot they played in there. The
 * walk stops at a slot no match feeds (a bye or the first round). Before a semi-final is decided its slot of the
 * final is empty, so that side has no path yet. The third-place match is never on a path: no winner goes from it to
 * the final.
 */
export interface FinalistPaths {
  /** For each match on a path, the slots that hold a finalist there (the final holds both finalists). */
  rows: Map<string, Set<Slot>>;
  /** The connectors on a path, as `from>to`. */
  connectors: Set<string>;
}

const SLOTS: readonly Slot[] = ['A', 'B'];

const slotOf = (match: PublicBracketMatch, playerId: string): Slot | null =>
  match.playerA?.id === playerId ? 'A' : match.playerB?.id === playerId ? 'B' : null;

export function finalistPaths(rounds: ReadonlyArray<{ round: number; matches: readonly PublicBracketMatch[] }>): FinalistPaths {
  const rows = new Map<string, Set<Slot>>();
  const connectors = new Set<string>();
  const drawn = rounds.filter((r) => r.matches.length > 0);
  if (drawn.length === 0) return { rows, connectors };
  const last = drawn.reduce((a, b) => (b.round > a.round ? b : a));
  // The final is the one match of the last round. Anything else is not a bracket we can read a path from.
  if (last.matches.length !== 1) return { rows, connectors };
  const final = last.matches[0]!;

  const feeders = new Map<string, PublicBracketMatch>();
  for (const r of drawn) {
    for (const m of r.matches) {
      if (!m.nextMatchId || !m.nextSlot || m.id === final.id) continue;
      const key = `${m.nextMatchId}:${m.nextSlot}`;
      if (!feeders.has(key)) feeders.set(key, m);
    }
  }
  const mark = (id: string, slot: Slot) => {
    const set = rows.get(id) ?? new Set<Slot>();
    set.add(slot);
    rows.set(id, set);
  };

  for (const finalSlot of SLOTS) {
    const player = finalSlot === 'A' ? final.playerA : final.playerB;
    if (!player) continue;
    mark(final.id, finalSlot);
    const seen = new Set<string>([final.id]);
    let current = final;
    let slot: Slot = finalSlot;
    for (;;) {
      const feeder = feeders.get(`${current.id}:${slot}`);
      if (!feeder || seen.has(feeder.id)) break;
      const there = slotOf(feeder, player.id);
      if (!there) break;
      seen.add(feeder.id);
      mark(feeder.id, there);
      connectors.add(`${feeder.id}>${current.id}`);
      current = feeder;
      slot = there;
    }
  }
  return { rows, connectors };
}
