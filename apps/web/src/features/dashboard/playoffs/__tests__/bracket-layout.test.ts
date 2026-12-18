import { describe, expect, it } from 'vitest';
import { layoutBracket, roundName } from '../bracket-layout';
import type { PublicBracketMatch } from '../bracket-api';

function m(id: string, round: number, next: string | null = null, slot: 'A' | 'B' | null = null): PublicBracketMatch {
  return {
    id,
    stage: 'playoff',
    round,
    status: 'scheduled',
    called: false,
    playerA: null,
    playerB: null,
    sets: [],
    setsWonA: null,
    setsWonB: null,
    winnerId: null,
    tableLabel: null,
    nextMatchId: next,
    nextSlot: slot,
    loserNextMatchId: null,
    loserNextSlot: null,
  };
}

describe('DSH-005 AC1: the bracket is laid out as rounds in columns with lines to the next match', () => {
  it('DSH-005 AC1: 8 players: three columns, each match between its two feeders, one line per winner link', () => {
    const rounds = [
      { round: 1, matches: [m('q1', 1, 's1', 'A'), m('q2', 1, 's1', 'B'), m('q3', 1, 's2', 'A'), m('q4', 1, 's2', 'B')] },
      { round: 2, matches: [m('s1', 2, 'f', 'A'), m('s2', 2, 'f', 'B')] },
      { round: 3, matches: [m('f', 3)] },
    ];
    const layout = layoutBracket(rounds);
    expect(layout.columns).toEqual([1, 2, 3]);
    expect(layout.height).toBe(4);
    const at = (id: string) => layout.matches.find((p) => p.match.id === id)!;
    expect([at('q1'), at('q2'), at('q3'), at('q4')].map((p) => p.centre)).toEqual([0.5, 1.5, 2.5, 3.5]);
    expect(at('s1').centre).toBe(1);
    expect(at('s2').centre).toBe(3);
    expect(at('f').centre).toBe(2);
    expect(at('f').column).toBe(2);
    expect(layout.connectors.map((c) => `${c.from}>${c.to}:${c.slot}`).sort()).toEqual(
      ['q1>s1:A', 'q2>s1:B', 'q3>s2:A', 'q4>s2:B', 's1>f:A', 's2>f:B'].sort(),
    );
  });

  it('DSH-005 AC1: 5 players with byes: the bye slots are marked and no two cards of a column overlap', () => {
    // RUL-011 byes mode for 5: R1M1 (4 v 5) feeds the top semi-final; seeds 2 and 3 meet in the other on byes.
    const rounds = [
      { round: 1, matches: [m('r1', 1, 's1', 'B')] },
      { round: 2, matches: [m('s1', 2, 'f', 'A'), m('s2', 2, 'f', 'B')] },
      { round: 3, matches: [m('f', 3)] },
    ];
    const layout = layoutBracket(rounds);
    const at = (id: string) => layout.matches.find((p) => p.match.id === id)!;
    expect(at('s1').bye).toEqual({ A: true, B: false });
    expect(at('s2').bye).toEqual({ A: true, B: true });
    expect(at('r1').bye).toEqual({ A: false, B: false });
    expect(at('s2').centre - at('s1').centre).toBeGreaterThanOrEqual(1);
    expect(layout.connectors).toHaveLength(3);
  });

  it('DSH-005 AC1: a play-in round comes first and its round 1 seeds are not byes', () => {
    const rounds = [
      { round: 0, matches: [m('p1', 0, 'r2', 'B')] },
      { round: 1, matches: [m('r1', 1, 'f', 'A'), m('r2', 1, 'f', 'B')] },
      { round: 2, matches: [m('f', 2)] },
    ];
    const layout = layoutBracket(rounds);
    expect(layout.columns).toEqual([0, 1, 2]);
    expect(layout.matches.every((p) => !p.bye.A && !p.bye.B)).toBe(true);
    expect(roundName(0, 2)).toBe('playIn');
  });

  it('DSH-005 AC1: a match that feeds nothing known is still drawn, below the tree', () => {
    const layout = layoutBracket([
      { round: 1, matches: [m('a', 1, 'f', 'A'), m('lost', 1, 'gone', 'A')] },
      { round: 2, matches: [m('f', 2)] },
    ]);
    expect(layout.matches.map((p) => p.match.id).sort()).toEqual(['a', 'f', 'lost']);
    const lost = layout.matches.find((p) => p.match.id === 'lost')!;
    expect(lost.centre).toBeGreaterThan(1);
  });

  it('DSH-005 AC1: rounds are named back from the final', () => {
    expect([4, 3, 2, 1].map((r) => roundName(r, 4))).toEqual(['final', 'semi', 'quarter', 'eighth']);
    expect(roundName(1, 5)).toBe('round');
  });
});
