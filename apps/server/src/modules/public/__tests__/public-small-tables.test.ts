import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../../app.js';
import { createTestDatabase, type TestDatabase } from '../../../lib/test-db.js';
import { groups, groupMemberships } from '../../divisions/group-schema.js';
import { divisions } from '../../divisions/schema.js';
import { addGroup, addPlayers, beat, seedBase, signIn, withApp } from '../../playoffs/helpers.test-util.js';
import { players } from '../../registration/schema.js';
import { games, matches } from '../../scoring/schema.js';
import { tournaments } from '../../tournament/schema.js';
import { expectPublicResponse } from './public-fields.js';
import { publicStandingsSchema, type PublicStandings } from '../schemas.js';

/** DSH-004 item 6 (#1650): the public standings carry the small tables that decided a tie. Synthetic names (docs/05-slovak.md). */
const NAMES = { A: 'Jozef Hruška', B: 'Martin Tomčík', C: 'Ján Vlček', D: 'Peter Novák', E: 'Lukáš Horváth' } as const;
type Letter = keyof typeof NAMES;
type Sets = Array<[number, number]>;

let t: TestDatabase;
let ids: Record<Letter, string>;
beforeEach(async () => {
  t = await createTestDatabase();
});
afterEach(() => t.cleanup());

async function seed(letters: string, opts: { settings?: string; perGroup?: number; nickname?: string } = {}) {
  await t.db.insert(tournaments).values({ id: 'current', name: 'Choppa', date: '2026-12-29', venue: 'Bratislava', status: 'Running', settings: opts.settings ?? '{}', refereePinHash: 'h' });
  await t.db.insert(divisions).values({ id: 'd', tournamentId: 'current', name: 'Muži', stage: 'group_stage', qualifiersCount: opts.perGroup ?? 2 });
  const list = [...letters] as Letter[];
  ids = Object.fromEntries(list.map((l) => [l, randomUUID()])) as Record<Letter, string>;
  await t.db.insert(players).values(list.map((l) => ({
    id: ids[l], tournamentId: 'current', divisionId: 'd', name: NAMES[l], age: 31, sex: 'M', phone: '+421900111222', email: 'x@example.test', personalTokenHash: `test-hash-${l}`,
    ...(l === 'E' && opts.nickname ? { showName: false, nickname: opts.nickname } : {}),
  })));
  // A second (empty) group: one group this small alone has no bracket and so no cut line (DIV-005 item 5).
  await t.db.insert(groups).values([{ id: 'g', divisionId: 'd', name: 'Skupina A', locked: true }, { id: 'g2', divisionId: 'd', name: 'Skupina B', locked: true }]);
  await t.db.insert(groupMemberships).values(list.map((l, i) => ({ id: `m-${l}`, groupId: 'g', playerId: ids[l], position: i + 1 })));
}

async function play(won: Letter, lost: Letter, sets: Sets, status: 'completed' | 'walkover' | 'scheduled' | 'cancelled' = 'completed') {
  const id = randomUUID();
  const winnerId = status === 'completed' || status === 'walkover' ? ids[won] : null;
  await t.db.insert(matches).values({ id, divisionId: 'd', groupId: 'g', round: 1, playerAId: ids[won], playerBId: ids[lost], status, winnerId, bestOf: 5 });
  if (sets.length) await t.db.insert(games).values(sets.map(([pointsA, pointsB], i) => ({ id: randomUUID(), matchId: id, index: i + 1, pointsA, pointsB, endedAt: new Date('2026-12-29T10:00:00Z') })));
  return id;
}
const THREE: Sets = [[11, 5], [11, 5], [11, 5]];

/** The issue's example: A, C and E have 3 wins each. */
async function example() {
  await play('A', 'C', [[11, 4], [11, 4], [11, 3]]);
  await play('E', 'A', [[11, 5], [11, 5], [9, 11], [10, 12], [11, 6]]);
  const last = await play('C', 'E', [[11, 5], [11, 5], [3, 11], [11, 5]]);
  await play('A', 'B', THREE);
  await play('A', 'D', [[11, 5], [5, 11], [5, 11], [11, 5], [11, 5]]);
  await play('C', 'B', THREE);
  await play('C', 'D', [[11, 5], [5, 11], [11, 5], [11, 5]]);
  await play('E', 'B', [[11, 5], [5, 11], [11, 5], [11, 5]]);
  await play('E', 'D', [[11, 5], [5, 11], [5, 11], [11, 5], [11, 5]]);
  await play('B', 'D', THREE);
  return last;
}

async function read(path = '/api/public/standings', cookie?: string) {
  const res = await createApp({ db: t.db }).request(path, cookie ? { headers: { Cookie: cookie } } : {});
  expect(res.status).toBe(200);
  const body = (await res.json()) as PublicStandings;
  const division = body.divisions[0]!;
  const group = division.groups.find((g) => g.id === 'g')!;
  const letter = new Map(Object.entries(ids).map(([l, id]) => [id, l]));
  return {
    body, group, qualifiers: division.qualifiers,
    order: group.standings.map((r) => letter.get(r.playerId)).join(''),
    tables: group.smallTables.map((s) => ({
      players: s.rows.map((r) => letter.get(r.playerId)).join(''),
      steps: s.steps.map((x) => `${x.by}:${x.playerIds.map((id) => letter.get(id)).join('')}`),
      after: s.after,
    })),
  };
}

describe('DSH-004 AC6: the public standings carry the small tables of a tie', () => {
  it('DSH-004 AC6, AC4, RUL-008 AC6: the example ranks A, E, C, the group and its cut line follow the one small table, and only public fields leave the server', async () => {
    await seed('ABCDE');
    await example();
    const { body, group, order, tables, qualifiers } = await read();
    expect(order).toBe('AECBD');
    expect(group.standings.map((r) => r.position)).toEqual([1, 2, 3, 4, 5]);
    expect(tables).toEqual([{ players: 'AEC', steps: ['sets:AEC', 'points:EC'], after: [] }]);
    expect(group.smallTables[0]!.rows[1]).toEqual({ playerId: ids.E, played: 2, won: 1, lost: 1, setsFor: 4, setsAgainst: 5, pointsFor: 78, pointsAgainst: 75 });
    expect([...qualifiers.qualified].sort()).toEqual([ids.A, ids.E].sort());
    expectPublicResponse(body, publicStandingsSchema);
  });

  it('DSH-004 AC6: while a match between the tied players is still to play there is no small table; a corrected result changes or removes it', async () => {
    await seed('ABCDE');
    const match = await example();
    await t.db.update(matches).set({ status: 'scheduled', winnerId: null }).where(eq(matches.id, match));
    expect((await read()).tables).toEqual([]);
    // C beats E 3-0 now: on sets C is 0, A +2 and E -2, so the sets alone separate all three.
    await t.db.update(matches).set({ status: 'completed', winnerId: ids.C }).where(eq(matches.id, match));
    await t.db.delete(games).where(eq(games.matchId, match));
    await t.db.insert(games).values(THREE.map(([pointsA, pointsB], i) => ({ id: randomUUID(), matchId: match, index: i + 1, pointsA, pointsB, endedAt: new Date('2026-12-29T10:00:00Z') })));
    const changed = await read();
    expect([changed.order, changed.tables]).toEqual(['ACEBD', [{ players: 'ACE', steps: ['sets:ACE'], after: [] }]]);
    // E wins it: 4, 3 and 2 wins, so nobody is level.
    await t.db.update(matches).set({ winnerId: ids.E }).where(eq(matches.id, match));
    expect((await read()).tables).toEqual([]);
  });

  it('DSH-004 AC6: a table waits until every match among its players is finished or cancelled', async () => {
    await seed('ABCD');
    // Everyone has 1 of 2; B v D and A v C are to play. A, B, C and D are one open table, so nothing is shown.
    await play('A', 'B', THREE);
    await play('B', 'C', THREE);
    await play('C', 'D', THREE);
    await play('D', 'A', THREE);
    const open = await play('A', 'C', [], 'scheduled');
    const other = await play('B', 'D', [], 'scheduled');
    expect((await read()).tables).toEqual([]);
    await t.db.update(matches).set({ status: 'cancelled' }).where(eq(matches.id, open));
    await t.db.update(matches).set({ status: 'cancelled' }).where(eq(matches.id, other));
    expect((await read()).tables[0]!.players).toHaveLength(4);
  });

  it('DSH-004 AC6 Default: a table that follows from one still waiting for a match waits with it', async () => {
    await seed('ABCDE');
    // All five won half of their matches. Among them A and B have 2 wins and C, D and E one; A and B are level on sets and
    // points and have played each other, but D v E, in the first table, is still to play.
    for (const [won, lost] of [['A', 'B'], ['B', 'C'], ['C', 'A'], ['D', 'A'], ['B', 'D'], ['A', 'E'], ['E', 'B']] as const) await play(won, lost, THREE);
    await play('C', 'D', [], 'cancelled');
    await play('C', 'E', [], 'cancelled');
    const open = await play('D', 'E', [], 'scheduled');
    expect((await read()).tables).toEqual([]);
    await t.db.update(matches).set({ status: 'cancelled' }).where(eq(matches.id, open));
    const { order, tables } = await read();
    expect(order.slice(0, 2)).toBe('AB');
    expect(tables.map((x) => x.players.length)).toEqual([5, 2, 3]);
    expect(tables[1]).toEqual({ players: 'AB', steps: ['wins:AB'], after: [] });
  });

  it('DSH-004 AC6 Default, RUL-010 AC5: a club player in the tie: the matches of the others say who goes through, not a shared place', async () => {
    await seed('ABCD', { perGroup: 1 });
    await t.db.update(players).set({ clubPlayer: true }).where(eq(players.id, ids.C));
    for (const [won, lost] of [['A', 'B'], ['B', 'C'], ['C', 'A'], ['A', 'D'], ['B', 'D'], ['C', 'D']] as const) await play(won, lost, THREE);
    const { qualifiers, tables } = await read();
    expect([qualifiers.qualified, qualifiers.tied]).toEqual([[ids.A], []]);
    expect(tables.map((x) => x.after)).toEqual([['eligible']]);
    // Both eligible players go through: the club player takes no spot from anyone, so the place is only shared.
    await t.db.update(divisions).set({ qualifiersCount: 2 }).where(eq(divisions.id, 'd'));
    expect((await read()).tables.map((x) => x.after)).toEqual([['shared']]);
  });

  it('DSH-004 AC6: two players left level get their one match, and a plain tie of two gets nothing', async () => {
    await seed('ABC');
    await play('A', 'B', [[11, 9], [11, 9], [7, 11], [11, 6]]);
    await play('B', 'C', [[11, 9], [11, 9], [9, 11], [8, 11], [11, 8]]);
    const last = await play('C', 'A', [[11, 8], [11, 8], [11, 9]]);
    const { order, tables } = await read();
    expect(order).toBe('CAB');
    expect(tables).toEqual([{ players: 'CAB', steps: ['sets:CAB'], after: [] }, { players: 'AB', steps: ['wins:AB'], after: [] }]);
    await t.db.update(matches).set({ status: 'cancelled', winnerId: null }).where(eq(matches.id, last));
    expect((await read()).tables).toEqual([]);
  });

  it('DSH-004 AC6, RUL-010 AC5: a level table says all the group matches decided, or that the organiser decides, or that the place is shared', async () => {
    await seed('ABCD');
    await play('A', 'B', THREE);
    await play('B', 'C', THREE);
    await play('C', 'A', THREE);
    const d = [await play('A', 'D', THREE), await play('B', 'D', THREE), await play('C', 'D', THREE)];
    // Two go through and three are level on everything: the tie crosses the cut.
    expect((await read()).tables).toEqual([{ players: expect.stringMatching(/^[ABC]{3}$/), steps: [], after: ['organiser'] }]);
    // All three go through: nothing to decide, they share the place.
    await t.db.update(divisions).set({ qualifiersCount: 3 }).where(eq(divisions.id, 'd'));
    expect((await read()).tables.map((x) => x.after)).toEqual([['shared']]);
    // One set lost to D: the group's own results separate C from the other two.
    await t.db.insert(games).values({ id: randomUUID(), matchId: d[2]!, index: 4, pointsA: 5, pointsB: 11, endedAt: new Date('2026-12-29T10:00:00Z') });
    const partly = await read();
    expect(partly.order.slice(2)).toBe('CD');
    expect(partly.tables.map((x) => x.after)).toEqual([['group_matches', 'shared']]);
    // And one more to D from B: every place is decided.
    await t.db.insert(games).values([4, 5].map((index) => ({ id: randomUUID(), matchId: d[1]!, index, pointsA: 5, pointsB: 11, endedAt: new Date('2026-12-29T10:00:00Z') })));
    const decided = await read();
    expect([decided.order, decided.tables.map((x) => x.after)]).toEqual(['ACBD', [['group_matches']]]);
  });

  it('DSH-004 AC6, RUL-010 AC5: once the organiser has settled the tie the line says so', () => withApp(async (ctx) => {
    await seedBase(ctx.db);
    const keys = ['a1', 'a2', 'a3', 'a4', 'b1', 'b2', 'b3'];
    const p = await addPlayers(ctx.db, keys);
    const id = (key: string) => p[key]!;
    await addGroup(ctx.db, 'ga', keys.slice(0, 4).map(id));
    await addGroup(ctx.db, 'gb', keys.slice(4).map(id));
    for (const [won, lost] of [['a1', 'a2'], ['a2', 'a3'], ['a3', 'a1'], ['a1', 'a4'], ['a2', 'a4'], ['a3', 'a4'], ['b1', 'b2'], ['b1', 'b3'], ['b2', 'b3']] as const) {
      await beat(ctx.db, won.startsWith('a') ? 'ga' : 'gb', id(won), id(lost));
    }
    const after = async () => {
      const res = await createApp({ db: ctx.db }).request('/api/public/standings');
      return ((await res.json()) as PublicStandings).divisions[0]!.groups.map((g) => g.smallTables.map((s) => s.after));
    };
    expect(await after()).toEqual([[['organiser']], []]);
    expect((await ctx.send('POST', 'd1/tie-decider', { decider: 'draw', groupId: 'ga' })).res.status).toBe(200);
    expect(await after()).toEqual([[['organiser_decided']], []]);
  }));

  it('DSH-004 AC5, AC6, RUL-014 AC1, AC3: a flagged walkover adds no points in the sets, one recorded as 11:0 sets adds 11 per set', async () => {
    await seed('ABC');
    const walkover = await play('A', 'B', [], 'walkover');
    await play('B', 'C', THREE);
    await play('C', 'A', THREE);
    const rowOf = async () => {
      const { group } = await read();
      const small = group.smallTables[0]!.rows.find((r) => r.playerId === ids.A)!;
      const own = group.standings.find((r) => r.playerId === ids.A)!;
      expect([small.setsFor, small.setsAgainst, small.pointsFor, small.pointsAgainst]).toEqual([own.setsFor, own.setsAgainst, own.pointsFor, own.pointsAgainst]);
      return [small.setsFor, small.setsAgainst, small.pointsFor, small.pointsAgainst];
    };
    expect(await rowOf()).toEqual([3, 3, 15, 33]);
    await t.db.insert(games).values([1, 2, 3].map((index) => ({ id: randomUUID(), matchId: walkover, index, pointsA: 11, pointsB: 0, endedAt: new Date('2026-12-29T10:00:00Z') })));
    expect(await rowOf()).toEqual([3, 3, 48, 33]);
  });

  it('DSH-004 AC6, PRV-001 AC1, REG-008 AC6: a player with a nickname is public by it alone, and the console read carries the same tables with both names', async () => {
    await seed('ABCDE', { nickname: 'Žabka' });
    await example();
    const open = await read();
    expect(open.group.standings[1]!.name).toBe('Žabka');
    expect(JSON.stringify(open.body)).not.toContain(NAMES.E);
    const cookie = await signIn(t.db, 'admin-1650@example.test', 'platform_admin');
    const own = await read('/api/admin/t/current/play/standings', cookie);
    expect(own.group.smallTables).toEqual(open.group.smallTables);
    expect(own.group.standings[1]).toMatchObject({ name: NAMES.E, nickname: 'Žabka' });
  });
});
