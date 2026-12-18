import { describe, expect, it } from 'vitest';
import type { LayoutMatch } from '../bracket-layout';
import { pairFrame, SHEET, sheetColumnX, sheetGeometry, standaloneFrame } from '../bracket-sheet';

const m = (id: string, round: number, next: string | null = null, slot: 'A' | 'B' | null = null): LayoutMatch => ({
  id,
  round,
  nextMatchId: next,
  nextSlot: slot,
});

/** 8 players: four quarter-finals, two semi-finals, the final. */
const eight = [
  { round: 1, matches: [m('q1', 1, 's1', 'A'), m('q2', 1, 's1', 'B'), m('q3', 1, 's2', 'A'), m('q4', 1, 's2', 'B')] },
  { round: 2, matches: [m('s1', 2, 'f', 'A'), m('s2', 2, 'f', 'B')] },
  { round: 3, matches: [m('f', 3)] },
];

/** 5 players in byes mode: one round 1 match, seeds 1 to 3 on byes in the semi-finals. */
const five = [
  { round: 1, matches: [m('r1', 1, 's1', 'B')] },
  { round: 2, matches: [m('s1', 2, 'f', 'A'), m('s2', 2, 'f', 'B')] },
  { round: 3, matches: [m('f', 3)] },
];

const pair = (g: ReturnType<typeof sheetGeometry>, id: string) => g.pairs.find((p) => p.placed.match.id === id)!;

describe('DSH-005 AC1 (#1053 AC1): the bracket is a tournament sheet, one box per slot', () => {
  it('DSH-005 AC1: a first-round pair is two boxes one under the other; the pairs never overlap', () => {
    const g = sheetGeometry(eight);
    const ys = ['q1', 'q2', 'q3', 'q4'].map((id) => pair(g, id).y);
    for (const y of ys) expect(y.B - y.A).toBe(SHEET.box);
    for (let i = 1; i < ys.length; i += 1) {
      // the next pair's tag line and top box start below the previous pair's bottom box
      expect(ys[i]!.A - SHEET.box / 2 - SHEET.tag).toBeGreaterThanOrEqual(ys[i - 1]!.B + SHEET.box / 2);
    }
    expect(ys[0]!.A - SHEET.box / 2 - SHEET.tag).toBeGreaterThanOrEqual(0);
  });

  it('DSH-005 AC1: the box a winner fills sits level with the middle of the pair that feeds it, in the next column', () => {
    const g = sheetGeometry(eight);
    expect(pair(g, 's1').y.A).toBe(pair(g, 'q1').mid);
    expect(pair(g, 's1').y.B).toBe(pair(g, 'q2').mid);
    expect(pair(g, 'f').y.A).toBe(pair(g, 's1').mid);
    expect(pair(g, 'f').y.B).toBe(pair(g, 's2').mid);
    // each pair's middle is between its two boxes
    for (const p of g.pairs) {
      expect(p.mid).toBeGreaterThan(p.y.A);
      expect(p.mid).toBeLessThan(p.y.B);
    }
    expect(pair(g, 'q1').x).toBe(sheetColumnX(0));
    expect(pair(g, 's1').x).toBe(sheetColumnX(1));
    expect(pair(g, 'f').x).toBe(sheetColumnX(2));
    expect(g.width).toBe(sheetColumnX(2) + SHEET.column);
  });

  it('DSH-005 AC1: each connector is an elbow: a bracket joining the pair, then a line from its middle into the next box', () => {
    const g = sheetGeometry(eight);
    expect(g.connectors.map((c) => `${c.from}>${c.to}:${c.slot}`).sort()).toEqual([
      'q1>s1:A', 'q2>s1:B', 'q3>s2:A', 'q4>s2:B', 's1>f:A', 's2>f:B',
    ]);
    const q1 = pair(g, 'q1');
    const s1 = pair(g, 's1');
    const c = g.connectors.find((x) => x.from === 'q1')!;
    const right = q1.x + SHEET.column;
    expect(c.pair).toBe(`M${right} ${q1.y.A}H${right + SHEET.gap / 2}V${q1.y.B}H${right}`);
    expect(c.line).toBe(`M${right + SHEET.gap / 2} ${q1.mid}H${right + (SHEET.gap * 3) / 4}V${s1.y.A}H${s1.x}`);
    expect(c.stub.A).toBe(`M${right} ${q1.y.A}H${right + SHEET.gap / 2}V${q1.mid}`);
  });

  it('DSH-005 AC1: with byes, a bye slot has a box of its own and nothing feeds it; the lines still meet their boxes', () => {
    const g = sheetGeometry(five);
    const s1 = pair(g, 's1');
    const r1 = pair(g, 'r1');
    expect(s1.placed.slots?.A.fed).toBe(false);
    expect(s1.placed.slots?.B.fed).toBe(true);
    expect(s1.y.B).toBe(r1.mid);
    expect(s1.y.A).toBeLessThan(s1.y.B - SHEET.box);
    expect(g.connectors.find((c) => c.from === 'r1')!.line.endsWith(`V${s1.y.B}H${s1.x}`)).toBe(true);
  });
});

describe('DSH-005 AC1 (#1053 AC2): draw numbers 1 to N down the left', () => {
  it('DSH-005 AC1: 8 players are numbered 1 to 8 down the first round, left of their boxes', () => {
    const g = sheetGeometry(eight);
    expect(g.entries.map((e) => `${e.number}:${e.matchId}${e.slot}`)).toEqual([
      '1:q1A', '2:q1B', '3:q2A', '4:q2B', '5:q3A', '6:q3B', '7:q4A', '8:q4B',
    ]);
    for (const e of g.entries) expect(e.x).toBe(sheetColumnX(0));
    expect(sheetColumnX(0)).toBe(SHEET.draw);
  });

  it('DSH-005 AC1: with byes every entry slot gets a number, top to bottom, and a slot a match feeds gets none', () => {
    const g = sheetGeometry(five);
    expect(g.entries.map((e) => `${e.number}:${e.matchId}${e.slot}`)).toEqual(['1:s1A', '2:r1A', '3:r1B', '4:s2A', '5:s2B']);
    const ys = g.entries.map((e) => e.y);
    expect([...ys].sort((a, b) => a - b)).toEqual(ys);
  });
});

describe('the frames the components draw at', () => {
  it('DSH-005 AC1: a pair element spans its tag and both boxes; the boxes sit at their own tops', () => {
    const g = sheetGeometry(eight);
    const s1 = pair(g, 's1');
    const frame = pairFrame(s1);
    expect(frame.style.top + frame.slotTop.A + SHEET.box / 2).toBe(s1.y.A);
    expect(frame.style.top + frame.slotTop.B + SHEET.box / 2).toBe(s1.y.B);
    expect(frame.style.height).toBe(frame.slotTop.B + SHEET.box);
    const alone = standaloneFrame();
    expect(alone.slotTop.B - alone.slotTop.A).toBe(SHEET.box);
    expect(alone.style.height).toBe(SHEET.tag + 2 * SHEET.box);
  });
});
