import { describe, expect, it } from 'vitest';
import { buildBracket, type BracketMode } from './bracket';
import { advance, champion, matchStatus, readyMatches, rowsFromBracket, type MatchRow } from './bracketAdvance';
import { knockOn } from './bracketKnockOn';

const qs = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ seed: i + 1, playerId: `p${i + 1}`, groupId: null }));
const start = (n: number, mode: BracketMode = 'byes'): readonly MatchRow[] => rowsFromBracket(buildBracket(qs(n), mode));

function play(rows: readonly MatchRow[], results: readonly (readonly [string, string])[]): readonly MatchRow[] {
  let s = rows;
  for (const [id, winner] of results) {
    const r = advance(s, id, winner);
    if (!r.ok) throw new Error(`refused ${id}: ${r.reason}`);
    s = r.rows;
  }
  return s;
}

const none: ReadonlySet<string> = new Set();
const get = (rows: readonly MatchRow[], id: string) => rows.find((m) => m.id === id)!;

describe('knockOn (BRK-005 item 3, SCO-012 item 3)', () => {
  // 8 players: R1M1 1v8, R1M2 4v5, R1M3 2v7, R1M4 3v6, semis R2M1 (R1M1 v R1M2), R2M2, T1, final R3M1
  const full = (): readonly MatchRow[] =>
    play(start(8), [
      ['R1M1', 'p1'], ['R1M2', 'p4'], ['R1M3', 'p2'], ['R1M4', 'p3'],
      ['R2M1', 'p1'], ['R2M2', 'p2'],
    ]);

  it('BRK-005 AC3: the same winner has no effect', () => {
    expect(knockOn(full(), 'R1M1', 'p1', none)).toEqual({ ok: true, changed: false, notStarted: [], started: [] });
  });

  it('BRK-005 AC3: a new winner of a first-round match reaches the semi-final, the third-place match and the final', () => {
    const rows = full();
    const r = knockOn(rows, 'R1M1', 'p8', none);
    if (!r.ok) throw new Error('refused');
    // R2M1 was decided (p1 won): that result is void, so what it fed (T1, the final) is unknown
    expect(r.started.map((m) => m.matchId)).toEqual(['R2M1']);
    expect(r.started[0]).toMatchObject({ completed: true, started: true });
    expect(r.started[0]!.changes).toEqual([{ slot: 'A', before: 'p1', after: 'p8' }]);
    expect(r.notStarted.map((m) => m.matchId)).toEqual(['T1', 'R3M1']);
    expect(r.notStarted[0]!.changes).toEqual([{ slot: 'A', before: 'p4', after: null }]);
    expect(r.notStarted[1]!.changes).toEqual([{ slot: 'A', before: 'p1', after: null }]);
    expect(r.notStarted[1]).toMatchObject({ started: false, completed: false });
    expect(get(rows, 'R1M1').winnerId).toBe('p1'); // reading is not applying
  });

  it('BRK-005 AC3: a match that has started is listed apart from those that have not', () => {
    const r = knockOn(full(), 'R1M1', 'p8', new Set(['T1']));
    if (!r.ok) throw new Error('refused');
    expect(r.started.map((m) => m.matchId)).toEqual(['R2M1', 'T1']);
    expect(r.started[1]).toMatchObject({ started: true, completed: false });
    expect(r.notStarted.map((m) => m.matchId)).toEqual(['R3M1']);
  });

  it('BRK-005 AC3: swapping a winner swaps the players in the third-place match and the final', () => {
    const rows = play(start(4), [['R1M1', 'p1']]);
    const r = knockOn(rows, 'R1M1', 'p4', none);
    if (!r.ok) throw new Error('refused');
    expect(r.started).toEqual([]);
    expect(r.notStarted.map((m) => [m.matchId, m.changes])).toEqual([
      ['T1', [{ slot: 'A', before: 'p4', after: 'p1' }]],
      ['R2M1', [{ slot: 'A', before: 'p1', after: 'p4' }]],
    ]);
  });

  it('BRK-005 AC3: a winner who had already lost the next match: that result becomes wrong too', () => {
    // p1 beats p8, p4 beats p5, and p4 beats p1 in the semi-final
    const rows = play(start(8), [['R1M1', 'p1'], ['R1M2', 'p4'], ['R2M1', 'p4']]);
    const r = knockOn(rows, 'R1M1', 'p8', none);
    if (!r.ok) throw new Error('refused');
    // R2M1 had p1 v p4 and p4 won; now p8 v p4, so the result is void and R3M1 loses its slot A (p4)
    expect(r.started.map((m) => m.matchId)).toEqual(['R2M1']);
    expect(r.started[0]!.changes).toEqual([{ slot: 'A', before: 'p1', after: 'p8' }]);
    expect(r.notStarted.map((m) => [m.matchId, m.changes])).toEqual([
      ['T1', [{ slot: 'A', before: 'p1', after: null }]],
      ['R3M1', [{ slot: 'A', before: 'p4', after: null }]],
    ]);
  });

  it('BRK-005 AC3: the order of the rows does not matter (links are followed by id)', () => {
    const rows = full();
    const a = knockOn(rows, 'R1M1', 'p8', none);
    const b = knockOn([...rows].reverse(), 'R1M1', 'p8', none);
    if (!a.ok || !b.ok) throw new Error('refused');
    const ids = (r: typeof a) => [...r.notStarted, ...r.started].map((m) => m.matchId).sort();
    expect(ids(b)).toEqual(ids(a));
  });

  /** What the caller does on confirm (see the header of bracketKnockOn.ts). */
  function confirm(rows: readonly MatchRow[], id: string, winner: string, started: ReadonlySet<string> = none): readonly MatchRow[] {
    const r = knockOn(rows, id, winner, started);
    if (!r.ok) throw new Error(r.reason);
    const affected = new Map([...r.notStarted, ...r.started].map((m) => [m.matchId, m]));
    return rows.map((m) => {
      if (m.id === id) return { ...m, winnerId: winner };
      const a = affected.get(m.id);
      if (!a) return m;
      let row = { ...m, winnerId: a.completed ? null : m.winnerId };
      for (const c of a.changes) row = c.slot === 'A' ? { ...row, playerA: c.after } : { ...row, playerB: c.after };
      return row;
    });
  }

  it('SCO-012 AC3: a second correction after a first one was applied shows the effect of the new state', () => {
    let rows = confirm(full(), 'R1M1', 'p8'); // first correction: p8 beat p1
    expect(get(rows, 'R2M1')).toMatchObject({ playerA: 'p8', playerB: 'p4', winnerId: null });
    expect(get(rows, 'R3M1')).toMatchObject({ playerA: null, playerB: 'p2' });
    // the semi-final is replayed: p8 wins it; the final and T1 fill again
    rows = play(rows, [['R2M1', 'p8']]);
    expect(get(rows, 'R3M1')).toMatchObject({ playerA: 'p8', playerB: 'p2' });
    // second correction: p4 wins the first-round match R1M2 against p5 again? it was p4; make it p5
    const r = knockOn(rows, 'R1M2', 'p5', none);
    if (!r.ok) throw new Error('refused');
    expect(r.started.map((m) => [m.matchId, m.changes])).toEqual([
      ['R2M1', [{ slot: 'B', before: 'p4', after: 'p5' }]],
    ]);
    expect(r.notStarted.map((m) => [m.matchId, m.changes])).toEqual([
      ['T1', [{ slot: 'A', before: 'p4', after: null }]],
      ['R3M1', [{ slot: 'A', before: 'p8', after: null }]],
    ]);
    // after confirming, the bracket can still be played to a champion
    rows = confirm(rows, 'R1M2', 'p5');
    rows = play(rows, [['R2M1', 'p5'], ['T1', 'p8'], ['R3M1', 'p2']]);
    expect(champion(rows)).toBe('p2');
  });

  it('SCO-012 AC3: a mismatch in a branch the correction cannot reach is not listed', () => {
    // damage the other half of the bracket: R3M1 slot B no longer matches the winner of R2M2
    const rows = full().map((m) => (m.id === 'R3M1' ? { ...m, playerB: 'p3' } : m));
    const r = knockOn(rows, 'R1M3', 'p7', none); // reaches R2M2, T1 slot B and R3M1 slot B
    if (!r.ok) throw new Error('refused');
    expect([...r.notStarted, ...r.started].map((m) => m.matchId).sort()).toEqual(['R2M2', 'R3M1', 'T1']);
    const other = knockOn(rows, 'R1M1', 'p8', none); // reaches R2M1, T1 slot A and R3M1 slot A only
    if (!other.ok) throw new Error('refused');
    expect(other.started.map((m) => m.matchId)).toEqual(['R2M1']);
    expect(other.notStarted.map((m) => [m.matchId, m.changes.map((c) => c.slot)])).toEqual([
      ['T1', ['A']],
      ['R3M1', ['A']],
    ]);
  });

  it('BRK-005 AC3: refusals are typed', () => {
    const rows = full();
    expect(knockOn(rows, 'nope', 'p1', none)).toEqual({ ok: false, reason: 'unknown_match' });
    expect(knockOn(rows, 'R3M1', 'p1', none)).toEqual({ ok: false, reason: 'not_decided' });
    expect(knockOn(rows, 'R1M1', 'p4', none)).toEqual({ ok: false, reason: 'winner_not_in_match' });
  });
});

describe('knockOn property: it names exactly what a replay changes (BRK-005 AC3)', () => {
  function lcg(seed: number): () => number {
    let x = seed >>> 0;
    return () => {
      x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
      return x / 2 ** 32;
    };
  }

  /** Replays the recorded results of `old` on fresh rows, flipping one; a result whose players differ is dropped. */
  function replay(old: readonly MatchRow[], flipId: string, flipTo: string): readonly MatchRow[] {
    let s: readonly MatchRow[] = old.map((m) => ({ ...m, winnerId: null }));
    // fresh rows: keep seed slots, empty the slots that a match feeds
    const fed = new Set<string>();
    for (const m of old) {
      if (m.nextMatchId !== null) fed.add(`${m.nextMatchId}/${m.nextSlot}`);
      if (m.loserNextMatchId !== null) fed.add(`${m.loserNextMatchId}/${m.loserNextSlot}`);
    }
    s = s.map((m) => ({
      ...m,
      playerA: fed.has(`${m.id}/A`) ? null : m.playerA,
      playerB: fed.has(`${m.id}/B`) ? null : m.playerB,
    }));
    for (const m of old) {
      if (m.winnerId === null) continue;
      const cur = get(s, m.id);
      if (cur.playerA !== m.playerA || cur.playerB !== m.playerB) continue;
      const r = advance(s, m.id, m.id === flipId ? flipTo : m.winnerId);
      if (!r.ok) throw new Error(`replay refused ${m.id}: ${r.reason}`);
      s = r.rows;
    }
    return s;
  }

  function trial(n: number, mode: BracketMode, t: number) {
    const stats = { runs: 0, affected: 0, deep: 0, started: 0, third: 0, voided: 0, none: 0 };
    const rnd = lcg(n * 97 + t * 13 + (mode === 'byes' ? 1 : 2));
    let old = start(n, mode);
    const steps = Math.floor(rnd() * (old.length + 1));
    for (let i = 0; i < steps; i++) {
      const ready = readyMatches(old);
      if (ready.length === 0) break;
      const m = get(old, ready[Math.floor(rnd() * ready.length)]!);
      const r = advance(old, m.id, rnd() < 0.5 ? m.playerA! : m.playerB!);
      if (!r.ok) throw new Error('refused');
      old = r.rows;
    }
    const decided = old.filter((m) => matchStatus(m) === 'completed');
    if (decided.length === 0) return stats;
    const root = decided[Math.floor(rnd() * decided.length)]!;
    const other = root.winnerId === root.playerA ? root.playerB! : root.playerA!;
    const newWinner = rnd() < 0.8 ? other : root.winnerId!;
    const startedIds = new Set(old.filter((m) => matchStatus(m) !== 'completed' && rnd() < 0.5).map((m) => m.id));

    const result = knockOn(old, root.id, newWinner, startedIds);
    if (!result.ok) throw new Error(`refused: ${result.reason}`);
    const fresh = replay(old, root.id, newWinner);
    const diff = new Map<string, readonly [string | null, string | null, string | null, string | null]>();
    for (const m of old) {
      if (m.id === root.id) continue;
      const f = get(fresh, m.id);
      if (m.playerA !== f.playerA || m.playerB !== f.playerB) diff.set(m.id, [m.playerA, f.playerA, m.playerB, f.playerB]);
    }
    const reported = [...result.notStarted, ...result.started];
    expect(new Set(reported.map((m) => m.matchId))).toEqual(new Set(diff.keys()));
    expect(reported).toHaveLength(diff.size);
    expect(result.changed).toBe(newWinner !== root.winnerId);
    for (const m of reported) {
      const [oa, na, ob, nb] = diff.get(m.matchId)!;
      const bySlot = new Map(m.changes.map((c) => [c.slot, c]));
      expect(bySlot.has('A')).toBe(oa !== na);
      expect(bySlot.has('B')).toBe(ob !== nb);
      if (oa !== na) expect([bySlot.get('A')!.before, bySlot.get('A')!.after]).toEqual([oa, na]);
      if (ob !== nb) expect([bySlot.get('B')!.before, bySlot.get('B')!.after]).toEqual([ob, nb]);
      const was = get(old, m.matchId);
      expect(m.completed).toBe(matchStatus(was) === 'completed');
      expect(m.started).toBe(matchStatus(was) === 'completed' || startedIds.has(m.matchId));
    }
    expect(result.notStarted.every((m) => !m.started)).toBe(true);
    expect(result.started.every((m) => m.started)).toBe(true);

    stats.runs = 1;
    if (reported.length > 0) stats.affected = 1;
    if (reported.length >= 2) stats.deep = 1;
    if (result.started.length > 0) stats.started = 1;
    if (reported.some((m) => m.matchId === 'T1')) stats.third = 1;
    if (reported.some((m) => m.changes.some((c) => c.after === null && c.before !== null))) stats.voided = 1;
    if (!result.changed) stats.none = 1;
    return stats;
  }

  for (const mode of ['byes', 'play_in'] as BracketMode[]) {
    for (let n = 2; n <= 40; n++) {
      it(`BRK-005 AC3: ${mode}, n = ${n}: reported matches equal the replay difference`, () => {
        for (let t = 0; t < 6; t++) trial(n, mode, t);
      });
    }
  }

  it('BRK-005 AC3: the interesting cases occur in the runs (counted here, so it passes on its own)', () => {
    const total = { runs: 0, affected: 0, deep: 0, started: 0, third: 0, voided: 0, none: 0 };
    for (const mode of ['byes', 'play_in'] as BracketMode[]) {
      for (let n = 2; n <= 40; n++) {
        for (let t = 0; t < 6; t++) {
          const s = trial(n, mode, t);
          for (const k of Object.keys(total) as (keyof typeof total)[]) total[k] += s[k];
        }
      }
    }
    expect(total.runs).toBeGreaterThan(300);
    expect(total.affected).toBeGreaterThan(100);
    expect(total.deep).toBeGreaterThan(50);
    expect(total.started).toBeGreaterThan(50);
    expect(total.third).toBeGreaterThan(10);
    expect(total.voided).toBeGreaterThan(30);
    expect(total.none).toBeGreaterThan(10);
  }, 30_000);
});
