import { describe, expect, it } from 'vitest';
import { buildBracket, type BracketMode } from './bracket';
import { advance, readyMatches, startBracket, type BracketState } from './bracketAdvance';
import { compareModes } from './bracketCompare';

const qs = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ seed: i + 1, playerId: `p${i + 1}`, groupId: null }));
const start = (n: number, mode: BracketMode = 'byes') => startBracket(buildBracket(qs(n), mode));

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

const get = (s: BracketState, key: string) => s.matches.find((m) => m.key === key)!;

describe('advance (BRK-005)', () => {
  it('BRK-005 AC1: at the start the matches with two known players are ready (byes, 6 qualifiers)', () => {
    const s = start(6);
    expect(readyMatches(s)).toEqual(['R1M2', 'R1M4']); // seeds 1 and 2 have byes
    expect(s.matches.filter((m) => m.status === 'waiting').map((m) => m.key)).toEqual(['R2M1', 'R2M2', 'T1', 'R3M1']);
  });

  it('BRK-005 AC1: the winner fills the linked slot, keeps the origin of the slot and reports what became ready', () => {
    const s = start(4); // R1M1 (1v4), R1M2 (2v3), T1, final R2M1
    expect(readyMatches(s)).toEqual(['R1M1', 'R1M2']);
    const r1 = must(advance(s, 'R1M1', 'p4'));
    expect(r1.ready).toEqual([]);
    expect(r1.filled).toEqual([
      { matchKey: 'R2M1', slot: 'A', player: { seed: 4, playerId: 'p4' }, as: 'winner' },
      { matchKey: 'T1', slot: 'A', player: { seed: 1, playerId: 'p1' }, as: 'loser' },
    ]);
    expect(get(r1.state, 'R2M1').slotA).toEqual({ source: { kind: 'winner', matchKey: 'R1M1' }, player: { seed: 4, playerId: 'p4' } });
    const r2 = must(advance(r1.state, 'R1M2', 'p2'));
    expect(r2.ready).toEqual(['T1', 'R2M1']);
    expect(get(r2.state, 'T1')).toMatchObject({ status: 'ready', slotB: { source: { kind: 'loser', matchKey: 'R1M2' }, player: { seed: 3 } } });
  });

  it('BRK-005 AC2: the semi-final losers fill the third-place match, and the final decides the champion', () => {
    let s = start(4);
    for (const [key, w] of [['R1M1', 'p1'], ['R1M2', 'p3']] as const) s = must(advance(s, key, w)).state;
    const t = get(s, 'T1');
    expect([t.slotA.player?.playerId, t.slotB.player?.playerId]).toEqual(['p4', 'p2']);
    s = must(advance(s, 'T1', 'p2')).state;
    expect(s.championId).toBeNull();
    s = must(advance(s, 'R2M1', 'p3')).state;
    expect(s.championId).toBe('p3');
    expect(readyMatches(s)).toEqual([]);
  });

  it('BRK-005 AC1: a bye is not a match: seed 1 with 3 qualifiers waits in the final; no third-place match exists', () => {
    const s = start(3);
    expect(s.matches.map((m) => m.key)).toEqual(['R1M2', 'R2M1']);
    expect(get(s, 'R2M1')).toMatchObject({ status: 'waiting', slotA: { player: { seed: 1 } }, slotB: { player: null } });
    const r = must(advance(s, 'R1M2', 'p3'));
    expect(r.filled).toHaveLength(1);
    expect(r.ready).toEqual(['R2M1']);
  });

  it('BRK-005 AC1: 2 qualifiers are a single final', () => {
    const r = must(advance(start(2), 'R1M1', 'p2'));
    expect(r.filled).toEqual([]);
    expect(r.state.championId).toBe('p2');
  });

  it('BRK-005 AC1: play-in matches are ready first and feed main round 1 like any other', () => {
    const s = start(5, 'play_in'); // 4v5 play-in, main: 1 v ?, 2 v 3
    expect(readyMatches(s)).toEqual(['P1', 'R1M2']);
    const r = must(advance(s, 'P1', 'p5'));
    expect(r.filled[0]).toMatchObject({ player: { seed: 5 }, as: 'winner' });
    expect(r.ready).toHaveLength(1);
    expect(get(r.state, r.ready[0]!).slotB.source).toEqual({ kind: 'winner', matchKey: 'P1' });
  });

  it('BRK-005 AC1: refusals have typed reasons and never throw', () => {
    const s = deepFreeze(start(4));
    expect(advance(s, 'nope', 'p1')).toEqual({ ok: false, reason: 'unknown_match' });
    expect(advance(s, 'R2M1', 'p1')).toEqual({ ok: false, reason: 'players_not_known' });
    expect(advance(s, 'T1', 'p1')).toEqual({ ok: false, reason: 'players_not_known' });
    expect(advance(s, 'R1M1', 'p2')).toEqual({ ok: false, reason: 'winner_not_in_match' });
    expect(advance(s, 'R1M1', '')).toEqual({ ok: false, reason: 'winner_not_in_match' });
    const done = must(advance(s, 'R1M1', 'p1')).state;
    expect(advance(done, 'R1M1', 'p4')).toEqual({ ok: false, reason: 'already_decided' });
  });

  it('BRK-005 AC1: a slot already held by somebody else is refused and nothing changes', () => {
    const s = start(4);
    const bad: BracketState = {
      ...s,
      matches: s.matches.map((m) =>
        m.key === 'R2M1' ? { ...m, slotA: { ...m.slotA, player: { seed: 2, playerId: 'p2' } } } : m,
      ),
    };
    expect(advance(bad, 'R1M1', 'p1')).toEqual({ ok: false, reason: 'slot_taken' });
  });

  it('BRK-005 AC1: the same result twice changes nothing, and the input is never modified', () => {
    const s = deepFreeze(start(8));
    const once = must(advance(s, 'R1M1', 'p1'));
    const twice = must(advance(deepFreeze(once.state), 'R1M1', 'p1'));
    expect(twice.changed).toBe(false);
    expect(twice.state).toBe(once.state);
    expect(twice.filled).toEqual([]);
    expect(twice.ready).toEqual([]);
    expect(readyMatches(s)).toContain('R1M1');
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

  const seen = { withByes: 0, withPlayIn: 0, withThird: 0, upsets: 0, noThird: 0, runs: 0 };

  for (const mode of ['byes', 'play_in'] as const) {
    for (let n = 2; n <= 64; n++) {
      it(`BRK-005 AC1/AC2: ${mode}, n = ${n}: random results always end with one champion`, () => {
        const rnd = lcg(n * 31 + (mode === 'byes' ? 1 : 2));
        const bracket = buildBracket(qs(n), mode);
        const compare = compareModes(qs(n)).players;
        let state = startBracket(bracket);
        const played = new Map<string, number>();
        let steps = 0;
        for (let ready = readyMatches(state); ready.length > 0; ready = readyMatches(state)) {
          const key = ready[Math.floor(rnd() * ready.length)]!;
          const m = get(state, key);
          const [a, b] = [m.slotA.player!, m.slotB.player!];
          const winner = rnd() < 0.5 ? a : b;
          if (winner.seed > Math.min(a.seed, b.seed)) seen.upsets++;
          const r = must(advance(state, key, winner.playerId));
          state = r.state;
          for (const p of [a, b]) played.set(p.playerId, (played.get(p.playerId) ?? 0) + 1);
          expect(++steps).toBeLessThanOrEqual(bracket.matches.length);
        }
        seen.runs++;
        // every match is decided, one champion
        expect(state.matches.every((m) => m.status === 'completed')).toBe(true);
        expect(state.championId).not.toBeNull();
        expect(steps).toBe(bracket.matches.length);
        // a match is played once; the byes are not matches, so everybody plays as many as the table says
        for (const p of compare) {
          const count = played.get(p.playerId) ?? 0;
          expect(count).toBeGreaterThanOrEqual(p.counts[mode].fewest);
          expect(count).toBeLessThanOrEqual(p.counts[mode].most);
        }
        expect(played.get(state.championId!)).toBe(compare.find((p) => p.playerId === state.championId)!.counts[mode].most);
        // the third-place match holds exactly the two losing semi-finalists
        const third = state.matches.find((m) => m.stage === 'third_place');
        const semis = bracket.matches.filter((m) => m.loserNextMatchKey !== null).map((m) => get(state, m.key));
        if (n >= 4) {
          seen.withThird++;
          expect(third).toBeDefined();
          expect([third!.slotA.player!.playerId, third!.slotB.player!.playerId]).toEqual(semis.map((m) => m.loserId));
          expect(semis).toHaveLength(2);
        } else {
          seen.noThird++;
          expect(third).toBeUndefined();
        }
        if (bracket.byes.length > 0) seen.withByes++;
        if (bracket.matches.some((m) => m.stage === 'play_in')) seen.withPlayIn++;
      });
    }
  }

  it('BRK-005 AC1/AC2: the interesting cases did occur in the runs above', () => {
    expect(seen.runs).toBe(126);
    expect(seen.withByes).toBeGreaterThan(30);
    expect(seen.withPlayIn).toBeGreaterThan(30);
    expect(seen.withThird).toBe(122);
    expect(seen.noThird).toBe(4);
    expect(seen.upsets).toBeGreaterThan(1000);
  });
});
