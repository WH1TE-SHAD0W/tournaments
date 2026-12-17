import { describe, expect, it } from 'vitest';
import { buildBracket, type Bracket, type BracketMode } from './bracket';
import { advance, champion, matchStatus, readyMatches, rowsFromBracket, type MatchRow } from './bracketAdvance';
import { compareModes } from './bracketCompare';

const qs = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ seed: i + 1, playerId: `p${i + 1}`, groupId: null }));
const start = (n: number, mode: BracketMode = 'byes'): readonly MatchRow[] => rowsFromBracket(buildBracket(qs(n), mode));

function deepFreeze<T>(x: T): T {
  if (x && typeof x === 'object') {
    Object.freeze(x);
    for (const v of Object.values(x)) deepFreeze(v);
  }
  return x;
}

function must(r: ReturnType<typeof advance>) {
  if (!r.ok) throw new Error(`refused: ${r.reason}`);
  return r;
}

const get = (rows: readonly MatchRow[], id: string) => rows.find((m) => m.id === id)!;

describe('advance (BRK-005)', () => {
  it('BRK-005 AC1: at the start the matches with two known players are ready (byes, 6 qualifiers)', () => {
    const rows = start(6); // pairs 4v5 and 3v6 are played, seeds 1 and 2 wait for the winners
    expect(readyMatches(rows)).toEqual(['R1M2', 'R1M4']);
    expect(rows.filter((m) => matchStatus(m) === 'waiting').map((m) => m.id)).toEqual(['R2M1', 'R2M2', 'T1', 'R3M1']);
  });

  it('BRK-005 AC1: two byes that meet: with 5 qualifiers seeds 2 and 3 are ready in round 2 from the start', () => {
    const rows = start(5);
    expect(readyMatches(rows)).toEqual(['R1M2', 'R2M2']);
    expect(get(rows, 'R2M2')).toMatchObject({ playerA: 'p2', playerB: 'p3' });
    expect(get(rows, 'R2M1')).toMatchObject({ playerA: 'p1', playerB: null });
  });

  it('BRK-005 AC1: the winner fills the linked slot and reports what became ready', () => {
    const rows = start(4); // R1M1 (1v4), R1M2 (2v3), T1, final R2M1
    expect(readyMatches(rows)).toEqual(['R1M1', 'R1M2']);
    const r1 = must(advance(rows, 'R1M1', 'p4'));
    expect(r1.ready).toEqual([]);
    expect(r1.filled).toEqual([
      { matchId: 'R2M1', slot: 'A', playerId: 'p4', as: 'winner' },
      { matchId: 'T1', slot: 'A', playerId: 'p1', as: 'loser' },
    ]);
    const r2 = must(advance(r1.rows, 'R1M2', 'p2'));
    expect(r2.ready).toEqual(['T1', 'R2M1']);
    expect(get(r2.rows, 'T1')).toMatchObject({ playerA: 'p1', playerB: 'p3' });
  });

  it('BRK-005 AC2: the semi-final losers fill the third-place match, and the final decides the champion', () => {
    let rows: readonly MatchRow[] = start(4);
    for (const [id, w] of [['R1M1', 'p1'], ['R1M2', 'p3']] as const) rows = must(advance(rows, id, w)).rows;
    expect(get(rows, 'T1')).toMatchObject({ playerA: 'p4', playerB: 'p2' });
    rows = must(advance(rows, 'T1', 'p2')).rows;
    expect(champion(rows)).toBeNull();
    rows = must(advance(rows, 'R2M1', 'p3')).rows;
    expect(champion(rows)).toBe('p3');
    expect(readyMatches(rows)).toEqual([]);
  });

  it('BRK-005 AC1: with 3 qualifiers there are two matches, the final waits for the first match, and no third-place match', () => {
    const rows = start(3);
    expect(rows.map((m) => m.id)).toEqual(['R1M2', 'R2M1']);
    expect(get(rows, 'R2M1')).toMatchObject({ playerA: 'p1', playerB: null });
    const r = must(advance(rows, 'R1M2', 'p3'));
    expect(r.filled).toEqual([{ matchId: 'R2M1', slot: 'B', playerId: 'p3', as: 'winner' }]);
    expect(r.ready).toEqual(['R2M1']);
  });

  it('BRK-005 AC1: 2 qualifiers are a single final', () => {
    const r = must(advance(start(2), 'R1M1', 'p2'));
    expect(r.filled).toEqual([]);
    expect(champion(r.rows)).toBe('p2');
  });

  it('BRK-005 AC1: play-in matches are ready first and feed main round 1 like any other', () => {
    const rows = start(5, 'play_in'); // 4v5 play-in, main: 1 v winner, 2 v 3
    expect(readyMatches(rows)).toEqual(['P1', 'R1M2']);
    const r = must(advance(rows, 'P1', 'p5'));
    expect(r.filled).toEqual([{ matchId: 'R1M1', slot: 'B', playerId: 'p5', as: 'winner' }]);
    expect(r.ready).toEqual(['R1M1']);
  });

  it('BRK-005 AC1: refusals have typed reasons and never throw', () => {
    const rows = deepFreeze(start(4));
    expect(advance(rows, 'nope', 'p1')).toEqual({ ok: false, reason: 'unknown_match' });
    expect(advance(rows, 'R2M1', 'p1')).toEqual({ ok: false, reason: 'players_not_known' });
    expect(advance(rows, 'T1', 'p1')).toEqual({ ok: false, reason: 'players_not_known' });
    expect(advance(rows, 'R1M1', 'p2')).toEqual({ ok: false, reason: 'winner_not_in_match' });
    expect(advance(rows, 'R1M1', '')).toEqual({ ok: false, reason: 'winner_not_in_match' });
    const done = must(advance(rows, 'R1M1', 'p1')).rows;
    expect(advance(done, 'R1M1', 'p4')).toEqual({ ok: false, reason: 'already_decided' });
  });

  it('BRK-005 AC1: a slot held by somebody else, and a link to a match that is not there, are refused', () => {
    const rows = start(4);
    const taken = rows.map((m) => (m.id === 'R2M1' ? { ...m, playerA: 'p2' } : m));
    expect(advance(taken, 'R1M1', 'p1')).toEqual({ ok: false, reason: 'slot_taken' });
    const missing = rows.filter((m) => m.id !== 'T1');
    expect(advance(missing, 'R1M1', 'p1')).toEqual({ ok: false, reason: 'missing_target' });
    // a next match without a slot, and a slot without a next match (winner and loser links)
    const noSlot = rows.map((m) => (m.id === 'R1M1' ? { ...m, nextSlot: null } : m));
    expect(advance(noSlot, 'R1M1', 'p1')).toEqual({ ok: false, reason: 'invalid_link' });
    const noLoserSlot = rows.map((m) => (m.id === 'R1M1' ? { ...m, loserNextSlot: null } : m));
    expect(advance(noLoserSlot, 'R1M1', 'p1')).toEqual({ ok: false, reason: 'invalid_link' });
    const slotOnly = rows.map((m) => (m.id === 'R1M1' ? { ...m, nextMatchId: null } : m));
    expect(advance(slotOnly, 'R1M1', 'p1')).toEqual({ ok: false, reason: 'invalid_link' });
    const loserSlotOnly = rows.map((m) => (m.id === 'R1M1' ? { ...m, loserNextMatchId: null } : m));
    expect(advance(loserSlotOnly, 'R1M1', 'p1')).toEqual({ ok: false, reason: 'invalid_link' });
  });

  it('BRK-005 AC1: the same result twice changes nothing, and the input is never modified', () => {
    const rows = deepFreeze(start(8));
    const once = must(advance(rows, 'R1M1', 'p1'));
    const twice = must(advance(deepFreeze(once.rows), 'R1M1', 'p1'));
    expect(twice.changed).toBe(false);
    expect(twice.rows).toBe(once.rows);
    expect(twice.filled).toEqual([]);
    expect(twice.ready).toEqual([]);
    expect(readyMatches(rows)).toContain('R1M1');
  });

  it('BRK-005 AC1: a result stored before advance is called still moves the winner on', () => {
    const rows = start(4).map((m) => (m.id === 'R1M1' ? { ...m, winnerId: 'p1' } : m));
    const r = must(advance(rows, 'R1M1', 'p1'));
    expect(r.changed).toBe(true);
    expect(r.filled.map((f) => [f.matchId, f.playerId])).toEqual([['R2M1', 'p1'], ['T1', 'p4']]);
    expect(must(advance(r.rows, 'R1M1', 'p1')).changed).toBe(false);
  });

  it('BRK-005 AC1: links are followed by id, not by the position of a row', () => {
    const rows = start(8);
    const shuffled = [...rows].reverse();
    const a = must(advance(rows, 'R1M1', 'p1'));
    const b = must(advance(shuffled, 'R1M1', 'p1'));
    expect(b.filled).toEqual(a.filled);
    expect([...b.rows].sort((x, y) => x.id.localeCompare(y.id))).toEqual([...a.rows].sort((x, y) => x.id.localeCompare(y.id)));
  });
});

describe('advance property: whole brackets (BRK-005 AC1, AC2)', () => {
  function lcg(seed: number): () => number {
    let x = seed >>> 0;
    return () => {
      x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
      return x / 2 ** 32;
    };
  }

  /** Where every slot must stand, from the results recorded in the test itself. */
  function expectSlots(bracket: Bracket, rows: readonly MatchRow[], results: Map<string, { winner: string; loser: string }>) {
    const byId = new Map(rows.map((m) => [m.id, m]));
    for (const def of bracket.matches) {
      const row = byId.get(def.key)!;
      const player = (s: (typeof def)['slotA']): string | null =>
        s.kind === 'seed' ? s.playerId : (s.kind === 'winner' ? results.get(s.matchKey)?.winner : results.get(s.matchKey)?.loser) ?? null;
      // plain comparison: this runs after every step of every run, so no expect() here
      const want = [player(def.slotA), player(def.slotB), results.get(def.key)?.winner ?? null];
      if (row.playerA !== want[0] || row.playerB !== want[1] || row.winnerId !== want[2]) {
        throw new Error(`slot mismatch in ${def.key}: ${JSON.stringify([row.playerA, row.playerB, row.winnerId])} vs ${JSON.stringify(want)}`);
      }
    }
  }

  function simulate(n: number, mode: BracketMode) {
    const stats = { byes: 0, playIn: 0, third: 0, noThird: 0, upsets: 0 };
    const rnd = lcg(n * 31 + (mode === 'byes' ? 1 : 2));
    const bracket = buildBracket(qs(n), mode);
    const compare = compareModes(qs(n)).players;
    let rows: readonly MatchRow[] = rowsFromBracket(bracket);
    const results = new Map<string, { winner: string; loser: string }>();
    const played = new Map<string, number>();
    expectSlots(bracket, rows, results);
    for (let ready = readyMatches(rows); ready.length > 0; ready = readyMatches(rows)) {
      const id = ready[Math.floor(rnd() * ready.length)]!;
      const m = get(rows, id);
      const [a, b] = [m.playerA!, m.playerB!];
      const [winner, loser] = rnd() < 0.5 ? [a, b] : [b, a];
      if (Number(winner.slice(1)) > Number(loser.slice(1))) stats.upsets++;
      rows = must(advance(rows, id, winner)).rows;
      results.set(id, { winner, loser });
      for (const p of [a, b]) played.set(p, (played.get(p) ?? 0) + 1);
      expectSlots(bracket, rows, results);
    }
    expect(results.size).toBe(bracket.matches.length);
    expect(rows.every((m) => matchStatus(m) === 'completed')).toBe(true);
    const final = bracket.matches[bracket.matches.length - 1]!;
    expect(champion(rows)).toBe(results.get(final.key)!.winner);
    for (const p of compare) {
      const count = played.get(p.playerId) ?? 0;
      expect(count).toBeGreaterThanOrEqual(p.counts[mode].fewest);
      expect(count).toBeLessThanOrEqual(p.counts[mode].most);
    }
    expect(played.get(champion(rows)!)).toBe(compare.find((p) => p.playerId === champion(rows))!.counts[mode].most);
    const semis = bracket.matches.filter((m) => m.loserNextMatchKey !== null);
    const third = rows.find((m) => m.id === 'T1');
    if (n >= 4) {
      stats.third++;
      expect(semis).toHaveLength(2);
      expect([third!.playerA, third!.playerB]).toEqual(semis.map((m) => results.get(m.key)!.loser));
    } else {
      stats.noThird++;
      expect(third).toBeUndefined();
    }
    if (bracket.byes.length > 0) stats.byes++;
    if (bracket.matches.some((m) => m.stage === 'play_in')) stats.playIn++;
    return stats;
  }

  for (const mode of ['byes', 'play_in'] as const) {
    for (let n = 2; n <= 64; n++) {
      it(`BRK-005 AC1/AC2: ${mode}, n = ${n}: every slot holds the recorded winner or loser of its source; one champion`, () => {
        simulate(n, mode);
      });
    }
  }

  it('BRK-005 AC1/AC2: the interesting cases occur in the runs (counted here, so it passes on its own)', () => {
    const total = { byes: 0, playIn: 0, third: 0, noThird: 0, upsets: 0 };
    let runs = 0;
    for (const mode of ['byes', 'play_in'] as const) {
      for (let n = 2; n <= 64; n++) {
        const s = simulate(n, mode);
        runs++;
        for (const k of Object.keys(total) as (keyof typeof total)[]) total[k] += s[k];
      }
    }
    expect(runs).toBe(126);
    expect(total.byes).toBeGreaterThan(30);
    expect(total.playIn).toBeGreaterThan(30);
    expect(total.third).toBe(122);
    expect(total.noThird).toBe(4);
    expect(total.upsets).toBeGreaterThan(1000);
  }, 30_000);
});
