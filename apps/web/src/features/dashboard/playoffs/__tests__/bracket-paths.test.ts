import { describe, expect, it } from 'vitest';
import { finalistPaths } from '../bracket-paths';
import type { PublicBracketMatch } from '../bracket-api';

const player = (id: string) => ({ id, name: `Hráč ${id}` });

function m(id: string, round: number, a: string | null, b: string | null, next: [string, 'A' | 'B'] | null = null): PublicBracketMatch {
  return {
    id,
    stage: 'playoff',
    round,
    status: 'scheduled',
    playerA: a ? player(a) : null,
    playerB: b ? player(b) : null,
    nextMatchId: next?.[0] ?? null,
    nextSlot: next?.[1] ?? null,
    loserNextMatchId: null,
    loserNextSlot: null,
  } as unknown as PublicBracketMatch;
}

/** Eight players: quarter-finals q1–q4, semi-finals s1 (q1, q2) and s2 (q3, q4), the final f. */
function eight(semis: { s1?: [string | null, string | null]; s2?: [string | null, string | null] }, final: [string | null, string | null]) {
  return [
    {
      round: 1,
      matches: [
        m('q1', 1, 'p1', 'p8', ['s1', 'A']),
        m('q2', 1, 'p4', 'p5', ['s1', 'B']),
        m('q3', 1, 'p3', 'p6', ['s2', 'A']),
        m('q4', 1, 'p2', 'p7', ['s2', 'B']),
      ],
    },
    {
      round: 2,
      matches: [
        m('s1', 2, ...(semis.s1 ?? [null, null]), ['f', 'A']),
        m('s2', 2, ...(semis.s2 ?? [null, null]), ['f', 'B']),
      ],
    },
    { round: 3, matches: [m('f', 3, ...final)] },
  ];
}

const rows = (paths: ReturnType<typeof finalistPaths>) =>
  Object.fromEntries([...paths.rows].map(([id, slots]) => [id, [...slots].sort().join('')]));

describe('finalistPaths (DSH-005 item 2)', () => {
  it('DSH-005 AC2: before the semi-finals are decided nobody has a path', () => {
    const paths = finalistPaths(eight({ s1: ['p1', 'p4'], s2: ['p3', null] }, [null, null]));
    expect(paths.rows.size).toBe(0);
    expect(paths.connectors.size).toBe(0);
  });

  it('DSH-005 AC2: after one semi-final, that finalist has a path from the first round', () => {
    const paths = finalistPaths(eight({ s1: ['p1', 'p4'], s2: ['p3', 'p2'] }, ['p4', null]));
    expect(rows(paths)).toEqual({ f: 'A', s1: 'B', q2: 'A' });
    expect([...paths.connectors].sort()).toEqual(['q2>s1', 's1>f']);
  });

  it('DSH-005 AC2: after both semi-finals, both finalists have a path', () => {
    const paths = finalistPaths(eight({ s1: ['p1', 'p4'], s2: ['p3', 'p2'] }, ['p4', 'p2']));
    expect(rows(paths)).toEqual({ f: 'AB', s1: 'B', q2: 'A', s2: 'B', q4: 'A' });
    expect([...paths.connectors].sort()).toEqual(['q2>s1', 'q4>s2', 's1>f', 's2>f']);
  });

  it('DSH-005 AC2: a bye ends the path at the slot no match feeds', () => {
    const rounds = [
      { round: 1, matches: [m('r1', 1, 'p4', 'p5', ['s1', 'B'])] },
      { round: 2, matches: [m('s1', 2, 'p1', 'p4', ['f', 'A']), m('s2', 2, 'p2', 'p3', ['f', 'B'])] },
      { round: 3, matches: [m('f', 3, 'p1', 'p3')] },
    ];
    const paths = finalistPaths(rounds);
    expect(rows(paths)).toEqual({ f: 'AB', s1: 'A', s2: 'B' });
    expect([...paths.connectors].sort()).toEqual(['s1>f', 's2>f']);
  });

  it('DSH-005 AC2: a feeder the finalist did not play in is not on the path', () => {
    // inconsistent data: the final names p9, who played in no semi-final
    const paths = finalistPaths(eight({ s1: ['p1', 'p4'], s2: ['p3', 'p2'] }, ['p9', null]));
    expect(rows(paths)).toEqual({ f: 'A' });
    expect(paths.connectors.size).toBe(0);
  });

  it('DSH-005 AC2: no rounds, or a last round with more than one match, gives no path', () => {
    expect(finalistPaths([]).rows.size).toBe(0);
    const twoFinals = [{ round: 1, matches: [m('a', 1, 'p1', 'p2'), m('b', 1, 'p3', 'p4')] }];
    expect(finalistPaths(twoFinals).rows.size).toBe(0);
  });

  it('DSH-005 AC2: links that loop never run for ever', () => {
    const rounds = [
      { round: 1, matches: [m('x', 1, 'p1', 'p2', ['f', 'A'])] },
      { round: 2, matches: [m('f', 2, 'p1', null, ['x', 'A'])] },
    ];
    expect(rows(finalistPaths(rounds))).toEqual({ f: 'A', x: 'A' });
  });
});
