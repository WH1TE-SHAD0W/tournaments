import { describe, expect, it } from 'vitest';
import { buildBracket, type Bracket, type BracketMode, type BracketQualifier } from './bracket';
import { compareModes } from './bracketCompare';
import type { FinishedMatch } from './groupTable';
import { rankGroup, type GroupPlayerStats } from './standings';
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

const seedOf = (s: { kind: string; seed?: number }): number | null => (s.kind === 'seed' ? (s.seed ?? null) : null);

/** The pairs of a stage and round as [seed A, seed B]; null for a winner still to come. */
const pairs = (b: Bracket, stage: 'play_in' | 'main', round: number) =>
  b.matches.filter((m) => m.stage === stage && m.round === round).map((m) => [seedOf(m.slotA), seedOf(m.slotB)]);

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
    expect(pairs(bracket, 'main', 1)).toEqual([[8, 9], [7, 10]]);
    expect(bracket.matches.filter((m) => m.round === 1)).toHaveLength(2);
    // seeds 3 to 6 wait in round 2 for those winners; the third-place match is between the semi-final losers
    const third = bracket.matches.find((m) => m.stage === 'third_place')!;
    expect([third.slotA, third.slotB]).toEqual([
      { kind: 'loser', matchKey: 'R3M1' },
      { kind: 'loser', matchKey: 'R3M2' },
    ]);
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
    expect(pairs(bracket, 'main', 1)).toEqual([[4, 6], [3, 5]]); // seeds 3 and 6 share a group, so 5 and 6 swap places
    const third = bracket.matches.find((m) => m.stage === 'third_place')!;
    expect([third.slotA, third.slotB]).toEqual([
      { kind: 'loser', matchKey: 'R2M1' },
      { kind: 'loser', matchKey: 'R2M2' },
    ]);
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
    // Group D really has two players level for second place: D2 and D3 each beat D4, lost to D1 and
    // did not play each other, so matches won, sets and points are all equal and head-to-head has
    // nothing to separate them. rankGroup reports the tie; only one of the two qualifies, so the
    // tie decides who. It is settled by the play-in match (RUL-010), then the bracket is built.
    const groupD = (): RankedGroup => {
      const matches = [win('D1', 'D2', 4), win('D1', 'D3', 4), win('D1', 'D4', 4), win('D2', 'D4', 4), win('D3', 'D4', 4)];
      const stat = (playerId: string, won: number, lost: number): GroupPlayerStats => ({
        playerId,
        matchesWon: won,
        matchesPlayed: won + lost,
        setsWon: won * 3,
        setsLost: 0,
        pointsWon: won * 33,
        pointsLost: won * 12 + lost * 33,
      });
      const ranked = rankGroup([stat('D1', 3, 0), stat('D2', 1, 1), stat('D3', 1, 1), stat('D4', 0, 3)]);
      return { groupId: 'D', ranking: ranked.ranking, matches, unresolvedTies: ranked.tiedGroups };
    };
    const tied = (): RankedGroup[] => groups(7).map((g) => (g.groupId === 'D' ? groupD() : g));

    it('RUL-011 AC6: group D is level for second place by its own results, not by a hand-made flag', () => {
      const d = groupD();
      expect(d.unresolvedTies).toEqual([expect.arrayContaining(['D2', 'D3'])]);
      expect(d.unresolvedTies[0]).toHaveLength(2);
      expect(d.ranking[0]).toBe('D1');
      expect(d.ranking[3]).toBe('D4');
    });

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
        const again = tied().map((g) => (g.groupId === 'D' ? { ...g, ranking: ['D1', winner, loser, 'D4'], unresolvedTies: [] } : g));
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
            const third = bracket.matches.find((m) => m.stage === 'third_place')!;
            expect([third.slotA, third.slotB]).toEqual([
              { kind: 'loser', matchKey: 'R3M1' },
              { kind: 'loser', matchKey: 'R3M2' },
            ]);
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
