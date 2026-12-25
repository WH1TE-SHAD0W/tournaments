import { randomUUID } from 'node:crypto';
import { drawTie } from '@tournaments/rules';
import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { divisions } from '../divisions/schema.js';
import { getPublicStandings } from '../public/service.js';
import { setClubPlayer, withdrawPlayer } from '../registration/service.js';
import { games, matches } from '../scoring/schema.js';
import { changeQueue } from '../tables/queue-service.js';
import { tables } from '../tables/schema.js';
import { tablesService } from '../tables/service.js';
import { tournaments } from '../tournament/schema.js';
import { readStoredDraws, serializeDraws } from './drawStore.js';
import { addGroup, addPlayers, beat, seedBase, symmetricGroup, withApp, type Ctx, type Db } from './helpers.test-util.js';

/** RUL-010 items 2 and 5, BRK-003 items 2 and 4 (#1622): the result of a finished decider stands. Synthetic names. */

const T = new Date('2026-12-29T10:00:00Z');
type Ids = Record<string, string>;
type Way = 'withdraw' | 'club';
const WAYS = ['withdraw', 'club'] as const;
const ADMIN = 'admin@example.test';

const view = async (ctx: Ctx) => (await ctx.get('d1/qualifiers')).body;
const qualified = async (ctx: Ctx): Promise<string[]> => (await view(ctx)).qualifiers.map((q: { playerId: string }) => q.playerId);
const idsOf = (rows: Array<{ playerId: string }>) => rows.map((r) => r.playerId);
const sorted = (ids: Array<string | undefined>) => [...ids].sort();
const deciderMatches = (db: Db) => db.select().from(matches).where(and(eq(matches.divisionId, 'd1'), eq(matches.stage, 'decider')));

/** Alike groups: every 2nd place is level, for the spots over the number of groups. The winners' seeds are drawn. */
async function levelSeconds(ctx: Ctx, letters: string[], spots: number): Promise<Ids> {
  await seedBase(ctx.db, { mode: 'total', count: letters.length + spots });
  const p = await addPlayers(ctx.db, letters.flatMap((l) => [1, 2, 3].map((n) => `${l}${n}`)));
  for (const l of letters) await symmetricGroup(ctx.db, `g${l}`, [p[`${l}1`]!, p[`${l}2`]!, p[`${l}3`]!]);
  await ctx.send('POST', 'd1/seed-draw');
  return p;
}

async function choose(ctx: Ctx, decider: 'play_in' | 'mini_round_robin' | 'draw', groupId?: string) {
  const { res, body } = await ctx.send('POST', 'd1/tie-decider', groupId ? { decider, groupId } : { decider });
  expect(res.status).toBe(200);
  return body as { matchIds: string[]; seed: number; chosen: string[] };
}

/** Ends the decider matches still to play; `wins(a, b)` says whether a beats b, or null to leave their match. */
async function play(db: Db, wins: (a: string, b: string) => boolean | null, only?: string[]) {
  for (const m of (await deciderMatches(db)).filter((x) => (only?.includes(x.id) ?? true) && ['scheduled', 'called', 'in_play'].includes(x.status))) {
    const aWins = wins(m.playerAId!, m.playerBId!);
    if (aWins === null) continue;
    await db.update(matches).set({ status: 'completed', winnerId: aWins ? m.playerAId : m.playerBId }).where(eq(matches.id, m.id));
    await db.insert(games).values([1, 2].map((index) => ({ id: randomUUID(), matchId: m.id, index, pointsA: aWins ? 11 : 5, pointsB: aWins ? 5 : 11, endedAt: T })));
  }
}
const inOrder = (order: Array<string | undefined>) => (a: string, b: string) => order.indexOf(a) < order.indexOf(b);
/** `first` beats all, `last` loses to all, the three between them beat each other in a circle. */
const circleBetween = (first: string, [x, y, z]: [string, string, string], last: string) => (a: string, b: string) =>
  a === first || b === last || (b !== first && a !== last && [[x, y], [y, z], [z, x]].some(([w, l]) => a === w && b === l));

async function unmark(ctx: Ctx, playerId: string) {
  expect((await ctx.send('PUT', `../players/${playerId}/club-player`, { clubPlayer: false })).res.status).toBe(200);
}

async function leave(ctx: Ctx, playerId: string, how: Way) {
  const { res } = how === 'withdraw'
    ? await ctx.send('POST', `../players/${playerId}/withdraw`)
    : await ctx.send('PUT', `../players/${playerId}/club-player`, { clubPlayer: true });
  expect(res.status).toBe(200);
}

/** The column as it was written before #1622: no note of who left a decided tie. */
async function dropNote(db: Db) {
  const [row] = await db.select().from(divisions).where(eq(divisions.id, 'd1'));
  const { departures: _, ...old } = row!.tieDraw as Record<string, unknown>;
  await db.update(divisions).set({ tieDraw: old }).where(eq(divisions.id, 'd1'));
}

describe('RUL-010 item 2: a player leaves a tie whose decider is finished', () => {
  it.each(WAYS)('RUL-010 AC2: the winner keeps the spot when a loser leaves (%s), and the public cut line keeps it too', async (how) => {
    await withApp(async (ctx) => {
      const p = await levelSeconds(ctx, ['a', 'b', 'c'], 1);
      await choose(ctx, 'mini_round_robin');
      await play(ctx.db, inOrder([p.c2, p.b2, p.a2]));
      const before = await qualified(ctx);
      expect(before[3]).toBe(p.c2);
      await leave(ctx, p.a2!, how);
      const after = await view(ctx);
      expect(after.status).toBe('settled');
      expect(idsOf(after.qualifiers)).toEqual(before);
      expect(after.lastSpotTie).toMatchObject({ spots: 1, decider: { kind: 'mini_round_robin', status: 'settled', chosen: [p.c2] } });
      expect(sorted(idsOf(after.lastSpotTie.players))).toEqual(sorted([p.b2, p.c2]));
      expect((await getPublicStandings(ctx.db, {}))!.divisions[0]!.qualifiers).toMatchObject({ status: 'final', qualified: before, tied: [] });
      expect((await ctx.get('d1/bracket-preview')).body).toMatchObject({ canConfirm: true });
      expect((await ctx.send('POST', 'd1/tie-decider', { decider: 'draw' })).res.status).toBe(409); // nothing left to decide
    });
  });

  it.each(WAYS)('RUL-010 AC2: when the winner leaves (%s), the next one in the order fills the spot', async (how) => {
    await withApp(async (ctx) => {
      const p = await levelSeconds(ctx, ['a', 'b', 'c'], 1);
      await choose(ctx, 'mini_round_robin');
      await play(ctx.db, inOrder([p.c2, p.b2, p.a2]));
      await leave(ctx, p.c2!, how);
      const after = await view(ctx);
      expect(after.status).toBe('settled');
      expect(after.qualifiers[3].playerId).toBe(p.b2);
      expect(after.qualifiers).toHaveLength(4);
    });
  });

  it.each(WAYS)('RUL-010 AC2, BRK-003 AC2: only players still level play another decider (%s); the one placed clear stays in, the one below stays out', async (how) => {
    await withApp(async (ctx) => {
      const p = await levelSeconds(ctx, ['a', 'b', 'c', 'd', 'e'], 2);
      await choose(ctx, 'mini_round_robin');
      await play(ctx.db, circleBetween(p.e2!, [p.b2!, p.c2!, p.d2!], p.a2!));
      await leave(ctx, p.b2!, how);
      const open = await view(ctx);
      expect(open.status).toBe('ties_to_settle');
      expect(open.qualifiers[5]).toMatchObject({ playerId: p.e2, seed: 6, seedFinal: true });
      expect(open.lastSpotTie.spots).toBe(1);
      expect(sorted(idsOf(open.lastSpotTie.players))).toEqual(sorted([p.c2, p.d2]));
      const { matchIds } = await choose(ctx, 'play_in');
      const [next] = await ctx.db.select().from(matches).where(eq(matches.id, matchIds[0]!));
      expect(sorted([next!.playerAId!, next!.playerBId!])).toEqual(sorted([p.c2, p.d2]));
      await play(ctx.db, inOrder([p.d2, p.c2]));
      const done = await view(ctx);
      expect(done.status).toBe('settled');
      expect(idsOf(done.qualifiers).slice(5)).toEqual([p.e2, p.d2]);
    });
  });

  it('RUL-010 AC2 Default: a random draw is finished at once: the next one drawn takes a place that becomes free', async () => {
    await withApp(async (ctx) => {
      const p = await levelSeconds(ctx, ['a', 'b', 'c'], 1);
      const { seed, chosen } = await choose(ctx, 'draw');
      const again = drawTie({ players: ['a', 'b', 'c'].map((l) => ({ playerId: p[`${l}2`]!, groupId: `g${l}` })), spots: 3, position: 2 }, seed);
      const order = again.ok ? again.draw.chosen : [];
      expect(order[0]).toBe(chosen[0]);
      await leave(ctx, order[0]!, 'withdraw');
      expect((await qualified(ctx))[3]).toBe(order[1]);
      await leave(ctx, order[1]!, 'club');
      expect((await qualified(ctx))[3]).toBe(order[2]);
      expect((await view(ctx)).status).toBe('settled');
    });
  });

  it('RUL-010 AC2 Default: it stands when a player moves up in the group because the one ahead withdrew', async () => {
    await withApp(async (ctx) => {
      const p = await levelSeconds(ctx, ['a', 'b', 'c'], 1);
      await choose(ctx, 'mini_round_robin');
      await play(ctx.db, inOrder([p.a2, p.c2, p.b2]));
      await leave(ctx, p.a1!, 'withdraw'); // a2 is now first of the eligible players of the group
      const after = await view(ctx);
      const through = idsOf(after.qualifiers);
      expect(sorted(through)).toEqual(sorted([p.a2, p.b1, p.c1, p.c2]));
      expect(after.lastSpotTie.decider.status).toBe('settled');
    });
  });

  it('RUL-010 AC2 Default: when everyone left goes through, the order gives their seeds without a draw', async () => {
    await withApp(async (ctx) => {
      const p = await levelSeconds(ctx, ['a', 'b', 'c'], 2);
      await choose(ctx, 'mini_round_robin');
      await play(ctx.db, inOrder([p.a2, p.c2, p.b2]));
      await leave(ctx, p.a2!, 'club');
      const after = await view(ctx);
      expect(after).toMatchObject({ status: 'settled', lastSpotTie: null });
      expect(after.qualifiers.slice(3)).toMatchObject([{ playerId: p.c2, seed: 4, seedFinal: true }, { playerId: p.b2, seed: 5, seedFinal: true }]);
    });
  });

  it('RUL-010 AC2 Default: everyone left goes through and some are level: they share seeds until the recorded draw', async () => {
    await withApp(async (ctx) => {
      const p = await levelSeconds(ctx, ['a', 'b', 'c', 'd', 'e'], 4);
      await choose(ctx, 'mini_round_robin');
      await play(ctx.db, circleBetween(p.e2!, [p.b2!, p.c2!, p.d2!], p.a2!));
      await leave(ctx, p.b2!, 'withdraw');
      const open = await view(ctx);
      expect(open.status).toBe('seed_draw_pending');
      expect(open.qualifiers.map((q: { seed: number; seedTo: number }) => [q.seed, q.seedTo]).slice(5)).toEqual([[6, 6], [7, 8], [7, 8], [9, 9]]);
      expect(open.qualifiers[5].playerId).toBe(p.e2);
      expect(open.qualifiers[8].playerId).toBe(p.a2);
      expect((await ctx.send('POST', 'd1/seed-draw')).res.status).toBe(200);
      expect((await view(ctx)).status).toBe('settled');
    });
  });

  it('RUL-010 AC2 Default: several deciders in a row each stand; the later one orders those the earlier one left level', async () => {
    for (const leaver of ['c2', 'e2'] as const) {
      await withApp(async (ctx) => {
        const p = await levelSeconds(ctx, ['a', 'b', 'c', 'd', 'e'], 2);
        await choose(ctx, 'mini_round_robin');
        await play(ctx.db, circleBetween(p.e2!, [p.b2!, p.c2!, p.d2!], p.a2!));
        await choose(ctx, 'mini_round_robin'); // b2, c2 and d2 for the last spot
        await play(ctx.db, inOrder([p.c2, p.d2, p.b2]));
        expect(idsOf((await view(ctx)).qualifiers).slice(5)).toEqual([p.e2, p.c2]);
        await leave(ctx, p[leaver]!, 'withdraw');
        const after = await view(ctx);
        expect(after.status).toBe('settled');
        expect(idsOf(after.qualifiers).slice(5)).toEqual(leaver === 'c2' ? [p.e2, p.d2] : [p.c2, p.d2]);
      });
    }
  });

  it.each([false, true])('RUL-010 AC2 Default: the decider chosen last counts, not an older one for exactly the players left (older one played: %s)', async (played) => {
    await withApp(async (ctx) => {
      const p = await levelSeconds(ctx, ['a', 'b', 'c'], 1);
      await leave(ctx, p.c2!, 'club');
      await choose(ctx, 'play_in'); // a2 and b2
      if (played) await play(ctx.db, inOrder([p.b2, p.a2]));
      await unmark(ctx, p.c2!);
      const { matchIds } = await choose(ctx, 'mini_round_robin');
      await play(ctx.db, inOrder([p.a2, p.b2, p.c2]), matchIds);
      await leave(ctx, p.c2!, 'withdraw');
      const after = await view(ctx);
      expect(after.status).toBe('settled');
      expect(after.qualifiers[3].playerId).toBe(p.a2);
      expect(after.lastSpotTie.decider.matchIds).toEqual(matchIds);
    });
  });

  it('RUL-010 AC2: the result comes back unchanged when the club mark is taken off again', async () => {
    await withApp(async (ctx) => {
      const p = await levelSeconds(ctx, ['a', 'b', 'c'], 1);
      await choose(ctx, 'mini_round_robin');
      await play(ctx.db, inOrder([p.c2, p.b2, p.a2]));
      await leave(ctx, p.c2!, 'club');
      expect((await qualified(ctx))[3]).toBe(p.b2);
      await ctx.send('PUT', `../players/${p.c2}/club-player`, { clubPlayer: false });
      expect((await qualified(ctx))[3]).toBe(p.c2);
    });
  });
});

describe('RUL-010 item 2: the old decider is not used', () => {
  const newTie = async (ctx: Ctx, players: Array<string | undefined>) => {
    const open = await view(ctx);
    expect(open.status).toBe('ties_to_settle');
    expect(open.qualifiers).toHaveLength(3);
    expect(open.lastSpotTie).toMatchObject({ spots: 1, decider: null });
    expect(sorted(idsOf(open.lastSpotTie.players))).toEqual(sorted(players));
  };

  it('RUL-010 AC2 Default: the walkovers of the withdrawal do not finish a decider that was waiting', async () => {
    await withApp(async (ctx) => {
      const p = await levelSeconds(ctx, ['a', 'b', 'c'], 1);
      await choose(ctx, 'mini_round_robin');
      await play(ctx.db, (a, b) => (a === p.c2 || b === p.c2 ? null : a === p.a2)); // only a2 beat b2 is played
      await leave(ctx, p.c2!, 'withdraw');
      expect((await deciderMatches(ctx.db)).every((m) => ['completed', 'walkover'].includes(m.status))).toBe(true);
      await newTie(ctx, [p.a2, p.b2]);
      await choose(ctx, 'play_in');
      await play(ctx.db, inOrder([p.b2, p.a2]));
      expect((await qualified(ctx))[3]).toBe(p.b2);
      // The play-in is finished, so it stands on the next departure, and the first decider stays given up.
      await leave(ctx, p.b2!, 'withdraw');
      expect((await qualified(ctx))[3]).toBe(p.a2);
    });
  });

  it('RUL-010 AC2 Default: a match that ends after the player left does not finish it either', async () => {
    await withApp(async (ctx) => {
      const p = await levelSeconds(ctx, ['a', 'b', 'c'], 1);
      await choose(ctx, 'mini_round_robin');
      const order = inOrder([p.c2, p.b2, p.a2]);
      await play(ctx.db, (a, b) => (a === p.a2 || b === p.a2 ? order(a, b) : null));
      await ctx.db.update(matches).set({ status: 'in_play' }).where(and(eq(matches.stage, 'decider'), inArray(matches.status, ['scheduled', 'called'])));
      await leave(ctx, p.a2!, 'club');
      await play(ctx.db, order); // c2 beats b2: now every match has a result
      await newTie(ctx, [p.b2, p.c2]);
      // Unmarked, the tie is the old one again, and its decider is finished by now: it counts, and stands from here on.
      await ctx.send('PUT', `../players/${p.a2}/club-player`, { clubPlayer: false });
      expect((await qualified(ctx))[3]).toBe(p.c2);
      await leave(ctx, p.a2!, 'club');
      expect((await qualified(ctx))[3]).toBe(p.c2);
    });
  });

  it('RUL-010 AC2 Default: a player who was not in the decider joins the tie: it gets its own decider', async () => {
    await withApp(async (ctx) => {
      const p = await levelSeconds(ctx, ['a', 'b', 'c'], 1);
      await leave(ctx, p.c2!, 'club');
      await choose(ctx, 'play_in');
      await play(ctx.db, inOrder([p.a2, p.b2]));
      expect((await qualified(ctx))[3]).toBe(p.a2);
      await ctx.send('PUT', `../players/${p.c2}/club-player`, { clubPlayer: false });
      await newTie(ctx, [p.a2, p.b2, p.c2]);
    });
  });

  it('RUL-010 AC2 Default: a corrected result that changes who is level: the old decider is not used, also after a departure', async () => {
    await withApp(async (ctx) => {
      const p = await levelSeconds(ctx, ['a', 'b', 'c', 'd'], 1);
      await choose(ctx, 'mini_round_robin');
      await play(ctx.db, inOrder([p.d2, p.c2, p.b2, p.a2]));
      // d2 also lost a set to d3: no longer level with the others.
      const [m] = await ctx.db.select().from(matches).where(and(eq(matches.playerAId, p.d2!), eq(matches.playerBId, p.d3!)));
      await ctx.db.insert(games).values({ id: randomUUID(), matchId: m!.id, index: 3, pointsA: 2, pointsB: 11, endedAt: T });
      const changed = await view(ctx);
      expect(changed.lastSpotTie.decider).toBeNull();
      expect(sorted(idsOf(changed.lastSpotTie.players))).toEqual(sorted([p.a2, p.b2, p.c2]));
      await leave(ctx, p.a2!, 'withdraw');
      const after = await view(ctx);
      expect(after.lastSpotTie.decider).toBeNull();
      expect(sorted(idsOf(after.lastSpotTie.players))).toEqual(sorted([p.b2, p.c2]));
    });
  });

  /** The stored match of two players ends the other way round. */
  const turn = async (db: Db, winner: string, loser: string) => {
    const [m] = await db.select().from(matches).where(and(eq(matches.playerAId, loser), eq(matches.playerBId, winner), eq(matches.stage, 'group')));
    await db.update(matches).set({ winnerId: winner }).where(eq(matches.id, m!.id));
    await db.update(games).set({ pointsA: 5, pointsB: 11 }).where(eq(games.matchId, m!.id));
  };

  it.each([false, true])('RUL-010 AC2 Default: a player corrected up out of the tie has not left it: no old decider (another mark before: %s)', async (earlier) => {
    await withApp(async (ctx) => {
      const p = await levelSeconds(ctx, ['a', 'b', 'c'], 1);
      await choose(ctx, 'mini_round_robin');
      await play(ctx.db, inOrder([p.a2, p.c2, p.b2]));
      if (earlier) await leave(ctx, p.b3!, 'club');
      await turn(ctx.db, p.a2!, p.a1!); // a2 now wins the group
      const open = await view(ctx);
      expect(open.lastSpotTie.decider).toBeNull();
      expect(open.status).toBe('ties_to_settle');
    });
  });

  it.each(WAYS)('RUL-010 AC2 Default: a player corrected out of the tie who leaves later (%s) does not bring the old decider back', async (how) => {
    await withApp(async (ctx) => {
      const p = await levelSeconds(ctx, ['a', 'b', 'c', 'd'], 1);
      await choose(ctx, 'mini_round_robin');
      await play(ctx.db, inOrder([p.d2, p.c2, p.b2, p.a2]));
      await leave(ctx, p.a3!, 'club');
      const [m] = await ctx.db.select().from(matches).where(and(eq(matches.playerAId, p.d2!), eq(matches.playerBId, p.d3!)));
      await ctx.db.insert(games).values({ id: randomUUID(), matchId: m!.id, index: 3, pointsA: 2, pointsB: 11, endedAt: T });
      await leave(ctx, p.d2!, how);
      const open = await view(ctx);
      expect(open.lastSpotTie.decider).toBeNull();
      expect(sorted(idsOf(open.lastSpotTie.players))).toEqual(sorted([p.a2, p.b2, p.c2]));
    });
  });

  it('RUL-010 AC2: a record from before #1622, without the note, reads as before: it decides its own tie and no smaller one', async () => {
    await withApp(async (ctx) => {
      const p = await levelSeconds(ctx, ['a', 'b', 'c'], 1);
      await choose(ctx, 'mini_round_robin');
      await play(ctx.db, inOrder([p.c2, p.b2, p.a2]));
      await dropNote(ctx.db);
      expect((await qualified(ctx))[3]).toBe(p.c2); // the same players: the old record still decides
      await leave(ctx, p.a2!, 'withdraw');
      expect((await qualified(ctx))[3]).toBe(p.c2); // left with this version: noted, so it stands
      await dropNote(ctx.db); // as if a2 had left before the update
      await newTie(ctx, [p.b2, p.c2]);
      await leave(ctx, p.a3!, 'club'); // the first note after the update keeps the old decider given up
      await newTie(ctx, [p.b2, p.c2]);
    });
  });
});

describe('RUL-010 item 2: the note in divisions.tie_draw', () => {
  const entry = (id: string) => ({ kind: 'tie_decider' as const, key: `2|${id}`, position: 2, players: [{ playerId: 'x', groupId: 'ga' }, { playerId: 'y', groupId: 'gb' }], chosen: [], decider: 'play_in' as const, matchIds: [id] });

  it('RUL-010 AC2: a column without the field, or with a broken one, is readable, and a write adds no field', () => {
    for (const extra of [{}, { departures: 'broken' }, { departures: [1] }]) {
      const read = readStoredDraws({ version: 1, draws: [entry('m1')], ...extra });
      expect(read).toMatchObject({ ok: true, draws: [{ matchIds: ['m1'] }], unreadable: [] });
      if (!read.ok) return;
      expect(read.departures).toEqual([]);
      expect(serializeDraws(read, read.draws)).toEqual({ version: 1, draws: [entry('m1')] });
    }
  });

  it('RUL-010 AC2: a write keeps the notes of the deciders still stored', () => {
    const note = (decider: string) => ({ decider, playerId: 'x', because: 'x' });
    const read = readStoredDraws({ version: 1, draws: [entry('m1'), entry('m2')], departures: [note('m1'), note('m2')] });
    if (!read.ok) throw new Error('unreadable');
    expect(serializeDraws(read, [entry('m2')]).departures).toEqual([note('m2')]);
    expect(serializeDraws(read, []).departures).toBeUndefined();
  });
});

describe('RUL-010 item 5: a player leaves a decided tie inside one group', () => {
  /** x > y > z > x in a circle, each beats the fourth player: three level players for one place. */
  async function circleOfThree(ctx: Ctx) {
    await seedBase(ctx.db, { count: 1 });
    const p = await addPlayers(ctx.db, ['x', 'y', 'z', 'w', 'b1', 'b2', 'b3']);
    await addGroup(ctx.db, 'ga', [p.x!, p.y!, p.z!, p.w!]);
    for (const [a, b] of [['x', 'y'], ['y', 'z'], ['z', 'x'], ['x', 'w'], ['y', 'w'], ['z', 'w']]) await beat(ctx.db, 'ga', p[a!]!, p[b!]!);
    await symmetricGroup(ctx.db, 'gb', [p.b1!, p.b2!, p.b3!]);
    return p;
  }

  it.each(WAYS)('RUL-010 AC5: the decided order comes before head-to-head among those who stay (%s), in the table too', async (how) => {
    await withApp(async (ctx) => {
      const p = await circleOfThree(ctx);
      await choose(ctx, 'mini_round_robin', 'ga');
      await play(ctx.db, inOrder([p.z, p.y, p.x]));
      expect(await qualified(ctx)).toContain(p.z);
      await leave(ctx, p.z!, how);
      const after = await view(ctx); // x beat y in the group, but y was ahead of x in the decider
      expect(after).toMatchObject({ groupTies: [], status: expect.stringMatching(/settled|seed_draw_pending/) });
      expect(idsOf(after.qualifiers)).toContain(p.y);
      expect(idsOf(after.qualifiers)).not.toContain(p.x);
      expect(after.settledGroupTies).toHaveLength(1);
      expect(after.settledGroupTies[0]).toMatchObject({ groupId: 'ga', decider: { status: 'settled', chosen: [p.y] } });
      expect(idsOf(after.settledGroupTies[0].players)).toEqual([p.y, p.x]);
      const table = (await getPublicStandings(ctx.db, {}))!.divisions[0]!.groups.find((g) => g.id === 'ga')!.standings.map((r) => r.playerId);
      expect(table.indexOf(p.y!)).toBeLessThan(table.indexOf(p.x!));
    });
  });

  it('RUL-010 AC5: an unfinished decider is not used: head-to-head decides between the two who stay', async () => {
    await withApp(async (ctx) => {
      const p = await circleOfThree(ctx);
      await choose(ctx, 'mini_round_robin', 'ga');
      await play(ctx.db, (a, b) => (a === p.z || b === p.z ? null : a === p.y));
      await leave(ctx, p.z!, 'withdraw');
      const after = await view(ctx);
      expect(idsOf(after.qualifiers)).toContain(p.x);
      expect(after.settledGroupTies).toEqual([]);
    });
  });

  it('RUL-010 AC5: the criterion is tried again only among the players the decider left level', async () => {
    await withApp(async (ctx) => {
      await seedBase(ctx.db, { count: 1 });
      const p = await addPlayers(ctx.db, ['a', 'b', 'c', 'd', 'e', 'o1', 'o2', 'o3']);
      const ids = ['a', 'b', 'c', 'd', 'e'].map((k) => p[k]!);
      await addGroup(ctx.db, 'ga', ids);
      for (let i = 0; i < 5; i++) for (const step of [1, 2]) await beat(ctx.db, 'ga', ids[i]!, ids[(i + step) % 5]!); // all five level
      await symmetricGroup(ctx.db, 'gb', [p.o1!, p.o2!, p.o3!]);
      await choose(ctx, 'mini_round_robin', 'ga');
      await play(ctx.db, circleBetween(p.e!, [p.b!, p.c!, p.d!], p.a!));
      await leave(ctx, p.e!, 'club');
      // Without e, head-to-head among all four would put a first (a beat b); the decider put a last, and b beat c and d.
      expect((await view(ctx)).qualifiers.map((q: { playerId: string }) => q.playerId)).toEqual(expect.arrayContaining([p.b]));
      expect(await qualified(ctx)).not.toContain(p.a);
    });
  });

  /** Five level players in group ga, two go through. */
  async function fiveLevel(ctx: Ctx) {
    await seedBase(ctx.db, { count: 2 });
    const p = await addPlayers(ctx.db, ['a', 'b', 'c', 'd', 'e', 'o1', 'o2', 'o3']);
    const ids = ['a', 'b', 'c', 'd', 'e'].map((k) => p[k]!);
    await addGroup(ctx.db, 'ga', ids);
    for (let i = 0; i < 5; i++) for (const step of [1, 2]) await beat(ctx.db, 'ga', ids[i]!, ids[(i + step) % 5]!);
    await symmetricGroup(ctx.db, 'gb', [p.o1!, p.o2!, p.o3!]);
    return p;
  }
  /** e comes first in the decider, b, c and d are level, a is last. */
  async function chainOfTwo(ctx: Ctx, second: (p: Ids) => (a: string, b: string) => boolean | null) {
    const p = await fiveLevel(ctx);
    await choose(ctx, 'mini_round_robin', 'ga');
    await play(ctx.db, circleBetween(p.e!, [p.b!, p.c!, p.d!], p.a!));
    const { matchIds } = await choose(ctx, 'mini_round_robin', 'ga'); // b, c and d
    await play(ctx.db, second(p));
    return { p, matchIds };
  }
  const throughA = async (ctx: Ctx, p: Ids) => (await qualified(ctx)).filter((id) => ['a', 'b', 'c', 'd', 'e'].some((k) => p[k] === id));

  it.each([
    [['a'], ['e', 'd']], [['e'], ['d', 'c']], [['a', 'e'], ['d', 'c']], [['e', 'a'], ['d', 'c']], [['d'], ['e', 'c']], [['e', 'd'], ['c', 'b']], [['a', 'd', 'e'], ['c', 'b']],
  ])('RUL-010 AC5: two deciders in a row both stand when %j leave: %j go through', async (leavers, through) => {
    await withApp(async (ctx) => {
      const { p } = await chainOfTwo(ctx, (x) => inOrder([x.d, x.c, x.b])); // head-to-head would say b, c, d
      for (const [i, k] of leavers.entries()) await leave(ctx, p[k]!, i % 2 ? 'withdraw' : 'club');
      expect(await throughA(ctx, p)).toEqual(through.map((k) => p[k]));
      expect((await view(ctx)).groupTies).toEqual([]);
    });
  });

  it('RUL-010 AC5 Default: inside a group too the decider chosen last counts, not an older one for the players left', async () => {
    await withApp(async (ctx) => {
      const p = await fiveLevel(ctx);
      await leave(ctx, p.b!, 'club');
      await leave(ctx, p.e!, 'club');
      await choose(ctx, 'mini_round_robin', 'ga'); // a, c and d: never played
      await unmark(ctx, p.b!);
      await unmark(ctx, p.e!);
      const { matchIds } = await choose(ctx, 'mini_round_robin', 'ga');
      await play(ctx.db, inOrder([p.c, p.a, p.d, p.b, p.e]), matchIds);
      for (const k of ['b', 'e']) {
        await leave(ctx, p[k]!, 'withdraw');
        expect(await throughA(ctx, p)).toEqual([p.c, p.a]);
      }
    });
  });

  it('RUL-010 AC5: a departure counts also while the decider leaves all the others level, when a mark is taken off later', async () => {
    await withApp(async (ctx) => {
      const p = await fiveLevel(ctx);
      await choose(ctx, 'mini_round_robin', 'ga');
      await play(ctx.db, circleBetween(p.e!, [p.b!, p.c!, p.d!], p.a!));
      await leave(ctx, p.e!, 'club');
      await leave(ctx, p.a!, 'club');
      await leave(ctx, p.d!, 'withdraw');
      expect(await throughA(ctx, p)).toEqual([p.b, p.c]);
      await unmark(ctx, p.a!); // last in the decider: still behind b and c
      expect(await throughA(ctx, p)).toEqual([p.b, p.c]);
    });
  });

  it('RUL-010 AC5: a second decider still waiting goes on when only a player of the first one leaves', async () => {
    await withApp(async (ctx) => {
      const { p, matchIds } = await chainOfTwo(ctx, () => () => null);
      await leave(ctx, p.a!, 'club');
      const open = await view(ctx);
      expect(open.groupTies).toHaveLength(1);
      expect(open.groupTies[0].decider).toMatchObject({ status: 'waiting', matchIds });
      await play(ctx.db, inOrder([p.d, p.c, p.b]));
      expect(await throughA(ctx, p)).toEqual([p.e, p.d]);
    });
  });
});

describe('BRK-003 item 4: a club player never starts a decider', () => {
  /** Matches in a queue (or proposed for one) with one of these players, and whether an open tie names one. */
  async function clubInDecider(ctx: Ctx, clubIds: string[]) {
    const queued = await ctx.db.select().from(matches).where(and(eq(matches.stage, 'decider'), isNotNull(matches.tableId)));
    const proposed = (await tablesService.pendingMoves(ctx.db)).refills.map((r) => r.matchId);
    const all = await deciderMatches(ctx.db);
    const dealt = [...queued, ...all.filter((m) => proposed.includes(m.id))];
    const v = await view(ctx);
    const tied = [...(v.lastSpotTie?.players ?? []), ...v.groupTies.flatMap((t: { players: unknown[] }) => t.players)] as Array<{ playerId: string }>;
    return dealt.filter((m) => clubIds.includes(m.playerAId!) || clubIds.includes(m.playerBId!)).length + tied.filter((x) => clubIds.includes(x.playerId)).length;
  }

  it('BRK-003 AC4: marked before the decider is chosen, the player is in no tie and no decider match', async () => {
    await withApp(async (ctx) => {
      const p = await levelSeconds(ctx, ['a', 'b', 'c'], 1);
      await leave(ctx, p.c2!, 'club');
      expect(sorted(idsOf((await view(ctx)).lastSpotTie.players))).toEqual(sorted([p.a2, p.b2]));
      await choose(ctx, 'play_in');
      expect((await deciderMatches(ctx.db)).flatMap((m) => [m.playerAId, m.playerBId])).not.toContain(p.c2);
      expect(await clubInDecider(ctx, [p.c2!])).toBe(0);
    });
  });

  it.each([false, true])('BRK-003 AC4: marked while the decider waits (tap-to-confirm %s), no match with the player stays in a queue or is proposed for one', async (tapToConfirm) => {
    await withApp(async (ctx) => {
      const p = await levelSeconds(ctx, ['a', 'b', 'c'], 1);
      await ctx.db.insert(tables).values({ id: 'tbl-2', tournamentId: 'current', label: 'Stôl 2' });
      await ctx.db.update(tournaments).set({ settings: JSON.stringify({ tapToConfirm }) }).where(eq(tournaments.id, 'current'));
      await choose(ctx, 'mini_round_robin');
      expect(await clubInDecider(ctx, [p.c2!])).toBeGreaterThan(1); // the check sees the player while they play
      await leave(ctx, p.c2!, 'club');
      expect(await clubInDecider(ctx, [p.c2!])).toBe(0);
      await tablesService.dealQueues(ctx.db);
      expect(await clubInDecider(ctx, [p.c2!])).toBe(0);
    });
  });

  it('BRK-003 AC4: a closed decider with the player that the admin moves to a table does not stay there', async () => {
    await withApp(async (ctx) => {
      const p = await levelSeconds(ctx, ['a', 'b', 'c'], 1);
      await choose(ctx, 'mini_round_robin');
      await leave(ctx, p.c2!, 'club');
      const m = (await deciderMatches(ctx.db)).find((x) => [x.playerAId, x.playerBId].includes(p.c2!))!;
      await changeQueue(ctx.db, { kind: 'move', matchId: m.id, version: m.version, toTableId: 'tbl-1', toIndex: 0 }, ADMIN);
      expect(await clubInDecider(ctx, [p.c2!])).toBe(0);
    });
  });

  it.each(WAYS)('BRK-003 AC4: marked or withdrawn (%s) at the moment the decider is chosen, in either order, the player is in no queue', async (how) => {
    await Promise.all([0, 1, 2, 3].map((round) => withApp(async (ctx) => {
      const p = await levelSeconds(ctx, ['a', 'b', 'c'], 1);
      const go = [
        () => ctx.send('POST', 'd1/tie-decider', { decider: 'mini_round_robin' }),
        () => (how === 'club' ? setClubPlayer(ctx.db, p.c2!, true, ADMIN, 'current') : withdrawPlayer(ctx.db, p.c2!, ADMIN, 'current')),
      ];
      const [first, second] = round % 2 === 0 ? go : [go[1]!, go[0]!];
      await Promise.all([first!(), second!()]);
      expect(await clubInDecider(ctx, [p.c2!])).toBe(0);
      const open = await view(ctx);
      expect(open.lastSpotTie.decider).toBeNull();
      expect(sorted(idsOf(open.lastSpotTie.players))).toEqual(sorted([p.a2, p.b2]));
    })));
  });
});
