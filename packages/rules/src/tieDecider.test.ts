import { describe, expect, it } from 'vitest';
import { applyTieCriterion, groupTieToOpenTie, playInMatch, settlePlayIn, type OpenTie } from './tieDecider';
import { qualifiers, type RankedGroup } from './qualifiers';
import type { FinishedMatch } from './groupTable';

// Synthetic Slovak sample names (docs/05-slovak.md) as player ids.
function match(winner: string, loser: string, loserSets = 0, loserPoints = 5): FinishedMatch {
  return {
    player1Id: winner,
    player2Id: loser,
    winnerId: winner,
    sets: [
      ...Array.from({ length: 3 }, () => ({ player1Points: 11, player2Points: loserPoints })),
      ...Array.from({ length: loserSets }, () => ({ player1Points: loserPoints, player2Points: 11 })),
    ],
  };
}
function grp(groupId: string, ranking: string[], matches: FinishedMatch[]): RankedGroup {
  return { groupId, ranking, matches, unresolvedTies: [] };
}
const p = (playerId: string, groupId: string) => ({ playerId, groupId });
const okOf = <T extends { ok: boolean }>(r: T) => {
  if (!r.ok) throw new Error('unexpected refusal');
  return r as Extract<T, { ok: true }>;
};

describe('tie criterion (RUL-010 item 4)', () => {
  // One group, three players tied for two spots; Jana, Peter and Martina.
  const g = grp('A', ['jana', 'peter', 'martina', 'tomas'], [
    match('jana', 'peter', 2, 9), // Jana +1 set, +... Peter
    match('martina', 'jana', 0), // Martina beat Jana 3-0
    match('peter', 'martina', 1), // Peter beat Martina 3-1
  ]);
  const tie: OpenTie = { players: [p('jana', 'A'), p('peter', 'A'), p('martina', 'A')], spots: 2 };

  it('RUL-010 AC4: sets_diff settles by the difference counted as in RUL-009 item 2', () => {
    // Jana: +1 (3-2) -3 (0-3) = -2; Peter: -1 +2 = +1; Martina: +3 -2 = +1. Peter and Martina are level.
    const two = okOf(applyTieCriterion(tie, [g], 'sets_diff'));
    expect(two.settled).toEqual([p('peter', 'A'), p('martina', 'A')]); // both fit the two spots
    expect(two.eliminated).toEqual([p('jana', 'A')]);
    const one = okOf(applyTieCriterion({ ...tie, spots: 1 }, [g], 'sets_diff'));
    expect(one.settled).toEqual([]);
    expect(one.stillTied).toEqual({ players: [p('peter', 'A'), p('martina', 'A')], spots: 1 });
    expect(one.eliminated).toEqual([p('jana', 'A')]);
  });

  it('RUL-010 AC4: points_diff separates what sets_diff left tied', () => {
    const r = okOf(applyTieCriterion(tie, [g], 'points_diff'));
    expect(r.settled.length + (r.stillTied?.players.length ?? 0) + r.eliminated.length).toBe(3);
    expect(r.eliminated).toEqual([p('jana', 'A')]);
  });

  it('RUL-010 AC4: head_to_head applies only when the tied players have all played each other, and uses the matches among them', () => {
    const cycle = grp('A', ['jana', 'peter', 'martina', 'tomas'], [
      match('jana', 'peter'), match('jana', 'martina'), match('jana', 'tomas'),
      match('peter', 'martina'), match('martina', 'tomas'), match('tomas', 'peter'),
    ]);
    const four: OpenTie = { players: ['jana', 'peter', 'martina', 'tomas'].map((id) => p(id, 'A')), spots: 2 };
    const r = okOf(applyTieCriterion(four, [cycle], 'head_to_head'));
    // Jana beat everyone; the other three are level in a circle and stay tied for the last spot.
    expect(r.settled).toEqual([p('jana', 'A')]);
    expect(r.stillTied).toEqual({ players: [p('peter', 'A'), p('martina', 'A'), p('tomas', 'A')], spots: 1 });
  });

  it('RUL-010 AC4: two tied players: head-to-head is their match', () => {
    const two: OpenTie = { players: [p('jana', 'A'), p('peter', 'A')], spots: 1 };
    const r = okOf(applyTieCriterion(two, [g], 'head_to_head'));
    expect(r.settled).toEqual([p('jana', 'A')]);
    expect(r.eliminated).toEqual([p('peter', 'A')]);
    expect(r.stillTied).toBeNull();
  });

  it('RUL-010 AC4: head_to_head separates nothing when two of the tied players have not played each other', () => {
    const missing = grp('A', ['jana', 'peter', 'martina'], [match('jana', 'peter'), match('peter', 'martina')]);
    const r = okOf(applyTieCriterion({ players: ['jana', 'peter', 'martina'].map((id) => p(id, 'A')), spots: 1 }, [missing], 'head_to_head'));
    expect(r.settled).toEqual([]);
    expect(r.stillTied?.players).toHaveLength(3);
  });

  it('RUL-010 AC4: head_to_head separates nothing between players of different groups', () => {
    const a = grp('A', ['jana', 'a2'], [match('jana', 'a2')]);
    const b = grp('B', ['peter', 'b2'], [match('peter', 'b2')]);
    const r = okOf(applyTieCriterion({ players: [p('jana', 'A'), p('peter', 'B')], spots: 1 }, [a, b], 'head_to_head'));
    expect(r.stillTied).toEqual({ players: [p('jana', 'A'), p('peter', 'B')], spots: 1 });
  });

  it('RUL-010 AC4: the differences leave out the last-placed players of larger groups, as in RUL-009 item 2', () => {
    // Group A has 5 players, B has 4. Jana (A2) beat the last-placed A5 by a big margin; Peter (B2) has no such result.
    const a = grp('A', ['a1', 'jana', 'a3', 'a4', 'a5'], [match('a1', 'jana'), match('jana', 'a3', 1), match('jana', 'a5', 0, 0)]);
    const b = grp('B', ['b1', 'peter', 'b3', 'b4'], [match('b1', 'peter'), match('peter', 'b3', 1)]);
    const both: OpenTie = { players: [p('jana', 'A'), p('peter', 'B')], spots: 1, position: 2 };
    // With the left-out rule Jana's win over A5 does not count, so the two are level.
    expect(okOf(applyTieCriterion(both, [a, b], 'points_diff')).stillTied).not.toBeNull();
    // Without a position nothing is left out and Jana's extra win separates them.
    const open = okOf(applyTieCriterion({ ...both, position: undefined }, [a, b], 'points_diff'));
    expect(open.settled).toEqual([p('jana', 'A')]);
  });

  it('RUL-010 AC4: refuses an unknown player and a wrong number of spots', () => {
    expect(applyTieCriterion({ players: [p('zz', 'A'), p('jana', 'A')], spots: 1 }, [g], 'sets_diff')).toEqual({ ok: false, reason: 'unknown_player' });
    expect(applyTieCriterion({ ...tie, spots: 4 }, [g], 'sets_diff')).toEqual({ ok: false, reason: 'invalid_spots' });
  });
});

describe('play-in decider (RUL-010 items 1, 2)', () => {
  const two: OpenTie = { players: [p('jana', 'A'), p('peter', 'B')], spots: 1 };

  it('RUL-010 AC1: two players and one spot give the match to schedule as plain data with the decider stage and no id', () => {
    const r = okOf(playInMatch(two));
    expect(r.match).toEqual({ stage: 'decider', player1Id: 'jana', player2Id: 'peter' });
    expect(Object.keys(r.match).sort()).toEqual(['player1Id', 'player2Id', 'stage']);
  });

  it('RUL-010 AC1: other numbers of players or spots are refused with a reason', () => {
    expect(playInMatch({ players: [p('jana', 'A'), p('peter', 'B'), p('martina', 'C')], spots: 1 })).toEqual({ ok: false, reason: 'play_in_needs_two_players' });
    expect(playInMatch({ players: [p('jana', 'A')], spots: 1 })).toEqual({ ok: false, reason: 'play_in_needs_two_players' });
    expect(playInMatch({ ...two, spots: 2 })).toEqual({ ok: false, reason: 'play_in_needs_one_spot' });
  });

  it('RUL-010 AC2: given the result, the winner takes the spot and the loser is out', () => {
    const r = okOf(settlePlayIn(two, match('peter', 'jana', 2)));
    expect(r).toEqual({ ok: true, settled: [p('peter', 'B')], stillTied: null, eliminated: [p('jana', 'A')] });
  });

  it('RUL-010 AC2: a walkover and a retirement are results', () => {
    const walkover: FinishedMatch = { player1Id: 'jana', player2Id: 'peter', winnerId: 'jana', isWalkover: true, sets: [{ player1Points: 0, player2Points: 0 }, { player1Points: 0, player2Points: 0 }] };
    expect(okOf(settlePlayIn(two, walkover)).settled).toEqual([p('jana', 'A')]);
    const retired: FinishedMatch = { player1Id: 'peter', player2Id: 'jana', winnerId: 'jana', isRetirement: true, retiredPlayerId: 'peter', sets: [{ player1Points: 3, player2Points: 11 }] };
    expect(okOf(settlePlayIn(two, retired)).settled).toEqual([p('jana', 'A')]);
  });

  it('RUL-010 AC2: a result without a winner or for other players is refused', () => {
    expect(settlePlayIn(two, { player1Id: 'jana', player2Id: 'peter', sets: [] })).toEqual({ ok: false, reason: 'result_has_no_winner' });
    expect(settlePlayIn(two, match('jana', 'martina'))).toEqual({ ok: false, reason: 'result_is_for_other_players' });
  });

  it('RUL-010 AC1: from qualifiers to the settled spot: last-spot tie, criterion, play-in, result', () => {
    const a = grp('A', ['a1', 'jana', 'a3'], [match('a1', 'jana'), match('jana', 'a3')]);
    const b = grp('B', ['b1', 'peter', 'b3'], [match('b1', 'peter'), match('peter', 'b3')]);
    const q = qualifiers([a, b], { total: 3 });
    if (!q.ok || !q.lastSpotTie) throw new Error('expected a last-spot tie');
    const stillTied = okOf(applyTieCriterion(q.lastSpotTie, [a, b], 'head_to_head'));
    expect(stillTied.stillTied).toEqual({ players: q.lastSpotTie.players, spots: 1 });
    const planned = okOf(playInMatch(stillTied.stillTied as OpenTie));
    expect(planned.match.stage).toBe('decider');
    const settled = okOf(settlePlayIn(stillTied.stillTied as OpenTie, match('peter', 'jana')));
    expect(settled.settled).toEqual([p('peter', 'B')]);
  });

  it('RUL-010 AC1: the same shape settles a group tie that decides seeds or places', () => {
    const tie = groupTieToOpenTie({ groupId: 'A', players: ['jana', 'peter'], positionFrom: 2, positionTo: 3, spots: 1, heldBack: true });
    expect(tie).toEqual({ players: [p('jana', 'A'), p('peter', 'A')], spots: 1 });
    expect(okOf(settlePlayIn(tie, match('jana', 'peter'))).settled).toEqual([p('jana', 'A')]);
  });
});
