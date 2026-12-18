import { describe, expect, it } from 'vitest';
import { THIRD_PLACE_KEY } from './bracket';
import { BRACKET_MODES, planBracketMatches, previewBracket } from './bracketPreview';

const qs = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ seed: i + 1, playerId: `p${i + 1}`, groupId: `g${(i % 5) + 1}` }));

function previewOf(n: number) {
  const r = previewBracket(qs(n));
  if (!r.ok) throw new Error(r.reason);
  return r.preview;
}

describe('previewBracket (BRK-004 item 1)', () => {
  it('BRK-004 AC1: shows the bracket in mode byes (default) and play-in, with match counts per player under each', () => {
    const p = previewOf(10);
    expect(p.defaultMode).toBe('byes');
    expect(p.brackets.byes.mode).toBe('byes');
    expect(p.brackets.byes.size).toBe(16);
    expect(p.brackets.play_in.mode).toBe('play_in');
    expect(p.brackets.play_in.size).toBe(8);
    expect(p.players.map((x) => x.seed)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(p.players.map((x) => x.counts.byes.most)).toEqual([3, 3, 3, 3, 3, 3, 4, 4, 4, 4]);
    expect(p.players.map((x) => x.counts.play_in.most)).toEqual([3, 3, 3, 3, 3, 3, 4, 4, 4, 4]);
    expect(p.sameBracket).toBe(false);
  });

  it('BRK-004 AC1: the counts are the same in both modes for every number of qualifiers (shown once)', () => {
    for (let n = 2; n <= 40; n++) expect(previewOf(n).countsSameInBothModes).toBe(true);
  });

  it('BRK-004 AC1: a power of two builds the same bracket in both modes', () => {
    expect(previewOf(8).sameBracket).toBe(true);
    expect(previewOf(8).brackets.byes.matches.length).toBe(previewOf(8).brackets.play_in.matches.length);
  });

  it('BRK-004 AC1: fewer than two qualifiers and invalid seeds are refused with a reason, never thrown', () => {
    expect(previewBracket(qs(1))).toEqual({ ok: false, reason: 'too_few_qualifiers' });
    expect(previewBracket([])).toEqual({ ok: false, reason: 'too_few_qualifiers' });
    expect(previewBracket([{ seed: 1, playerId: 'a', groupId: null }, { seed: 3, playerId: 'b', groupId: null }])).toEqual({ ok: false, reason: 'invalid_qualifiers' });
    expect(previewBracket([{ seed: 1, playerId: 'a', groupId: null }, { seed: 2, playerId: 'a', groupId: null }])).toEqual({ ok: false, reason: 'invalid_qualifiers' });
  });

  it('BRK-004 AC1: the preview does not depend on the order of the input', () => {
    const forward = previewBracket(qs(7));
    const backward = previewBracket([...qs(7)].reverse());
    expect(backward).toEqual(forward);
  });
});

describe('planBracketMatches (BRK-004 item 3)', () => {
  it('BRK-004 AC3: every match with its links (winner goes to match X, slot A or B) by key, the final last', () => {
    for (const mode of BRACKET_MODES) {
      for (let n = 2; n <= 20; n++) {
        const plan = planBracketMatches(previewOf(n).brackets[mode]);
        const keys = new Set(plan.map((m) => m.key));
        expect(keys.size).toBe(plan.length);
        for (const m of plan) {
          if (m.nextMatchKey !== null) {
            expect(keys.has(m.nextMatchKey)).toBe(true);
            expect(['A', 'B']).toContain(m.nextSlot);
          } else {
            expect(m.nextSlot).toBeNull();
          }
          if (m.loserNextMatchKey !== null) expect(m.loserNextMatchKey).toBe(THIRD_PLACE_KEY);
        }
        // Exactly one match leads nowhere and receives no loser: the final, listed last.
        const last = plan[plan.length - 1]!;
        expect(last.nextMatchKey).toBeNull();
        expect(last.stage).toBe('main');
        // Each slot of each match is filled by one seed or one link, never two.
        for (const m of plan) {
          for (const slot of ['A', 'B'] as const) {
            const known = slot === 'A' ? m.playerAId : m.playerBId;
            const feeders = plan.filter((f) => (f.nextMatchKey === m.key && f.nextSlot === slot) || (f.loserNextMatchKey === m.key && f.loserNextSlot === slot));
            expect(feeders.length + (known === null ? 0 : 1)).toBe(1);
          }
        }
      }
    }
  });

  it('BRK-004 AC3: 5 qualifiers with byes: 3 matches known now (4-5 and the round 2 match of seeds 2 and 3), the rest wait', () => {
    const plan = planBracketMatches(previewOf(5).brackets.byes);
    const ready = plan.filter((m) => m.ready).map((m) => [m.playerAId, m.playerBId].sort());
    expect(ready).toEqual([['p4', 'p5'], ['p2', 'p3']]);
    expect(plan.filter((m) => !m.ready).every((m) => m.playerAId === null || m.playerBId === null)).toBe(true);
    expect(plan.some((m) => m.stage === 'third_place')).toBe(true);
  });

  it('BRK-004 AC3: each match carries its round, so its best-of can be the round\'s (play-in round 0, third place with the final)', () => {
    const plan = planBracketMatches(previewOf(10).brackets.play_in);
    expect(plan.filter((m) => m.stage === 'play_in').every((m) => m.round === 0)).toBe(true);
    const final = plan[plan.length - 1]!;
    expect(plan.find((m) => m.stage === 'third_place')!.round).toBe(final.round);
    expect(final.round).toBe(3);
  });

  it('BRK-004 AC3: two qualifiers make one final and no third-place match', () => {
    const plan = planBracketMatches(previewOf(2).brackets.byes);
    expect(plan).toHaveLength(1);
    expect(plan[0]!.ready).toBe(true);
    expect(plan[0]!.nextMatchKey).toBeNull();
  });
});
