import { describe, expect, it } from 'vitest';
import { buildBracket, type Bracket, type BracketMode, type BracketQualifier } from './bracket';
import { compareModes } from './bracketCompare';
import type { FinishedMatch } from './groupTable';
import { qualifiers, type QualifiersResult, type RankedGroup } from './qualifiers';
import { playInMatch, settlePlayIn } from './tieDecider';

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
    // round 2: seeds 1 and 2 meet the two winners, 3 v 6 and 4 v 5 (all byes); the third-place match is between the semi-final losers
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

  it('RUL-011 AC6: 7 groups top 2: 14 qualifiers, bracket of 16, exact first-round pairs and the third-place match', () => {
    const r = settled(qualifiers(groups(7), { perGroup: 2 }));
    expect(r.qualifiers).toHaveLength(14);
    const { bracket, clashes } = build(r, 'byes');
    expect(bracket.size).toBe(16);
    expect(bracket.byes).toEqual([1, 2]);
    // seeds 5 and 12 are both from group E, so seeds 11 and 12 swap places
    expect(pairs(bracket, 'main', 1)).toEqual([[8, 9], [4, 13], [5, 11], [7, 10], [3, 14], [6, 12]]);
    const third = bracket.matches.find((m) => m.stage === 'third_place')!;
    expect([third.slotA, third.slotB]).toEqual([
      { kind: 'loser', matchKey: 'R3M1' },
      { kind: 'loser', matchKey: 'R3M2' },
    ]);
    expect(bracket.groupClashes).toBe(0);
    expect(clashes).toBe(0);
    expect(build(r, 'play_in').clashes).toBe(0);
  });

  describe('7 groups, a total of 13 qualifiers, with a tie for the last spot', () => {
    // Seven finished groups of four, 13 qualifiers in total (not the top 2 of each group). The winners of all groups and the runners-up of five groups
    // are in; the runners-up of groups F and G are level on win percentage, set difference and
    // point difference (same loser points in both groups), and one place is left, so the tie for
    // the last spot (13th place) is settled by the play-in match (RUL-010). A tie between a
    // pair in one finished group cannot exist here: they played each other, so head-to-head
    // separates them. A tie between players of different groups has no such match.
    // F1 and G1 are level too (same loser points), so seeds 6 and 7 are provisional; the
    // brackets below do not depend on which of them is which.
    const sevenGroups = (): RankedGroup[] =>
      Array.from({ length: 7 }, (_, g) => group(String.fromCharCode(65 + g), 4, Math.min(g, 5) + 1));
    const rule = { total: 13 } as const;
    // 13 qualifiers: seed 13 is the play-in winner. Byes: 16 slots, seeds 1 to 3 have byes.
    const PAIRS_BYES = [[8, 9], [4, 13], [5, 11], [7, 10], [6, 12]];
    // Play-in: five play-ins for a bracket of 8 (the 13th seed plays seed 4).
    const PAIRS_PLAY_IN = [[4, 13], [5, 11], [6, 12], [7, 10], [8, 9]];

    it('RUL-011 AC6: before the decider there are 12 qualifiers and the tie names F2 and G2 for the last place', () => {
      const r = qualifiers(sevenGroups(), rule);
      if (!r.ok || r.status !== 'ties_to_settle') throw new Error('expected ties_to_settle');
      expect(r.qualifiers).toHaveLength(12);
      expect(r.lastSpotTie).toEqual({
        position: 2,
        spots: 1,
        players: [
          { playerId: 'F2', groupId: 'F' },
          { playerId: 'G2', groupId: 'G' },
        ],
      });
    });

    for (const winner of ['F2', 'G2'] as const) {
      it(`RUL-011 AC6: the play-in match is won by ${winner}: 13 qualifiers, bracket of 16, group-mates apart in both modes`, () => {
        const first = qualifiers(sevenGroups(), rule);
        if (!first.ok || first.status !== 'ties_to_settle' || first.lastSpotTie === null) throw new Error('expected a last-spot tie');
        const open = { players: first.lastSpotTie.players, spots: first.lastSpotTie.spots, position: first.lastSpotTie.position };
        const planned = playInMatch(open);
        if (!planned.ok) throw new Error(planned.reason);
        const loser = winner === 'F2' ? 'G2' : 'F2';
        const result = settlePlayIn(open, {
          player1Id: planned.match.player1Id,
          player2Id: planned.match.player2Id,
          winnerId: winner,
          sets: [0, 1, 2].map(() => ({ player1Points: 11, player2Points: 6 })),
        });
        if (!result.ok) throw new Error(result.reason);
        expect(result.status).toBe('settled');
        expect(result.settled).toEqual([[{ playerId: winner, groupId: winner[0]! }]]);
        expect(result.eliminated).toEqual([[{ playerId: loser, groupId: loser[0]! }]]);

        // the winner takes the 13th seed
        const qualifiersIn: BracketQualifier[] = [
          ...toBracketInput(first),
          { seed: 13, playerId: winner, groupId: winner[0]! },
        ];
        expect(qualifiersIn.map((q) => q.seed)).toEqual(Array.from({ length: 13 }, (_, i) => i + 1));
        expect(qualifiersIn.map((q) => q.playerId)).not.toContain(loser);
        const groupOf = new Map(qualifiersIn.map((q) => [q.playerId, q.groupId!]));

        for (const mode of modes) {
          const bracket = buildBracket(qualifiersIn, mode);
          expect(bracket.groupClashes).toBe(0);
          expect(firstMatchClashes(bracket, groupOf)).toBe(0);
          if (mode === 'byes') {
            expect(pairs(bracket, 'main', 1)).toEqual(PAIRS_BYES);
            expect(bracket.size).toBe(16);
            expect(bracket.byes).toEqual([1, 2, 3]);
            const third = bracket.matches.find((m) => m.stage === 'third_place')!;
            expect([third.slotA, third.slotB]).toEqual([
              { kind: 'loser', matchKey: 'R3M1' },
              { kind: 'loser', matchKey: 'R3M2' },
            ]);
          } else {
            expect(bracket.size).toBe(8);
            expect(bracket.matches.filter((m) => m.stage === 'play_in')).toHaveLength(5);
            expect(pairs(bracket, 'play_in', 0)).toEqual(PAIRS_PLAY_IN);
          }
        }
        const c = compareModes(qualifiersIn);
        expect(c.sameBracket).toBe(false);
        expect(c.players.map((p) => p.counts.byes.most)).toEqual([3, 3, 3, ...Array(10).fill(4)]);
        expect(c.players.map((p) => p.counts.play_in)).toEqual(c.players.map((p) => p.counts.byes));
      });
    }
  });
});
