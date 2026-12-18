import { layoutBracket, type BracketLayout, type LayoutMatch, type PlacedMatch, type Slot } from './bracket-layout';

/**
 * The tournament-sheet geometry (#1053, #1054): the bracket drawn like a classic printed sheet. Every player slot is a
 * box of its own; the two boxes of a match form a pair, and an elbow line runs from the pair into the box of the next
 * round that the winner fills, which sits level with the middle of the pair. Pure, no text and no DOM: the public
 * Playoffs tab, the TV and the admin preview turn the same numbers into the same drawing.
 *
 * It builds on `layoutBracket` (columns, the centre of each match, the connectors) and adds pixels: where each box is,
 * the bracket-shaped line of each pair, the connector into the next box, and the draw numbers 1 to N down the left of
 * each slot that no match feeds (the draw positions, top to bottom).
 */
export const SHEET = {
  /** One layout unit: a first-round pair (two boxes) and the gap under it. */
  unit: 76,
  /** The height of one slot box. */
  box: 26,
  /** The line above a pair for its table, live label or match number. */
  tag: 16,
  /** The width of a column of boxes. */
  column: 196,
  /** The room between two columns, where the lines run. */
  gap: 40,
  /** The margin left of the board for the draw numbers. */
  draw: 26,
} as const;

export interface SheetPair<M extends LayoutMatch = LayoutMatch> {
  placed: PlacedMatch<M>;
  /** Left edge of the pair's boxes. */
  x: number;
  /** Centre of each slot's box, in pixels from the top of the board. */
  y: Record<Slot, number>;
  /** Where the line out of the pair leaves it: the match's centre. */
  mid: number;
}

export interface SheetConnector {
  from: string;
  to: string;
  slot: Slot;
  /** The bracket of the feeding pair: a stub from each box and the line joining them. */
  pair: string;
  /** From the middle of the pair into the box it fills. */
  line: string;
  /** For each slot of the feeding pair, its stub alone (a finalist's path follows one of them). */
  stub: Record<Slot, string>;
}

export interface SheetEntry {
  matchId: string;
  slot: Slot;
  /** The draw position, 1 to N, top to bottom. */
  number: number;
  x: number;
  y: number;
}

export interface SheetGeometry<M extends LayoutMatch = LayoutMatch> {
  layout: BracketLayout<M>;
  pairs: Array<SheetPair<M>>;
  connectors: SheetConnector[];
  entries: SheetEntry[];
  width: number;
  height: number;
  /** Left edge of a column. */
  columnX: (column: number) => number;
}

const SLOTS: readonly Slot[] = ['A', 'B'];
const round1 = (n: number) => Math.round(n * 10) / 10;

export const sheetColumnX = (column: number) => SHEET.draw + column * (SHEET.column + SHEET.gap);

/** Where the two boxes of a pair sit, in pixels. A pair no match feeds is two boxes one under the other. */
function slotY(placed: PlacedMatch): Record<Slot, number> {
  const centre = placed.centre * SHEET.unit;
  const slots = placed.slots;
  if (!slots || (!slots.A.fed && !slots.B.fed)) return { A: centre - SHEET.box / 2, B: centre + SHEET.box / 2 };
  return { A: slots.A.centre * SHEET.unit, B: slots.B.centre * SHEET.unit };
}

export function sheetGeometry<M extends LayoutMatch>(rounds: ReadonlyArray<{ round: number; matches: readonly M[] }>): SheetGeometry<M> {
  const layout = layoutBracket(rounds);
  // Everything sits one tag line lower, so the first pair's tag stays on the board.
  const pairs = layout.matches.map((placed) => {
    const y = slotY(placed);
    return { placed, x: sheetColumnX(placed.column), y: { A: y.A + SHEET.tag, B: y.B + SHEET.tag }, mid: placed.centre * SHEET.unit + SHEET.tag };
  });
  const pairOf = new Map(pairs.map((p) => [p.placed.match.id, p]));

  const connectors: SheetConnector[] = [];
  for (const c of layout.connectors) {
    const from = pairOf.get(c.from);
    const to = pairOf.get(c.to);
    if (!from || !to) continue;
    const x1 = round1(from.x + SHEET.column);
    const xm = round1(x1 + SHEET.gap / 2);
    const xk = round1(x1 + (SHEET.gap * 3) / 4);
    const x2 = round1(to.x);
    const [yA, yB, mid, target] = [from.y.A, from.y.B, from.mid, to.y[c.slot]].map(round1) as [number, number, number, number];
    connectors.push({
      from: c.from,
      to: c.to,
      slot: c.slot,
      pair: `M${x1} ${yA}H${xm}V${yB}H${x1}`,
      line: `M${xm} ${mid}H${xk}V${target}H${x2}`,
      stub: { A: `M${x1} ${yA}H${xm}V${mid}`, B: `M${x1} ${yB}H${xm}V${mid}` },
    });
  }

  // The draw positions: every slot no match feeds, numbered top to bottom (then left to right).
  const open: Array<Omit<SheetEntry, 'number'>> = [];
  for (const p of pairs) {
    for (const slot of SLOTS) {
      if (p.placed.slots?.[slot].fed) continue;
      open.push({ matchId: p.placed.match.id, slot, x: p.x, y: p.y[slot] });
    }
  }
  open.sort((a, b) => a.y - b.y || a.x - b.x);
  const entries = open.map((e, i) => ({ ...e, number: i + 1 }));

  const width = sheetColumnX(Math.max(0, layout.columns.length - 1)) + SHEET.column;
  return { layout, pairs, connectors, entries, width, height: layout.height * SHEET.unit + SHEET.tag, columnX: sheetColumnX };
}

/** The positions inside a pair's element: the element spans the tag line and both boxes; each box at its own top. */
export function pairFrame(pair: { x: number; y: Record<Slot, number> }): { style: { left: number; top: number; width: number; height: number }; slotTop: Record<Slot, number> } {
  const top = pair.y.A - SHEET.box / 2 - SHEET.tag;
  return {
    style: { left: pair.x, top, width: SHEET.column, height: pair.y.B - pair.y.A + SHEET.box + SHEET.tag },
    slotTop: { A: SHEET.tag, B: SHEET.tag + pair.y.B - pair.y.A },
  };
}

/** A pair drawn on its own (the third-place match): its two boxes one under the other. */
export function standaloneFrame(): { style: { position: 'relative'; width: number; height: number }; slotTop: Record<Slot, number> } {
  // In the flow (not placed on the canvas), so the boxes inside it take room under the podium.
  return { style: { position: 'relative', width: SHEET.column, height: SHEET.tag + 2 * SHEET.box }, slotTop: { A: SHEET.tag, B: SHEET.tag + SHEET.box } };
}
