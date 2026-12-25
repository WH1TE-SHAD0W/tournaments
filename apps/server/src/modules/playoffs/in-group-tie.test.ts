import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { auditEntries } from '../audit/schema.js';
import { divisions } from '../divisions/schema.js';
import { getPublicStandings } from '../public/service.js';
import { players } from '../registration/schema.js';
import { setClubPlayer } from '../registration/service.js';
import { games, matches } from '../scoring/schema.js';
import { addGroup, addPlayers, beat, pendingMatch, seedBase, symmetricGroup, withApp, type Ctx, type Db } from './helpers.test-util.js';

/** RUL-010 item 5, BRK-003 item 1 (#1533): players of one group level on everything, some of whom go through. */

const T = new Date('2026-12-29T10:00:00Z');
const view = async (ctx: Ctx) => (await ctx.get('d1/qualifiers')).body;
const preview = async (ctx: Ctx) => (await ctx.get('d1/bracket-preview')).body;
const idsOf = (rows: Array<{ playerId: string }>) => rows.map((r) => r.playerId);
const sorted = (ids: string[]) => [...ids].sort();
const choose = (ctx: Ctx, decider: string, groupId?: string) => ctx.send('POST', 'd1/tie-decider', groupId ? { decider, groupId } : { decider });
const keysOf = (letter: string, n: number) => Array.from({ length: n }, (_, i) => `${letter}${i + 1}`);

/** Every pair of a decider plays; `rank` says who wins: the smaller number, or in a circle of three the next one round. */
async function playDecider(db: Db, matchIds: string[], wins: (a: string, b: string) => boolean) {
  for (const id of matchIds) {
    const [m] = await db.select().from(matches).where(eq(matches.id, id));
    const aWins = wins(m!.playerAId!, m!.playerBId!);
    await db.update(matches).set({ status: 'completed', winnerId: aWins ? m!.playerAId : m!.playerBId }).where(eq(matches.id, id));
    await db.insert(games).values([1, 2].map((index) => ({ id: randomUUID(), matchId: id, index, pointsA: aWins ? 11 : 5, pointsB: aWins ? 5 : 11, endedAt: T })));
  }
}
const inOrder = (order: string[]) => (a: string, b: string) => order.indexOf(a) < order.indexOf(b);
const circle = (ids: string[]) => (a: string, b: string) => (ids.indexOf(a) + 1) % ids.length === ids.indexOf(b);

/** x > y > z > x, all by the same score, and each beats the rest of the group; the rest is in order. */
async function circleGroup(ctx: Ctx, letter: string, size: number) {
  const p = await addPlayers(ctx.db, keysOf(letter, size));
  const ids = keysOf(letter, size).map((k) => p[k]!);
  await addGroup(ctx.db, `g${letter}`, ids);
  for (let i = 0; i < 3; i++) await beat(ctx.db, `g${letter}`, ids[i]!, ids[(i + 1) % 3]!);
  for (let i = 0; i < size; i++) for (let j = Math.max(3, i + 1); j < size; j++) await beat(ctx.db, `g${letter}`, ids[i]!, ids[j]!);
  return ids;
}
/** The earlier player beats each later one, by a score of its own so that no two groups are level. */
async function orderedGroup(ctx: Ctx, letter: string, size: number, lost = 7) {
  const p = await addPlayers(ctx.db, keysOf(letter, size));
  const ids = keysOf(letter, size).map((k) => p[k]!);
  await addGroup(ctx.db, `g${letter}`, ids);
  for (let i = 0; i < size; i++) for (let j = i + 1; j < size; j++) await beat(ctx.db, `g${letter}`, ids[i]!, ids[j]!, [[11, lost + i], [11, lost]]);
  return ids;
}
/** Five players, each beats the next two: all five are level on everything. */
async function fiveLevel(ctx: Ctx) {
  const p = await addPlayers(ctx.db, keysOf('a', 5));
  const ids = keysOf('a', 5).map((k) => p[k]!);
  await addGroup(ctx.db, 'ga', ids);
  for (let i = 0; i < 5; i++) for (const step of [1, 2]) await beat(ctx.db, 'ga', ids[i]!, ids[(i + step) % 5]!);
  return ids;
}
const groupTable = async (db: Db, groupId: string) =>
  (await getPublicStandings(db, {}))!.divisions[0]!.groups.find((g) => g.id === groupId)!.standings;

describe('RUL-010 item 5: a tie inside a group that crosses the cut', () => {
  it('RUL-010 AC5, BRK-003 AC1: several groups: three level and two go through; a mini round-robin orders them and the bracket is confirmed', async () => {
    await withApp(async (ctx) => {
      await seedBase(ctx.db);
      const [x, y, z] = await circleGroup(ctx, 'a', 4) as [string, string, string, string];
      const b = await orderedGroup(ctx, 'b', 3);
      const before = await view(ctx);
      expect(before).toMatchObject({ status: 'ties_to_settle', drawPending: false, lastSpotTie: null });
      expect(before.groupTies).toHaveLength(1);
      expect(before.groupTies[0]).toMatchObject({ groupId: 'ga', groupName: 'Skupina ga', heldBack: true, spots: 2, decider: null });
      expect(idsOf(before.qualifiers)).toEqual([b[0], b[1]]);
      // Three players: no play-in. Without the group there is no tie for the last spot between groups.
      expect((await choose(ctx, 'play_in', 'ga')).res.status).toBe(409);
      for (const groupId of [undefined, 'gb']) {
        const refused = await choose(ctx, 'draw', groupId);
        expect(refused.res.status).toBe(409);
        expect(refused.body).toMatchObject({ code: 'INVALID_STATE', field: 'no_open_tie' });
      }

      const { res, body } = await choose(ctx, 'mini_round_robin', 'ga');
      expect(res.status).toBe(200);
      expect(body.matchIds).toHaveLength(3);
      expect((await view(ctx)).groupTies[0].decider).toMatchObject({ kind: 'mini_round_robin', status: 'waiting', matchIds: body.matchIds });
      expect((await choose(ctx, 'draw', 'ga')).body.field).toBe('decider_waiting');
      // The matches are in no group, so they do not count in its table.
      expect(await ctx.db.select().from(matches).where(and(eq(matches.stage, 'decider'), eq(matches.groupId, 'ga')))).toEqual([]);
      const tableBefore = await groupTable(ctx.db, 'ga');

      await playDecider(ctx.db, body.matchIds, inOrder([z, x, y]));
      const after = await view(ctx);
      expect(after).toMatchObject({ status: 'settled', groupTies: [] });
      expect(after.qualifiers.filter((q: { groupId: string }) => q.groupId === 'ga').map((q: { playerId: string; position: number }) => [q.playerId, q.position])).toEqual([[z, 1], [x, 2]]);
      expect(after.settledGroupTies).toMatchObject([{ groupId: 'ga', decider: { kind: 'mini_round_robin', status: 'settled', chosen: [z, x] } }]);

      // DSH-004, BRK-002 item 2: still level in the table, listed in the decided order; no number changes.
      const table = await groupTable(ctx.db, 'ga');
      expect(idsOf(table).slice(0, 3)).toEqual([z, x, y]);
      expect(table.slice(0, 3).map((r) => [r.position, r.tied])).toEqual([[1, true], [1, true], [1, true]]);
      const byId = (rows: typeof table) => [...rows].sort((a, c) => (a.playerId < c.playerId ? -1 : 1));
      expect(byId(table)).toEqual(byId(tableBefore));

      const shown = await preview(ctx);
      expect(shown).toMatchObject({ canConfirm: true, blocker: null });
      expect((await ctx.send('POST', 'd1/bracket', { mode: 'byes', version: shown.version })).res.status).toBe(201);
      expect(idsOf(await groupTable(ctx.db, 'ga')).slice(0, 3)).toEqual([z, x, y]);
    });
  });

  it('RUL-010 AC5, AC3: one group: a draw orders all the tied players at once, is stored with its seed and audited for each', async () => {
    await withApp(async (ctx) => {
      await seedBase(ctx.db, { count: 4 });
      const p = await addPlayers(ctx.db, keysOf('a', 7));
      const ids = keysOf('a', 7).map((k) => p[k]!);
      await addGroup(ctx.db, 'ga', ids);
      const tied = ids.slice(2, 5); // places 3 to 5; four go through
      for (let i = 0; i < 7; i++) for (let j = i + 1; j < 7; j++) {
        const cycle = i === 2 && j === 4;
        await beat(ctx.db, 'ga', ids[cycle ? j : i]!, ids[cycle ? i : j]!);
      }
      expect((await view(ctx)).groupTies[0]).toMatchObject({ positionFrom: 3, positionTo: 5, spots: 2, heldBack: true });
      const { body } = await choose(ctx, 'draw', 'ga');
      expect(sorted(body.chosen)).toEqual(sorted(tied));
      const after = await view(ctx);
      expect(after.status).toBe('settled');
      expect(idsOf(after.qualifiers)).toEqual([ids[0], ids[1], ...body.chosen.slice(0, 2)]);
      expect(after.settledGroupTies[0].decider).toMatchObject({ kind: 'draw', seed: body.seed, chosen: body.chosen.slice(0, 2) });
      const audit = await ctx.db.select().from(auditEntries).where(eq(auditEntries.what, 'playoffs.tie_decider'));
      expect(sorted(audit.map((a) => a.playerId!))).toEqual(sorted(tied));
      expect((await choose(ctx, 'draw', 'ga')).res.status).toBe(409); // settled: never drawn again

      // The recorded order stays valid when only the cut moves, across the tie or past it.
      for (const count of [5, 6, 4]) {
        await ctx.send('PUT', 'd1/qualifiers-rule', { mode: 'per_group', count });
        const moved = await view(ctx);
        expect(moved.status).toBe('settled');
        expect(idsOf(moved.qualifiers)).toEqual([ids[0], ids[1], ...body.chosen, ids[5]].slice(0, count));
      }
    });
  });

  it('RUL-010 AC5: ties in two groups have their own deciders at the same time; one waiting does not hold up the other', async () => {
    await withApp(async (ctx) => {
      await seedBase(ctx.db, { count: 1 });
      const a = (await circleGroup(ctx, 'a', 4)).slice(0, 3);
      await circleGroup(ctx, 'b', 5);
      expect((await view(ctx)).groupTies.map((t: { groupId: string; spots: number }) => [t.groupId, t.spots])).toEqual([['ga', 1], ['gb', 1]]);
      const mini = await choose(ctx, 'mini_round_robin', 'ga');
      const draw = await choose(ctx, 'draw', 'gb');
      expect([mini.res.status, draw.res.status]).toEqual([200, 200]);
      const waiting = await view(ctx);
      expect(waiting.groupTies.map((t: { groupId: string }) => t.groupId)).toEqual(['ga']);
      expect(idsOf(waiting.qualifiers)).toEqual([draw.body.chosen[0]]);
      await playDecider(ctx.db, mini.body.matchIds, inOrder([a[1]!, a[0]!, a[2]!]));
      expect(sorted(idsOf((await view(ctx)).qualifiers))).toEqual(sorted([a[1]!, draw.body.chosen[0]]));
    });
  });

  it('RUL-010 AC5: a mini round-robin that separates nobody lets the admin choose again for the same tie', async () => {
    await withApp(async (ctx) => {
      await seedBase(ctx.db);
      const tied = (await circleGroup(ctx, 'a', 4)).slice(0, 3);
      await orderedGroup(ctx, 'b', 3);
      const { body } = await choose(ctx, 'mini_round_robin', 'ga');
      await playDecider(ctx.db, body.matchIds, circle(tied));
      const level = await view(ctx);
      expect(level.groupTies[0]).toMatchObject({ heldBack: true, decider: { kind: 'mini_round_robin', status: 'still_tied' } });
      expect(sorted(idsOf(level.groupTies[0].players))).toEqual(sorted(tied));
      expect((await choose(ctx, 'draw', 'ga')).res.status).toBe(200);
      expect((await view(ctx)).status).toBe('settled');
    });
  });

  it('RUL-010 AC5: what a mini round-robin leaves level across the cut is a new, smaller tie; what it separated stays', async () => {
    await withApp(async (ctx) => {
      await seedBase(ctx.db);
      const [a, b, c, d, e] = await fiveLevel(ctx) as [string, string, string, string, string];
      const second = await orderedGroup(ctx, 'b', 3);
      const { body } = await choose(ctx, 'mini_round_robin', 'ga');
      expect(body.matchIds).toHaveLength(10);
      const inCircle = circle([b, c, d]);
      await playDecider(ctx.db, body.matchIds, (p, q) => ([b, c, d].includes(p) && [b, c, d].includes(q) ? inCircle(p, q) : [a, b, c, d, e].indexOf(p) < [a, b, c, d, e].indexOf(q)));
      const left = await view(ctx);
      expect(left.groupTies).toHaveLength(1);
      expect(left.groupTies[0]).toMatchObject({ positionFrom: 2, positionTo: 4, spots: 1, heldBack: true, decider: null });
      expect(sorted(idsOf(left.groupTies[0].players))).toEqual(sorted([b, c, d]));
      expect(sorted(idsOf(left.qualifiers))).toEqual(sorted([a, second[0]!, second[1]!]));
      const draw = await choose(ctx, 'draw', 'ga');
      expect(sorted(draw.body.chosen)).toEqual(sorted([b, c, d]));
      const after = await view(ctx);
      expect(after.status).toBe('settled');
      expect(sorted(idsOf(after.qualifiers))).toEqual(sorted([a, draw.body.chosen[0], second[0]!, second[1]!]));
      expect(idsOf(await groupTable(ctx.db, 'ga'))).toEqual([a, ...draw.body.chosen, e]);
    });
  });

  it('RUL-010 AC5: what it leaves level above the cut is drawn', async () => {
    await withApp(async (ctx) => {
      await seedBase(ctx.db, { count: 3 });
      const [a, b, c, d, e] = await fiveLevel(ctx) as [string, string, string, string, string];
      await orderedGroup(ctx, 'b', 3);
      const { body } = await choose(ctx, 'mini_round_robin', 'ga');
      const inCircle = circle([a, b, c]);
      await playDecider(ctx.db, body.matchIds, (p, q) => ([a, b, c].includes(p) && [a, b, c].includes(q) ? inCircle(p, q) : [a, b, c, d, e].indexOf(p) < [a, b, c, d, e].indexOf(q)));
      expect(await view(ctx)).toMatchObject({ status: 'seed_draw_pending', drawPending: true });
      expect((await ctx.send('POST', 'd1/seed-draw')).body).toEqual({ drawn: 1 });
      expect((await preview(ctx)).canConfirm).toBe(true);
    });
  });

  it('RUL-010 AC5: several groups: level group-mates who all go through are ordered by one recorded draw, never drawn again', async () => {
    await withApp(async (ctx) => {
      await seedBase(ctx.db, { count: 3 });
      const tied = (await circleGroup(ctx, 'a', 4)).slice(0, 3);
      await orderedGroup(ctx, 'b', 3);
      const before = await view(ctx);
      expect(before).toMatchObject({ status: 'seed_draw_pending', drawPending: true, qualifiersFinal: true, seedsFinal: false });
      expect(before.groupTies).toMatchObject([{ groupId: 'ga', heldBack: false }]);
      expect((await choose(ctx, 'draw', 'ga')).res.status).toBe(409); // no spot is open: not the admin's to decide
      expect((await ctx.send('POST', 'd1/seed-draw')).body).toEqual({ drawn: 1 });
      const [row] = await ctx.db.select().from(divisions).where(eq(divisions.id, 'd1'));
      const [draw] = (row!.tieDraw as { draws: Array<{ kind: string; chosen: string[] }> }).draws;
      expect(draw!.kind).toBe('seed_order');
      const after = await view(ctx);
      expect(after).toMatchObject({ status: 'settled', settledGroupTies: [] });
      expect(idsOf(after.qualifiers.filter((q: { groupId: string }) => q.groupId === 'ga'))).toEqual(draw!.chosen);
      expect(sorted(draw!.chosen)).toEqual(sorted(tied));
      expect((await ctx.send('POST', 'd1/seed-draw')).body).toEqual({ drawn: 0 });
    });
  });

  it('RUL-010 AC5: a total: the tie inside the group comes first, then the tie for the last spot between groups opens', async () => {
    await withApp(async (ctx) => {
      await seedBase(ctx.db, { mode: 'total', count: 3 }); // both first places and one of the two second places
      await circleGroup(ctx, 'a', 3);
      const p = await addPlayers(ctx.db, keysOf('b', 3));
      const b = keysOf('b', 3).map((k) => p[k]!);
      await addGroup(ctx.db, 'gb', b);
      for (const [w, l] of [[0, 1], [0, 2], [1, 2]] as const) await beat(ctx.db, 'gb', b[w]!, b[l]!);
      const before = await view(ctx);
      expect(before.groupTies).toMatchObject([{ groupId: 'ga', spots: null, heldBack: true }]);
      expect(before.qualifiers.every((q: { groupId: string }) => q.groupId !== 'ga')).toBe(true);
      expect((await choose(ctx, 'draw')).res.status).toBe(409);
      const draw = await choose(ctx, 'draw', 'ga');
      const opened = await view(ctx);
      expect(opened).toMatchObject({ status: 'ties_to_settle', groupTies: [] });
      expect(sorted(idsOf(opened.lastSpotTie.players))).toEqual(sorted([draw.body.chosen[1], b[1]!]));
      const last = await choose(ctx, 'play_in');
      expect(last.res.status).toBe(200);
      await playDecider(ctx.db, last.body.matchIds, inOrder([draw.body.chosen[1], b[1]!]));
      expect(await view(ctx)).toMatchObject({ status: 'settled', settledGroupTies: [{ groupId: 'ga', decider: { chosen: draw.body.chosen.slice(0, 2) } }] });
    });
  });

  it('RUL-010 AC5: a total: a tie below the cut that the comparison between groups needs is drawn', async () => {
    await withApp(async (ctx) => {
      await seedBase(ctx.db, { mode: 'total', count: 2 });
      const p = await addPlayers(ctx.db, keysOf('a', 5));
      const a = keysOf('a', 5).map((k) => p[k]!);
      await addGroup(ctx.db, 'ga', a);
      // Places 3 to 5 are level; results against places 4 and 5 are left out, because group gb has three players.
      for (let i = 0; i < 5; i++) for (let j = i + 1; j < 5; j++) {
        const cycle = i === 2 && j === 4;
        await beat(ctx.db, 'ga', a[cycle ? j : i]!, a[cycle ? i : j]!);
      }
      await orderedGroup(ctx, 'b', 3);
      const before = await view(ctx);
      expect(before).toMatchObject({ status: 'ties_to_settle', drawPending: true });
      expect(before.groupTies).toMatchObject([{ positionFrom: 3, positionTo: 5, spots: 0, heldBack: false }]);
      expect((await ctx.send('POST', 'd1/seed-draw')).body).toEqual({ drawn: 1 });
      expect((await view(ctx)).status).toBe('settled');
    });
  });

  it('RUL-010 AC5, BRK-003 AC4: club and withdrawn players who were level are not in the tie, and a mark set after the decider leaves its order to the others', async () => {
    await withApp(async (ctx) => {
      await seedBase(ctx.db, { count: 1 });
      const [a, b, c, d, e] = await fiveLevel(ctx) as [string, string, string, string, string];
      await orderedGroup(ctx, 'b', 3);
      await ctx.db.update(players).set({ clubPlayer: true }).where(eq(players.id, c));
      await ctx.db.update(players).set({ status: 'withdrawn' }).where(eq(players.id, e));
      const open = await view(ctx); // a beat b, b beat d, d beat a: still a circle
      expect(open.groupTies).toHaveLength(1);
      expect(sorted(idsOf(open.groupTies[0].players))).toEqual(sorted([a, b, d]));
      const { body } = await choose(ctx, 'mini_round_robin', 'ga');
      expect(body.matchIds).toHaveLength(3);
      await playDecider(ctx.db, body.matchIds, inOrder([d, a, b]));
      expect(idsOf((await view(ctx)).qualifiers)).toContain(d);
      expect(idsOf(await groupTable(ctx.db, 'ga')).slice(0, 3)).toEqual([d, a, b]);
      // d becomes a club player: a and b are left in the decided order, so nobody has to decide (RUL-010 item 2, #1622).
      await setClubPlayer(ctx.db, d, true, 'admin@example.test', 'current');
      const after = await view(ctx);
      expect(after).toMatchObject({ groupTies: [], status: 'settled' });
      expect(after.settledGroupTies.map((t: { players: Array<{ playerId: string }> }) => idsOf(t.players))).toEqual([[a, b]]);
      expect(idsOf(after.qualifiers)).toContain(a);
    });
  });

  it('RUL-010 AC5, AC1: two level players play one match, and its winner takes the better place', async () => {
    await withApp(async (ctx) => {
      await seedBase(ctx.db, { count: 1 });
      // a and b are level on everything, because their own match was cancelled.
      const p = await addPlayers(ctx.db, keysOf('a', 3));
      const [a, b, c] = keysOf('a', 3).map((k) => p[k]!) as [string, string, string];
      await addGroup(ctx.db, 'ga', [a, b, c]);
      await beat(ctx.db, 'ga', a, c);
      await beat(ctx.db, 'ga', b, c);
      await orderedGroup(ctx, 'b', 3);
      expect((await view(ctx)).groupTies[0]).toMatchObject({ positionFrom: 1, positionTo: 2, spots: 1 });
      expect((await choose(ctx, 'mini_round_robin', 'ga')).res.status).toBe(409);
      const { body } = await choose(ctx, 'play_in', 'ga');
      expect(body.matchIds).toHaveLength(1);
      await playDecider(ctx.db, body.matchIds, inOrder([b, a]));
      const after = await view(ctx);
      expect(after).toMatchObject({ status: 'settled', settledGroupTies: [{ decider: { kind: 'play_in', chosen: [b] } }] });
      expect(idsOf(await groupTable(ctx.db, 'ga'))).toEqual([b, a, c]);
    });
  });

  it('RUL-010 AC5: a corrected group result that changes who is level leaves the old decider unused', async () => {
    await withApp(async (ctx) => {
      await seedBase(ctx.db, { count: 1 });
      const [x, y, z] = await circleGroup(ctx, 'a', 4) as [string, string, string, string];
      await orderedGroup(ctx, 'b', 3);
      const { body } = await choose(ctx, 'mini_round_robin', 'ga');
      await playDecider(ctx.db, body.matchIds, inOrder([z, y, x]));
      expect(idsOf((await view(ctx)).qualifiers)).toContain(z);
      const [m] = await ctx.db.select().from(matches).where(and(eq(matches.groupId, 'ga'), eq(matches.playerAId, z), eq(matches.playerBId, x)));
      await ctx.db.update(matches).set({ winnerId: x }).where(eq(matches.id, m!.id));
      await ctx.db.update(games).set({ pointsA: 5, pointsB: 11 }).where(eq(games.matchId, m!.id));
      const after = await view(ctx);
      expect(after).toMatchObject({ status: 'settled', groupTies: [], settledGroupTies: [] });
      expect(idsOf(after.qualifiers)).toContain(x);
      expect(idsOf(await groupTable(ctx.db, 'ga')).slice(0, 3)).toEqual([x, y, z]);
    });
  });

  it('RUL-010 AC5: a new choice replaces the old one also when the tie has moved up a place', async () => {
    await withApp(async (ctx) => {
      await seedBase(ctx.db);
      const p = await addPlayers(ctx.db, keysOf('a', 4));
      const [top, x, y, z] = keysOf('a', 4).map((k) => p[k]!) as [string, string, string, string];
      await addGroup(ctx.db, 'ga', [top, x, y, z]);
      for (const id of [x, y, z]) await beat(ctx.db, 'ga', top, id);
      await beat(ctx.db, 'ga', x, y); await beat(ctx.db, 'ga', y, z); await beat(ctx.db, 'ga', z, x);
      await orderedGroup(ctx, 'b', 3);
      const { body } = await choose(ctx, 'mini_round_robin', 'ga');
      await playDecider(ctx.db, body.matchIds, circle([x, y, z]));
      await ctx.db.update(players).set({ clubPlayer: true }).where(eq(players.id, top));
      expect((await view(ctx)).groupTies[0]).toMatchObject({ positionFrom: 1, positionTo: 3, decider: { status: 'still_tied' } });
      const draw = await choose(ctx, 'draw', 'ga');
      expect(draw.res.status).toBe(200);
      const after = await view(ctx);
      expect(after.status).toBe('settled');
      expect(idsOf(after.qualifiers.filter((q: { groupId: string }) => q.groupId === 'ga'))).toEqual(draw.body.chosen.slice(0, 2));
    });
  });

  it('RUL-010 AC5, BRK-002 AC2: the line falls between level players also for a recorded draw the cut moved into, and after a late withdrawal', async () => {
    await withApp(async (ctx) => {
      await seedBase(ctx.db, { count: 3 });
      const tied = (await circleGroup(ctx, 'a', 4)).slice(0, 3);
      await orderedGroup(ctx, 'b', 4);
      const byName = idsOf(await groupTable(ctx.db, 'ga'));
      await ctx.send('POST', 'd1/seed-draw');
      expect(idsOf(await groupTable(ctx.db, 'ga'))).toEqual(byName); // above the cut a draw decides seeds only
      await ctx.send('PUT', 'd1/qualifiers-rule', { mode: 'per_group', count: 1 });
      const [first] = (await view(ctx)).qualifiers.filter((q: { groupId: string }) => q.groupId === 'ga').map((q: { playerId: string }) => q.playerId);
      expect(tied).toContain(first);
      expect(idsOf(await groupTable(ctx.db, 'ga'))[0]).toBe(first);
      const shown = await preview(ctx);
      expect((await ctx.send('POST', 'd1/bracket', { mode: 'byes', version: shown.version })).res.status).toBe(201);
      const other = tied.find((id) => id !== first)!;
      await ctx.db.update(players).set({ status: 'withdrawn' }).where(eq(players.id, other));
      expect(idsOf(await groupTable(ctx.db, 'ga'))[0]).toBe(first);
    });
  });

  it('RUL-008 AC5: before play is finished level players stay in name order, a club player among them', async () => {
    await withApp(async (ctx) => {
      await seedBase(ctx.db, { count: 1 });
      const p = await addPlayers(ctx.db, keysOf('a', 3));
      const ids = keysOf('a', 3).map((k) => p[k]!);
      await addGroup(ctx.db, 'ga', ids);
      for (const [i, j] of [[0, 1], [0, 2], [1, 2]] as const) await pendingMatch(ctx.db, 'ga', ids[i]!, ids[j]!);
      const before = idsOf(await groupTable(ctx.db, 'ga'));
      await ctx.db.update(players).set({ clubPlayer: true }).where(eq(players.id, before[0]!));
      expect(idsOf(await groupTable(ctx.db, 'ga'))).toEqual(before);
    });
  });

  it('RUL-010 AC4: level group winners get their seed draw also when the last spot had a decider, and the bracket is confirmed', async () => {
    await withApp(async (ctx) => {
      await seedBase(ctx.db, { mode: 'total', count: 3 });
      for (const letter of ['a', 'b']) {
        const p = await addPlayers(ctx.db, keysOf(letter, 3));
        await symmetricGroup(ctx.db, `g${letter}`, keysOf(letter, 3).map((k) => p[k]!));
      }
      expect((await choose(ctx, 'draw')).res.status).toBe(200);
      expect(await view(ctx)).toMatchObject({ status: 'seed_draw_pending', drawPending: true, qualifiersFinal: true });
      expect((await ctx.send('POST', 'd1/seed-draw')).body).toEqual({ drawn: 1 });
      const after = await view(ctx);
      expect(after.status).toBe('settled');
      expect(after.qualifiers.map((q: { seed: number }) => q.seed)).toEqual([1, 2, 3]);
      expect(await preview(ctx)).toMatchObject({ canConfirm: true, blocker: null });
    });
  });
});
