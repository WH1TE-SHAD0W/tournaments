import { describe, expect, it } from 'vitest';
import { buildBracket, type Bracket, type BracketMode, type BracketQualifier } from './bracket';
import { compareModes } from './bracketCompare';
import type { FinishedMatch } from './groupTable';
import { qualifiers, type QualifiersResult, type RankedGroup } from './qualifiers';
import { groupTieToOpenTie, playInMatch, settlePlayIn } from './tieDecider';

const modes: BracketMode[] = ['byes', 'play_in'];

/** A finished 3-0 match; the loser's points per set differ by group so that tallies differ across groups. */
const win = (winner: string, loser: string, loserPoints: number): FinishedMatch => ({
  player1Id: winner,
  player2Id: loser,
  winnerId: winner,
  sets: [0, 1, 2].map(() => ({ player1Points: 11, player2Points: loserPoints })),
});

/** A group of `size` players `<id>1`..`<id>size` in finishing order with a full round-robin played. */
function group(groupId: string, size: number, loserPoints: number): RankedGroup {
  const ranking = Array.from({ length: size }, (_, i) => `${groupId}${i + 1}`);
  const matches: FinishedMatch[] = [];
  for (let i = 0; i < size; i++) for (let j = i + 1; j < size; j++) matches.push(win(ranking[i]!, ranking[j]!, loserPoints));
  return { groupId, ranking, matches, unresolvedTies: [] };
}

const groups = (count: number, size = 4): RankedGroup[] =>
  Array.from({ length: count }, (_, g) => group(String.fromCharCode(65 + g), size, g + 1));

function settled(r: ReturnType<typeof qualifiers>): Extract<QualifiersResult, { status: 'settled' }> {
  if (!r.ok || r.status !== 'settled') throw new Error(`not settled: ${r.ok ? r.status : r.error}`);
  return r;
}

const toBracketInput = (r: QualifiersResult): BracketQualifier[] =>
  r.qualifiers.map((q) => ({ seed: q.seed, playerId: q.playerId, groupId: q.groupId }));

/** Group-mates in a first match, counted straight from the matches (both players known). */
function firstMatchClashes(b: Bracket, groupOf: Map<string, string>): number {
  return b.matches.filter((m) => {
    if (m.stage === 'third_place' || (m.stage === 'main' && m.round > 1)) return false;
    return m.slotA.kind === 'seed' && m.slotB.kind === 'seed' && groupOf.get(m.slotA.playerId) === groupOf.get(m.slotB.playerId);
  }).length;
}

function build(r: QualifiersResult, mode: BracketMode) {
  const q = toBracketInput(r);
  const bracket = buildBracket(q, mode);
  return { bracket, clashes: firstMatchClashes(bracket, new Map(q.map((x) => [x.playerId, x.groupId!]))) };
}

describe('worked examples from docs/01-rules.md (RUL-011 AC6)', () => {
  it('RUL-011 AC6: 5 groups top 2: 10 qualifiers, bracket of 16, seeds 1 to 6 have byes', () => {
    const r = settled(qualifiers(groups(5), { perGroup: 2 }));
    expect(r.qualifiers).toHaveLength(10);
    const { bracket, clashes } = build(r, 'byes');
    expect(bracket.size).toBe(16);
    expect(bracket.byes).toEqual([1, 2, 3, 4, 5, 6]);
    expect(bracket.matches.filter((m) => m.round === 1)).toHaveLength(2); // 8v9 and 7v10
    expect(bracket.matches).toHaveLength(10); // 9 single-elimination matches and the third-place match
    expect(bracket.groupClashes).toBe(0);
    expect(clashes).toBe(0);
    // the same players, play-in mode: bracket of 8, seeds 7 to 10 play in
    const playIn = build(r, 'play_in');
    expect(playIn.bracket.size).toBe(8);
    expect(playIn.bracket.matches.filter((m) => m.stage === 'play_in')).toHaveLength(2);
    expect(playIn.clashes).toBe(0);
  });

  it('RUL-011 AC6: 3 groups top 2: 6 qualifiers, bracket of 8, seeds 1 and 2 have byes', () => {
    const r = settled(qualifiers(groups(3), { perGroup: 2 }));
    expect(r.qualifiers).toHaveLength(6);
    const { bracket, clashes } = build(r, 'byes');
    expect(bracket.size).toBe(8);
    expect(bracket.byes).toEqual([1, 2]);
    expect(bracket.groupClashes).toBe(0);
    expect(clashes).toBe(0);
    const playIn = build(r, 'play_in');
    expect(playIn.bracket.size).toBe(4);
    expect(playIn.bracket.matches.filter((m) => m.stage === 'play_in')).toHaveLength(2);
    expect(playIn.clashes).toBe(0);
  });

  it('RUL-011 AC6: the match counts of the two examples are the same in both modes (10 and 6 qualifiers)', () => {
    for (const [count, expected] of [[5, [3, 3, 3, 3, 3, 3, 4, 4, 4, 4]], [3, [2, 2, 3, 3, 3, 3]]] as const) {
      const r = settled(qualifiers(groups(count), { perGroup: 2 }));
      const c = compareModes(toBracketInput(r));
      expect(c.players.map((p) => p.counts.byes.most)).toEqual(expected);
      expect(c.players.map((p) => p.counts.play_in)).toEqual(c.players.map((p) => p.counts.byes));
    }
  });

  describe('7 groups top 2 with a tie for the last spot', () => {
    // Group D has two players level for second place; only one of the two qualifies, so the tie
    // decides who. The tie is settled by the play-in match (RUL-010), then the bracket is built.
    const tied = (): RankedGroup[] => groups(7).map((g) => (g.groupId === 'D' ? { ...g, unresolvedTies: [['D2', 'D3']] } : g));

    it('RUL-011 AC6: before the decider there are 13 qualifiers and the result says it is not final', () => {
      const r = qualifiers(tied(), { perGroup: 2 });
      if (!r.ok || r.status !== 'ties_to_settle') throw new Error('expected ties_to_settle');
      expect(r.qualifiers).toHaveLength(13);
      expect(r.qualifiers.map((q) => q.playerId)).not.toContain('D2');
      expect(r.qualifiers.map((q) => q.playerId)).not.toContain('D3');
      expect(r.groupTies).toEqual([
        { groupId: 'D', players: ['D2', 'D3'], positionFrom: 2, positionTo: 3, positionsCompared: 1, qualified: 1, heldBack: true },
      ]);
    });

    for (const winner of ['D2', 'D3'] as const) {
      it(`RUL-011 AC6: the play-in match is won by ${winner}: 14 qualifiers, bracket of 16, group-mates apart in both modes`, () => {
        const first = qualifiers(tied(), { perGroup: 2 });
        if (!first.ok || first.status !== 'ties_to_settle') throw new Error('expected ties_to_settle');
        const open = groupTieToOpenTie(first.groupTies[0]!);
        expect(open.spots).toBe(1);
        const planned = playInMatch(open);
        if (!planned.ok) throw new Error(planned.ok ? '' : planned.reason);
        const loser = winner === 'D2' ? 'D3' : 'D2';
        const result = settlePlayIn(open, {
          player1Id: planned.match.player1Id,
          player2Id: planned.match.player2Id,
          winnerId: winner,
          sets: [0, 1, 2].map(() => ({ player1Points: 11, player2Points: 6 })),
        });
        if (!result.ok) throw new Error(result.reason);
        expect(result.status).toBe('settled');
        expect(result.settled).toEqual([[{ playerId: winner, groupId: 'D' }]]);
        expect(result.eliminated).toEqual([[{ playerId: loser, groupId: 'D' }]]);

        // write the order into the group's ranking, drop the tie, run qualifiers again
        const again = groups(7).map((g) => (g.groupId === 'D' ? { ...g, ranking: ['D1', winner, loser, 'D4'] } : g));
        const r = settled(qualifiers(again, { perGroup: 2 }));
        expect(r.qualifiers).toHaveLength(14);
        expect(r.qualifiers.map((q) => q.playerId)).toContain(winner);
        expect(r.qualifiers.map((q) => q.playerId)).not.toContain(loser);
        expect(r.qualifiers.map((q) => q.seed)).toEqual(Array.from({ length: 14 }, (_, i) => i + 1));

        for (const mode of modes) {
          const { bracket, clashes } = build(r, mode);
          expect(bracket.groupClashes).toBe(0);
          expect(clashes).toBe(0);
          if (mode === 'byes') {
            expect(bracket.size).toBe(16);
            expect(bracket.byes).toEqual([1, 2]);
          } else {
            expect(bracket.size).toBe(8);
            expect(bracket.matches.filter((m) => m.stage === 'play_in')).toHaveLength(6);
          }
        }
        // both modes give every player the same numbers of matches
        const c = compareModes(toBracketInput(r));
        expect(c.sameBracket).toBe(false);
        expect(c.players.map((p) => p.counts.byes.most)).toEqual([3, 3, ...Array(12).fill(4)]);
        expect(c.players.map((p) => p.counts.play_in)).toEqual(c.players.map((p) => p.counts.byes));
      });
    }
  });
});
