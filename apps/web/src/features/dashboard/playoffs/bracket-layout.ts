import type { PublicBracketMatch } from './bracket-api';

/**
 * Where each match of one division's bracket is drawn (DSH-005 item 1): rounds as columns, each match placed
 * between the matches that feed it, and one connector from each match to the match its winner goes to. Pure, no
 * text and no DOM: the tab turns the numbers into pixels.
 *
 * Sizes are in "units": one unit is the height one match card takes. A slot with no feeding match (a seed, or a
 * bye in byes mode, RUL-011) takes half a unit, so a round 2 match with a bye sits a little above its round 1
 * feeder and lines never cross. A match that feeds nothing known (the server puts it last in its round) is drawn
 * as its own tree under the others, so nothing is ever dropped.
 */

export type Slot = 'A' | 'B';

export interface PlacedMatch {
  match: PublicBracketMatch;
  /** Index of the match's round in `columns`. */
  column: number;
  /** Centre of the card, in units from the top of the board. */
  centre: number;
  /** For each slot, whether it is filled by a bye (no match feeds it, past the first main round). */
  bye: Record<Slot, boolean>;
}

export interface Connector {
  from: string;
  to: string;
  slot: Slot;
  fromColumn: number;
  toColumn: number;
  /** Centre of the feeding match and of the target match, in units. */
  fromCentre: number;
  toCentre: number;
}

export interface BracketLayout {
  /** The round numbers in drawing order (play-in round 0 first, the final last). */
  columns: number[];
  matches: PlacedMatch[];
  connectors: Connector[];
  /** Height of the board in units. */
  height: number;
}

/** What a column is called: counted back from the final; round 0 is the play-in. */
export type RoundName = 'final' | 'semi' | 'quarter' | 'eighth' | 'playIn' | 'round';

export function roundName(round: number, lastRound: number): RoundName {
  if (round === 0) return 'playIn';
  const fromEnd = lastRound - round;
  if (fromEnd === 0) return 'final';
  if (fromEnd === 1) return 'semi';
  if (fromEnd === 2) return 'quarter';
  if (fromEnd === 3) return 'eighth';
  return 'round';
}

export function layoutBracket(rounds: ReadonlyArray<{ round: number; matches: readonly PublicBracketMatch[] }>): BracketLayout {
  const columns = rounds.map((r) => r.round);
  const columnOf = new Map<string, number>();
  const all: PublicBracketMatch[] = [];
  rounds.forEach((r, index) =>
    r.matches.forEach((m) => {
      if (columnOf.has(m.id)) return;
      columnOf.set(m.id, index);
      all.push(m);
    }),
  );
  const feederOf = new Map<string, PublicBracketMatch>();
  for (const m of all) {
    if (m.nextMatchId && m.nextSlot && columnOf.has(m.nextMatchId)) {
      const key = `${m.nextMatchId}:${m.nextSlot}`;
      if (!feederOf.has(key)) feederOf.set(key, m);
    }
  }
  const feeder = (m: PublicBracketMatch, slot: Slot) => feederOf.get(`${m.id}:${slot}`);
  const firstMainRound = Math.min(...columns.filter((r) => r >= 1));

  const units = new Map<string, number>();
  const unitsOf = (m: PublicBracketMatch, seen: Set<string>): number => {
    const known = units.get(m.id);
    if (known !== undefined) return known;
    if (seen.has(m.id)) return 1;
    seen.add(m.id);
    const part = (slot: Slot) => {
      const f = feeder(m, slot);
      return f ? unitsOf(f, seen) : 0.5;
    };
    const total = Math.max(1, part('A') + part('B'));
    units.set(m.id, total);
    return total;
  };

  const placed = new Map<string, PlacedMatch>();
  const connectors: Connector[] = [];
  const place = (m: PublicBracketMatch, top: number): void => {
    if (placed.has(m.id)) return;
    const column = columnOf.get(m.id)!;
    const slotCentre = (slot: Slot, start: number): { centre: number; size: number } => {
      const f = feeder(m, slot);
      if (!f || placed.has(f.id)) return { centre: start + 0.25, size: 0.5 };
      place(f, start);
      return { centre: placed.get(f.id)!.centre, size: units.get(f.id) ?? 1 };
    };
    // Reserve the entry before recursing, so a malformed loop of links cannot recurse for ever.
    const entry: PlacedMatch = {
      match: m,
      column,
      centre: top + 0.5,
      bye: { A: false, B: false },
    };
    placed.set(m.id, entry);
    const a = slotCentre('A', top);
    const b = slotCentre('B', top + a.size);
    const total = units.get(m.id) ?? 1;
    entry.centre = Math.min(Math.max((a.centre + b.centre) / 2, top + 0.5), top + total - 0.5);
    entry.bye = {
      A: !feeder(m, 'A') && m.round > firstMainRound,
      B: !feeder(m, 'B') && m.round > firstMainRound,
    };
  };

  // Roots: matches whose winner goes nowhere drawn (the final, or a match the server could not link).
  const roots = [...all]
    .filter((m) => !m.nextMatchId || !columnOf.has(m.nextMatchId))
    .sort((x, y) => columnOf.get(y.id)! - columnOf.get(x.id)!);
  let top = 0;
  for (const root of roots) {
    if (placed.has(root.id)) continue;
    unitsOf(root, new Set());
    place(root, top);
    top += units.get(root.id) ?? 1;
  }
  // Anything still not reached (only with links that loop) is stacked below, one unit each.
  for (const m of all) {
    if (placed.has(m.id)) continue;
    placed.set(m.id, { match: m, column: columnOf.get(m.id)!, centre: top + 0.5, bye: { A: false, B: false } });
    top += 1;
  }

  for (const m of all) {
    if (!m.nextMatchId || !m.nextSlot) continue;
    const target = placed.get(m.nextMatchId);
    const source = placed.get(m.id)!;
    if (!target || target.column <= source.column) continue;
    connectors.push({
      from: m.id,
      to: m.nextMatchId,
      slot: m.nextSlot,
      fromColumn: source.column,
      toColumn: target.column,
      fromCentre: source.centre,
      toCentre: target.centre,
    });
  }

  return { columns, matches: all.map((m) => placed.get(m.id)!), connectors, height: Math.max(top, all.length ? 1 : 0) };
}
