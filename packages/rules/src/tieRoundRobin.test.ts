import { describe, expect, it } from 'vitest';
import { miniRoundRobinMatches, settleMiniRoundRobin } from './tieRoundRobin';
import { qualifiers, type RankedGroup } from './qualifiers';
import type { OpenTie } from './tieDecider';
import type { FinishedMatch } from './groupTable';

// Synthetic Slovak sample names (docs/05-slovak.md) as player ids.
const p = (playerId: string, groupId: string) => ({ playerId, groupId });
const three: OpenTie = { players: [p('jana', 'A'), p('peter', 'B'), p('martina', 'C')], spots: 1 };

function win(winner: string, loser: string, loserSets = 0, loserPoints = 5): FinishedMatch {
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
const okOf = <T extends { ok: boolean }>(r: T) => {
  if (!r.ok) throw new Error(`unexpected refusal ${JSON.stringify(r)}`);
  return r as Extract<T, { ok: true }>;
};

describe('mini round-robin fixtures (RUL-010 items 1, 2)', () => {
  it('RUL-010 AC1: three or more tied players get Berger fixtures as plain data with the decider stage and no id', () => {
    const r = okOf(miniRoundRobinMatches(three));
    expect(r.matches).toHaveLength(3);
    expect(r.matches.every((m) => m.stage === 'decider')).toBe(true);
    expect(r.matches.every((m) => Object.keys(m).sort().join() === 'player1Id,player2Id,round,stage')).toBe(true);
    // Group of 3 with Berger rounds: round 1 is 2-3, round 2 is 1-2, round 3 is 3-1 (numbered by group, then id).
    expect(r.matches.map((m) => [m.round, m.player1Id, m.player2Id])).toEqual([
      [1, 'peter', 'martina'],
      [2, 'jana', 'peter'],
      [3, 'martina', 'jana'],
    ]);
  });

  it('RUL-010 AC1: every pair meets once, for 3 to 6 tied players, whatever the order they are passed in', () => {
    for (let n = 3; n <= 6; n++) {
      const players = Array.from({ length: n }, (_, i) => p(`p${i}`, `G${i}`));
      const a = okOf(miniRoundRobinMatches({ players, spots: 1 })).matches;
      const b = okOf(miniRoundRobinMatches({ players: [...players].reverse(), spots: 1 })).matches;
      expect(b).toEqual(a);
      const pairs = new Set(a.map((m) => [m.player1Id, m.player2Id].sort().join('|')));
      expect(a).toHaveLength((n * (n - 1)) / 2);
      expect(pairs.size).toBe(a.length);
    }
  });

  it('RUL-010 AC1: fewer than three players is refused', () => {
    expect(miniRoundRobinMatches({ players: [p('jana', 'A'), p('peter', 'B')], spots: 1 })).toEqual({ ok: false, reason: 'mini_round_robin_needs_three_players' });
    expect(miniRoundRobinMatches({ players: [], spots: 0 })).toEqual({ ok: false, reason: 'empty_tie' });
    expect(miniRoundRobinMatches({ players: [p('jana', 'A'), p('jana', 'A'), p('peter', 'B')], spots: 1 })).toEqual({ ok: false, reason: 'duplicate_player' });
  });
});

describe('mini round-robin result (RUL-010 items 1, 2)', () => {
  it('RUL-010 AC2: the group ranking order on those matches alone settles the spot', () => {
    const r = okOf(settleMiniRoundRobin(three, [win('jana', 'peter'), win('jana', 'martina'), win('peter', 'martina')]));
    expect(r).toEqual({ ok: true, status: 'settled', settled: [[p('jana', 'A')]], stillTied: null, eliminated: [[p('peter', 'B')], [p('martina', 'C')]] });
  });

  it('RUL-010 AC2: more than one spot takes the best in order', () => {
    const r = okOf(settleMiniRoundRobin({ ...three, spots: 2 }, [win('jana', 'peter'), win('jana', 'martina'), win('peter', 'martina')]));
    expect(r.settled).toEqual([[p('jana', 'A')], [p('peter', 'B')]]);
    expect(r.eliminated).toEqual([[p('martina', 'C')]]);
  });

  it('RUL-010 AC2: a circle with equal scores is still tied: stillTied with the open spots, not broken by order or id', () => {
    const circle = [win('jana', 'peter'), win('peter', 'martina'), win('martina', 'jana')];
    const r = okOf(settleMiniRoundRobin(three, circle));
    expect(r.status).toBe('still_tied');
    expect(r.settled).toEqual([]);
    expect(r.stillTied?.spots).toBe(1);
    expect(r.stillTied?.players.map((x) => x.playerId).sort()).toEqual(['jana', 'martina', 'peter']);
    expect(r.eliminated).toEqual([]);
  });

  it('RUL-010 AC2: a circle with equal scores for all the spots leaves only the order open', () => {
    const circle = [win('jana', 'peter'), win('peter', 'martina'), win('martina', 'jana')];
    const r = okOf(settleMiniRoundRobin({ ...three, spots: 3 }, circle));
    expect(r.status).toBe('order_open');
    expect(r.settled).toHaveLength(1);
    expect(r.settled[0]).toHaveLength(3);
  });

  it('RUL-010 AC2: a circle is separated by set difference when the scores differ', () => {
    const circle = [win('jana', 'peter', 2), win('peter', 'martina'), win('martina', 'jana')];
    // One win each. Set difference: Jana +1 -3 = -2, Peter -1 +3 = +2, Martina +3 -3 = 0, so Peter is first.
    const r = okOf(settleMiniRoundRobin(three, circle));
    expect(r.settled).toEqual([[p('peter', 'B')]]);
  });

  it('RUL-010 AC2: part of the tie is settled and the rest stays tied with its spots', () => {
    const four: OpenTie = { players: [p('jana', 'A'), p('peter', 'B'), p('martina', 'C'), p('juraj', 'D')], spots: 2 };
    const results = [
      win('jana', 'peter'), win('jana', 'martina'), win('jana', 'juraj'),
      win('peter', 'martina'), win('martina', 'juraj'), win('juraj', 'peter'),
    ];
    const r = okOf(settleMiniRoundRobin(four, results));
    expect(r.settled).toEqual([[p('jana', 'A')]]);
    expect(r.stillTied?.spots).toBe(1);
    expect(r.stillTied?.players.map((x) => x.playerId).sort()).toEqual(['juraj', 'martina', 'peter']);
  });

  it('RUL-010 AC2: a clear winner settles the only spot although the losers are level (docs/01-rules.md)', () => {
    const four: OpenTie = { players: [p('jana', 'A'), p('peter', 'B'), p('martina', 'C'), p('juraj', 'D')], spots: 1 };
    const r = okOf(settleMiniRoundRobin(four, [
      win('jana', 'peter'), win('jana', 'martina'), win('jana', 'juraj'),
      win('peter', 'martina'), win('martina', 'juraj'), win('juraj', 'peter'),
    ]));
    expect(r).toMatchObject({ status: 'order_open', settled: [[p('jana', 'A')]], stillTied: null });
    expect(r.eliminated.map((rank) => rank.length)).toEqual([3]); // one level rank, all out
  });

  it('RUL-010 AC2: level winners who all fit in the spots leave no spot open, only their order', () => {
    const four: OpenTie = { players: [p('jana', 'A'), p('peter', 'B'), p('martina', 'C'), p('juraj', 'D')], spots: 3 };
    const r = okOf(settleMiniRoundRobin(four, [
      win('jana', 'juraj'), win('peter', 'juraj'), win('martina', 'juraj'),
      win('jana', 'peter'), win('peter', 'martina'), win('martina', 'jana'),
    ]));
    expect(r).toMatchObject({ status: 'order_open', stillTied: null, eliminated: [[p('juraj', 'D')]] });
    expect(r.settled.map((rank) => rank.length)).toEqual([3]);
  });

  it('RUL-010 AC2: a walkover counts as a result, so a withdrawn player loses his remaining matches by walkover', () => {
    const walkover = (winner: string, loser: string): FinishedMatch => ({
      player1Id: winner, player2Id: loser, winnerId: winner, isWalkover: true,
      sets: [0, 1, 2].map(() => ({ player1Points: 0, player2Points: 0 })),
    });
    const r = okOf(settleMiniRoundRobin(three, [win('jana', 'peter'), walkover('jana', 'martina'), walkover('peter', 'martina')]));
    expect(r.settled).toEqual([[p('jana', 'A')]]);
    expect(r.eliminated.flat().map((x) => x.playerId)).toEqual(['peter', 'martina']);
  });

  it('RUL-010 AC2: refuses missing, duplicate and foreign results with a reason', () => {
    expect(settleMiniRoundRobin(three, [win('jana', 'peter'), win('jana', 'martina')])).toEqual({ ok: false, reason: 'results_missing' });
    expect(settleMiniRoundRobin(three, [win('jana', 'peter'), win('jana', 'martina'), win('peter', 'martina'), win('martina', 'peter')])).toEqual({ ok: false, reason: 'duplicate_result' });
    expect(settleMiniRoundRobin(three, [win('jana', 'peter'), win('jana', 'zuzana')])).toEqual({ ok: false, reason: 'result_is_for_other_players' });
    expect(settleMiniRoundRobin(three, [{ player1Id: 'jana', player2Id: 'peter', sets: [] }, win('jana', 'martina'), win('peter', 'martina')])).toEqual({ ok: false, reason: 'results_missing' });
    expect(settleMiniRoundRobin({ ...three, spots: 5 }, [])).toEqual({ ok: false, reason: 'invalid_spots' });
  });

  it('RUL-010 AC2: the order of the ranking criteria is the configured one', () => {
    // Jana beat Peter 3-2 (Peter +points), both beat Martina; with point difference first Peter's margin over Martina decides.
    const results = [win('jana', 'peter', 2, 10), win('jana', 'martina', 0, 10), win('peter', 'martina', 0, 0)];
    const byDefault = okOf(settleMiniRoundRobin({ ...three, spots: 1 }, results));
    expect(byDefault.settled).toEqual([[p('jana', 'A')]]);
    const byPoints = okOf(settleMiniRoundRobin({ ...three, spots: 1 }, results, ['point_diff', 'win_pct']));
    expect(byPoints.settled).toEqual([[p('peter', 'B')]]);
  });

  it('RUL-010 AC1, AC2: from a last-spot tie across three groups to the settled spot', () => {
    const g = (id: string): RankedGroup => ({
      groupId: id, ranking: [`${id}1`, `${id}2`, `${id}3`],
      matches: [win(`${id}1`, `${id}2`), win(`${id}1`, `${id}3`), win(`${id}2`, `${id}3`)], unresolvedTies: [],
    });
    const q = qualifiers([g('A'), g('B'), g('C')], { total: 4 });
    if (!q.ok || !q.lastSpotTie) throw new Error('expected a last-spot tie');
    const fixtures = okOf(miniRoundRobinMatches(q.lastSpotTie));
    expect(fixtures.matches).toHaveLength(3);
    const [first, second, third] = q.lastSpotTie.players.map((x) => x.playerId).sort();
    const r = okOf(settleMiniRoundRobin(q.lastSpotTie, [win(first, second), win(first, third), win(second, third)]));
    expect(r.settled.flat().map((x) => x.playerId)).toEqual([first]);
  });
});
