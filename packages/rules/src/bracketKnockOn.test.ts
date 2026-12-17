import { describe, expect, it } from 'vitest';
import { buildBracket, type BracketMode } from './bracket';
import { advance, readyMatches, startBracket, type BracketState } from './bracketAdvance';
import { knockOn } from './bracketKnockOn';

const qs = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ seed: i + 1, playerId: `p${i + 1}`, groupId: null }));

function play(state: BracketState, results: readonly (readonly [string, string])[]): BracketState {
  let s = state;
  for (const [key, winner] of results) {
    const r = advance(s, key, winner);
    if (!r.ok) throw new Error(`refused ${key}: ${r.reason}`);
    s = r.state;
  }
  return s;
}

const get = (s: BracketState, key: string) => s.matches.find((m) => m.key === key)!;
const id = (p: { playerId: string } | null) => p?.playerId ?? null;

describe('knockOn (BRK-005 item 3, SCO-012 item 3)', () => {
  // 8 players: R1M1 1v8, R1M2 4v5, R1M3 2v7, R1M4 3v6, semis R2M1 (R1M1 v R1M2), R2M2, T1, final R3M1
  const full = (): BracketState =>
    play(startBracket(buildBracket(qs(8))), [
      ['R1M1', 'p1'], ['R1M2', 'p4'], ['R1M3', 'p2'], ['R1M4', 'p3'],
      ['R2M1', 'p1'], ['R2M2', 'p2'],
    ]);

  it('BRK-005 AC3: the same winner has no effect', () => {
    expect(knockOn(full(), 'R1M1', 'p1')).toEqual({ ok: true, changed: false, notStarted: [], started: [] });
  });

  const p = (n: number) => ({ seed: n, playerId: `p${n}` });

  it('BRK-005 AC3: a new winner of a first-round match reaches the semi-final, the third-place match and the final', () => {
    const s = full();
    const r = knockOn(s, 'R1M1', 'p8');
    if (!r.ok) throw new Error('refused');
    // R2M1 was decided (p1 won): that result is void, so what it fed (T1, the final) is unknown
    expect(r.started.map((m) => m.matchKey)).toEqual(['R2M1']);
    expect(r.started[0]).toMatchObject({ completed: true, started: true });
    expect(r.started[0]!.changes).toEqual([{ slot: 'A', before: p(1), after: p(8) }]);
    expect(r.notStarted.map((m) => m.matchKey)).toEqual(['T1', 'R3M1']);
    expect(r.notStarted[0]!.changes).toEqual([{ slot: 'A', before: p(4), after: null }]);
    expect(r.notStarted[1]!.changes).toEqual([{ slot: 'A', before: p(1), after: null }]);
    expect(r.notStarted[1]).toMatchObject({ started: false, completed: false });
    // reading is not applying
    expect(get(s, 'R1M1').winnerId).toBe('p1');
  });

  it('BRK-005 AC3: a match that has started is listed apart from those that have not', () => {
    const r = knockOn(full(), 'R1M1', 'p8', new Set(['T1']));
    if (!r.ok) throw new Error('refused');
    expect(r.started.map((m) => m.matchKey)).toEqual(['R2M1', 'T1']);
    expect(r.started[1]).toMatchObject({ started: true, completed: false });
    expect(r.notStarted.map((m) => m.matchKey)).toEqual(['R3M1']);
  });

  it('BRK-005 AC3: swapping a semi-final-feeding winner swaps the players in the third-place match and the final', () => {
    const s = play(startBracket(buildBracket(qs(4))), [['R1M1', 'p1']]);
    const r = knockOn(s, 'R1M1', 'p4');
    if (!r.ok) throw new Error('refused');
    expect(r.started).toEqual([]);
    expect(r.notStarted.map((m) => [m.matchKey, m.changes])).toEqual([
      ['T1', [{ slot: 'A', before: p(4), after: p(1) }]],
      ['R2M1', [{ slot: 'A', before: p(1), after: p(4) }]],
    ]);
  });

  it('BRK-005 AC3: a winner who had already lost the next match: that result becomes wrong too', () => {
    // p1 beats p8, p4 beats p5, and p4 beats p1 in the semi-final
    const s = play(startBracket(buildBracket(qs(8))), [['R1M1', 'p1'], ['R1M2', 'p4'], ['R2M1', 'p4']]);
    const r = knockOn(s, 'R1M1', 'p8');
    if (!r.ok) throw new Error('refused');
    // R2M1 had p1 v p4 and p4 won; now p8 v p4, so the result is void and R3M1 loses its slot A (p4)
    expect(r.started.map((m) => m.matchKey)).toEqual(['R2M1']);
    expect(r.started[0]!.changes).toEqual([{ slot: 'A', before: p(1), after: p(8) }]);
    expect(r.notStarted.map((m) => [m.matchKey, m.changes])).toEqual([
      ['T1', [{ slot: 'A', before: p(1), after: null }]],
      ['R3M1', [{ slot: 'A', before: p(4), after: null }]],
    ]);
  });

  it('BRK-005 AC3: refusals are typed', () => {
    const s = full();
    expect(knockOn(s, 'nope', 'p1')).toEqual({ ok: false, reason: 'unknown_match' });
    expect(knockOn(s, 'R3M1', 'p1')).toEqual({ ok: false, reason: 'not_decided' });
    expect(knockOn(s, 'R1M1', 'p4')).toEqual({ ok: false, reason: 'winner_not_in_match' });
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

  /** Replays the recorded results of `old` on a fresh bracket, flipping one; a result whose players differ is dropped. */
  function replay(old: BracketState, flipKey: string, flipTo: string): BracketState {
    let s = startBracket(old.bracket);
    old.matches.forEach((m, i) => {
      if (m.winnerId === null) return;
      const cur = s.matches[i]!;
      const sameAs = (x: { playerId: string } | null, y: { playerId: string } | null) => id(x) === id(y);
      if (!sameAs(cur.slotA.player, m.slotA.player) || !sameAs(cur.slotB.player, m.slotB.player)) return;
      const r = advance(s, m.key, m.key === flipKey ? flipTo : m.winnerId);
      if (!r.ok) throw new Error(`replay refused ${m.key}: ${r.reason}`);
      s = r.state;
    });
    return s;
  }

  const seen = { runs: 0, affected: 0, deep: 0, started: 0, third: 0, voided: 0, none: 0 };

  for (const mode of ['byes', 'play_in'] as BracketMode[]) {
    for (let n = 2; n <= 40; n++) {
      it(`BRK-005 AC3: ${mode}, n = ${n}: reported matches equal the replay difference`, () => {
        for (let trial = 0; trial < 6; trial++) {
          const rnd = lcg(n * 97 + trial * 13 + (mode === 'byes' ? 1 : 2));
          const bracket = buildBracket(qs(n), mode);
          let old = startBracket(bracket);
          // play a random part of the bracket
          const steps = Math.floor(rnd() * (bracket.matches.length + 1));
          for (let i = 0; i < steps; i++) {
            const ready = readyMatches(old);
            if (ready.length === 0) break;
            const m = get(old, ready[Math.floor(rnd() * ready.length)]!);
            const w = rnd() < 0.5 ? m.slotA.player! : m.slotB.player!;
            const r = advance(old, m.key, w.playerId);
            if (!r.ok) throw new Error('refused');
            old = r.state;
          }
          const decided = old.matches.filter((m) => m.status === 'completed');
          if (decided.length === 0) continue;
          const root = decided[Math.floor(rnd() * decided.length)]!;
          const newWinner = rnd() < 0.8 ? (root.winnerId === root.slotA.player!.playerId ? root.slotB.player! : root.slotA.player!) : { playerId: root.winnerId! };
          // some undecided matches count as started
          const startedKeys = new Set(old.matches.filter((m) => m.status !== 'completed' && rnd() < 0.5).map((m) => m.key));

          const result = knockOn(old, root.key, newWinner.playerId, startedKeys);
          if (!result.ok) throw new Error(`refused: ${result.reason}`);
          const fresh = replay(old, root.key, newWinner.playerId);
          const expectedDiff = new Map<string, [string | null, string | null, string | null, string | null]>();
          old.matches.forEach((m, i) => {
            if (m.key === root.key) return;
            const f = fresh.matches[i]!;
            if (id(m.slotA.player) !== id(f.slotA.player) || id(m.slotB.player) !== id(f.slotB.player)) {
              expectedDiff.set(m.key, [id(m.slotA.player), id(f.slotA.player), id(m.slotB.player), id(f.slotB.player)]);
            }
          });
          const reported = [...result.notStarted, ...result.started];
          expect(new Set(reported.map((m) => m.matchKey))).toEqual(new Set(expectedDiff.keys()));
          expect(reported).toHaveLength(expectedDiff.size);
          expect(result.changed).toBe(newWinner.playerId !== root.winnerId);
          for (const m of reported) {
            const [oa, na, ob, nb] = expectedDiff.get(m.matchKey)!;
            const bySlot = new Map(m.changes.map((c) => [c.slot, c]));
            if (oa !== na) expect([id(bySlot.get('A')!.before), id(bySlot.get('A')!.after)]).toEqual([oa, na]);
            if (ob !== nb) expect([id(bySlot.get('B')!.before), id(bySlot.get('B')!.after)]).toEqual([ob, nb]);
            expect(bySlot.has('A')).toBe(oa !== na);
            expect(bySlot.has('B')).toBe(ob !== nb);
            // classification
            const old1 = get(old, m.matchKey);
            expect(m.completed).toBe(old1.status === 'completed');
            expect(m.started).toBe(old1.status === 'completed' || startedKeys.has(m.matchKey));
          }
          expect(result.notStarted.every((m) => !m.started)).toBe(true);
          expect(result.started.every((m) => m.started)).toBe(true);

          seen.runs++;
          if (reported.length > 0) seen.affected++;
          if (reported.length >= 2) seen.deep++;
          if (result.started.length > 0) seen.started++;
          if (reported.some((m) => m.matchKey === 'T1')) seen.third++;
          if (reported.some((m) => m.changes.some((c) => c.after === null && c.before !== null))) seen.voided++;
          if (!result.changed) seen.none++;
        }
      });
    }
  }

  it('BRK-005 AC3: the interesting cases did occur', () => {
    expect(seen.runs).toBeGreaterThan(300);
    expect(seen.affected).toBeGreaterThan(100);
    expect(seen.deep).toBeGreaterThan(50);
    expect(seen.started).toBeGreaterThan(50);
    expect(seen.third).toBeGreaterThan(10);
    expect(seen.voided).toBeGreaterThan(30);
    expect(seen.none).toBeGreaterThan(10);
  });
});
