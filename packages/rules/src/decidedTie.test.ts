import { describe, expect, it } from 'vitest';
import { settleDecided } from './decidedTie.js';
import type { TiedPlayer } from './qualifiers.js';

const P = (id: string): TiedPlayer => ({ playerId: id, groupId: `g${id}` });
const ranks = (...r: string[]) => r.map((ids) => [...ids].map(P));
const ids = (r: readonly (readonly TiedPlayer[])[]) => r.map((x) => x.map((p) => p.playerId).join(''));
const tie = (players: string, spots: number) => ({ players: [...players].map(P), spots, position: 2 });

describe('RUL-010 item 2: a finished decider without the players who left', () => {
  it.each([
    ['a loser leaves', 'cb', 1, ['c'], ['b']],
    ['the winner leaves: the next one moves in', 'ab', 1, ['b'], ['a']],
    ['everyone left goes through', 'ab', 2, ['b', 'a'], []],
  ])('RUL-010 AC2: %s; the others keep their order', (_, players, spots, settled, eliminated) => {
    const r = settleDecided(ranks('c', 'b', 'a'), tie(players, spots));
    expect(r).toMatchObject({ ok: true, stillTied: null });
    if (r.ok) expect([ids(r.settled), ids(r.eliminated)]).toEqual([settled, eliminated]);
  });

  it('RUL-010 AC2: only players still level across the cut are left to decide; clear ones stay in or out', () => {
    const r = settleDecided(ranks('e', 'bcd', 'a'), tie('acde', 2));
    expect(r).toMatchObject({ ok: true, status: 'still_tied', stillTied: { players: [P('c'), P('d')], spots: 1 } });
    if (r.ok) expect([ids(r.settled), ids(r.eliminated)]).toEqual([['e'], ['a']]);
  });

  it('RUL-010 AC2: a tie with a player the decider did not have, or had twice, is refused', () => {
    expect(settleDecided(ranks('a', 'b'), tie('abc', 1))).toMatchObject({ ok: false, reason: 'result_is_for_other_players' });
    expect(settleDecided(ranks('a', 'a', 'b'), tie('ab', 1))).toMatchObject({ ok: false });
  });
});
