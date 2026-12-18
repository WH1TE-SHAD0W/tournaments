import { describe, expect, it } from 'vitest';
import { buildBracket, type BracketMode } from './bracket';
import { advance, rowsFromBracket, type MatchRow } from './bracketAdvance';
import { finalPlacings } from './finalPlacings';

const qs = (n: number) => Array.from({ length: n }, (_, i) => ({ seed: i + 1, playerId: `p${i + 1}`, groupId: null }));
const start = (n: number, mode: BracketMode = 'byes'): readonly MatchRow[] => rowsFromBracket(buildBracket(qs(n), mode));

/** Plays the bracket out: in every ready match the lower seed number wins, unless `upsets` names the match. */
function play(rows: readonly MatchRow[], upsets: ReadonlySet<string> = new Set()): readonly MatchRow[] {
  let state = rows;
  for (;;) {
    const next = state.find((m) => m.winnerId === null && m.playerA !== null && m.playerB !== null);
    if (!next) return state;
    const [a, b] = [next.playerA!, next.playerB!];
    const better = Number(a.slice(1)) < Number(b.slice(1)) ? a : b;
    const winner = upsets.has(next.id) ? (better === a ? b : a) : better;
    const r = advance(state, next.id, winner);
    if (!r.ok) throw new Error(r.reason);
    state = r.rows.map((m) => (m.id === next.id ? { ...m, winnerId: winner } : m));
  }
}

const decide = (rows: readonly MatchRow[], id: string, winner: string) =>
  rows.map((m) => (m.id === id ? { ...m, winnerId: winner } : m));

describe('finalPlacings (BRK-006)', () => {
  it('BRK-006 AC1: with the final and the third-place match decided, places 1 to 4 are fixed (4 qualifiers)', () => {
    // docs/01-rules.md: single elimination with a third-place match between the semi-final losers.
    const rows = play(start(4), new Set(['R1M2', 'T1'])); // p3 beats p2 in a semi; p4 beats p2 for third
    expect(finalPlacings(rows)).toEqual({
      ok: true,
      placings: [
        { place: 1, playerId: 'p1' },
        { place: 2, playerId: 'p3' },
        { place: 3, playerId: 'p4' },
        { place: 4, playerId: 'p2' },
      ],
    });
  });

  it('BRK-006 AC1: in a larger bracket with byes (6 qualifiers) and with a play-in (6 qualifiers) the four places come from the final and the third-place match only', () => {
    for (const mode of ['byes', 'play_in'] as const) {
      const r = finalPlacings(play(start(6, mode)));
      expect(r.ok).toBe(true);
      if (!r.ok) continue;
      expect(r.placings.map((p) => p.place)).toEqual([1, 2, 3, 4]);
      expect(r.placings.map((p) => p.playerId)).toEqual(['p1', 'p2', 'p3', 'p4']);
      expect(new Set(r.placings.map((p) => p.playerId)).size).toBe(4);
    }
  });

  it('BRK-006 AC1: nothing is fixed while the final or the third-place match is undecided', () => {
    const rows = start(4);
    expect(finalPlacings(rows)).toEqual({ ok: false, reason: 'final_not_decided' });
    const played = play(rows);
    const thirdOpen = played.map((m) => (m.id === 'T1' ? { ...m, winnerId: null } : m));
    expect(finalPlacings(thirdOpen)).toEqual({ ok: false, reason: 'third_place_not_decided' });
    const finalOpen = played.map((m) => (m.id === 'R2M1' ? { ...m, winnerId: null } : m));
    expect(finalPlacings(finalOpen)).toEqual({ ok: false, reason: 'final_not_decided' });
  });

  it('BRK-006 Default: without a third-place match (3 qualifiers) the loser of the match before the final is 3rd and nobody is 4th, in both modes', () => {
    for (const mode of ['byes', 'play_in'] as const) {
      const r = finalPlacings(play(start(3, mode)));
      expect(r).toEqual({
        ok: true,
        placings: [
          { place: 1, playerId: 'p1' },
          { place: 2, playerId: 'p2' },
          { place: 3, playerId: 'p3' },
        ],
      });
    }
  });

  it('BRK-006 Default: with only a final (2 qualifiers) there are places 1 and 2', () => {
    const rows = start(2);
    const final = rows[0]!;
    expect(finalPlacings(decide(rows, final.id, 'p2'))).toEqual({
      ok: true,
      placings: [
        { place: 1, playerId: 'p2' },
        { place: 2, playerId: 'p1' },
      ],
    });
  });

  it('BRK-006 AC1: refuses rows with no final and a winner who did not play the match; never changes its input', () => {
    expect(finalPlacings([])).toEqual({ ok: false, reason: 'no_final' });
    const rows = Object.freeze(play(start(4)).map((m) => Object.freeze({ ...m })));
    const before = JSON.stringify(rows);
    expect(finalPlacings(decide(rows, 'R2M1', 'p9'))).toEqual({ ok: false, reason: 'winner_not_in_match' });
    expect(finalPlacings(rows).ok).toBe(true);
    expect(JSON.stringify(rows)).toBe(before);
  });
});
