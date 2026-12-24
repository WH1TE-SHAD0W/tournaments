import { randomUUID } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import { describe, it, expect } from 'vitest';
import { auditEntries } from '../audit/schema.js';
import { groupMemberships, groups } from '../divisions/group-schema.js';
import { divisions } from '../divisions/schema.js';
import { divisionsService } from '../divisions/service.js';
import { setClubPlayer, withdrawPlayer } from '../registration/service.js';
import { editMatchAsAdmin } from '../scoring/admin-edit.js';
import { correctMatch } from '../scoring/correct.js';
import { matches } from '../scoring/schema.js';
import { changeQueue } from '../tables/queue-service.js';
import { players } from '../registration/schema.js';
import { tables } from '../tables/schema.js';
import { tablesService } from '../tables/service.js';
import { tournaments } from '../tournament/schema.js';
import { addGroup, addPlayers, beat, seedBase, symmetricGroup, withApp, type Ctx, type Db } from './helpers.test-util.js';

/** `count` alike groups and count + 1 spots: every 2nd place is level for the one spot left. */
async function lastSpotTie(db: Db, count: 2 | 3) {
  await seedBase(db, { mode: 'total', count: count + 1 });
  const letters = ['a', 'b', 'c'].slice(0, count);
  const p = await addPlayers(db, letters.flatMap((l) => [`${l}1`, `${l}2`, `${l}3`]));
  for (const l of letters) await symmetricGroup(db, `g${l}`, [p[`${l}1`]!, p[`${l}2`]!, p[`${l}3`]!]);
  return p;
}

/** Another division with no groups, one match in its pool per pair, of the given stage. */
async function otherDivision(db: Db, id: string, stage: 'group' | 'playoff', rounds: number[]) {
  await db.insert(divisions).values({ id, tournamentId: 'current', name: `Divízia ${id}`, stage: stage === 'group' ? 'group_stage' : 'playoffs' });
  const keys = rounds.flatMap((_, i) => [`${id}-${i}a`, `${id}-${i}b`]);
  const p = await addPlayers(db, keys);
  await db.update(players).set({ divisionId: id }).where(inArray(players.id, Object.values(p)));
  let groupId: string | null = null;
  if (stage === 'group') {
    groupId = `${id}-g`;
    await db.insert(groups).values({ id: groupId, divisionId: id, name: 'Skupina X', locked: true });
    await db.insert(groupMemberships).values(keys.map((k, i) => ({ id: `${id}-m${i}`, groupId: groupId!, playerId: p[k]!, position: i + 1 })));
  }
  const ids = rounds.map(() => randomUUID());
  await db.insert(matches).values(rounds.map((round, i) => ({
    id: ids[i]!, divisionId: id, groupId, stage, round, playerAId: p[`${id}-${i}a`]!, playerBId: p[`${id}-${i}b`]!, status: 'scheduled' as const, bestOf: 3,
  })));
  return ids;
}

const byId = async (db: Db, id: string) => (await db.select().from(matches).where(eq(matches.id, id)))[0]!;
const queueOf = async (db: Db, tableId: string) =>
  (await db.select().from(matches).where(and(eq(matches.tableId, tableId), inArray(matches.status, ['scheduled', 'called', 'in_play']))))
    .sort((x, y) => (x.queuePosition ?? 0) - (y.queuePosition ?? 0)).map((m) => m.id);
const setSettings = (db: Db, settings: object) => db.update(tournaments).set({ settings: JSON.stringify(settings) }).where(eq(tournaments.id, 'current'));

async function choose(ctx: Ctx, decider: 'play_in' | 'mini_round_robin' | 'draw', groupId?: string): Promise<string[]> {
  const { res, body } = await ctx.send('POST', 'd1/tie-decider', { decider, ...(groupId ? { groupId } : {}) });
  expect(res.status).toBe(200);
  return body.matchIds;
}

describe('BRK-003 AC2 (#1557): decider matches are dealt into the table queues like any match', () => {
  it('BRK-003 AC2: a play-in goes into a queue, is called as the first match there, and the deal is audited and announced', async () => {
    await withApp(async (ctx) => {
      await lastSpotTie(ctx.db, 2);
      const [before] = await ctx.db.select().from(tables);
      const [id] = await choose(ctx, 'play_in');
      expect(await byId(ctx.db, id!)).toMatchObject({ stage: 'decider', groupId: null, tableId: 'tbl-1', queuePosition: 1, status: 'called' });
      const deals = await ctx.db.select().from(auditEntries).where(eq(auditEntries.what, 'table.deal_queues'));
      expect(deals.map((a) => a.matchId)).toEqual([id]);
      const [after] = await ctx.db.select().from(tables);
      expect(after!.eventSeq).toBeGreaterThan(before!.eventSeq);
    });
  });

  it('BRK-003 AC2: the decider of a tie inside a group is dealt too, and a draw deals nothing', async () => {
    await withApp(async (ctx) => {
      // a, b and c beat each other in a circle and all beat d: three level players for two spots.
      await seedBase(ctx.db, { mode: 'per_group', count: 2 });
      const p = await addPlayers(ctx.db, ['a', 'b', 'c', 'd']);
      await addGroup(ctx.db, 'ga', [p.a!, p.b!, p.c!, p.d!]);
      await beat(ctx.db, 'ga', p.a!, p.b!);
      await beat(ctx.db, 'ga', p.b!, p.c!);
      await beat(ctx.db, 'ga', p.c!, p.a!);
      for (const k of ['a', 'b', 'c']) await beat(ctx.db, 'ga', p[k]!, p.d!);
      const q = await addPlayers(ctx.db, ['e', 'f', 'g']); // a second group: one group of four plays no bracket
      await symmetricGroup(ctx.db, 'gb', [q.e!, q.f!, q.g!]);
      const ids = await choose(ctx, 'mini_round_robin', 'ga');
      expect(ids).toHaveLength(3);
      expect((await queueOf(ctx.db, 'tbl-1')).sort()).toEqual([...ids].sort());
    });
    await withApp(async (ctx) => {
      await lastSpotTie(ctx.db, 2);
      expect(await choose(ctx, 'draw')).toEqual([]);
      expect(await queueOf(ctx.db, 'tbl-1')).toEqual([]);
    });
  });

  it('BRK-003 AC2 & RUL-012 AC3: with several tables a mini round-robin never puts a player in the same place of two queues', async () => {
    await withApp(async (ctx) => {
      await lastSpotTie(ctx.db, 3);
      await ctx.db.insert(tables).values([2, 3].map((i) => ({ id: `tbl-${i}`, tournamentId: 'current', label: `Stôl ${i}` })));
      const ids = await choose(ctx, 'mini_round_robin');
      const rows = await Promise.all(ids.map((id) => byId(ctx.db, id)));
      const dealt = rows.filter((r) => r.tableId !== null);
      expect(dealt.length).toBeGreaterThan(0);
      const seen = new Set<string>();
      for (const r of dealt) for (const player of [r.playerAId, r.playerBId]) {
        expect(seen.has(`${r.queuePosition}|${player}`)).toBe(false);
        seen.add(`${r.queuePosition}|${player}`);
      }
      expect(rows.filter((r) => r.status === 'called')).toHaveLength(1); // any two of the three share a player
    });
  });

  it('BRK-003 AC2 Default & TAB-002 AC1: deciders go ahead of the bracket and group matches still waiting, lower rounds first; queued matches keep their places', async () => {
    await withApp(async (ctx) => {
      await lastSpotTie(ctx.db, 3);
      const [first, waiting] = await otherDivision(ctx.db, 'd0', 'playoff', [1, 1]);
      const pool = await otherDivision(ctx.db, 'd2', 'group', [1]);
      await setSettings(ctx.db, { queueDepth: 4 });
      await ctx.db.update(matches).set({ tableId: 'tbl-1', queuePosition: 1 }).where(eq(matches.id, first!));
      const ids = await choose(ctx, 'mini_round_robin');
      expect(await queueOf(ctx.db, 'tbl-1')).toEqual([first, ...ids]);
      const rounds = await Promise.all(ids.map(async (id) => (await byId(ctx.db, id)).round));
      expect(rounds).toEqual([1, 2, 3]);
      for (const id of [waiting, ...pool]) expect((await byId(ctx.db, id!)).tableId).toBeNull();
    });
  });

  it('TAB-003 AC1: deciders over the queue depth, or created before they were dealt, get a place at the next refill', async () => {
    await withApp(async (ctx) => {
      await lastSpotTie(ctx.db, 3);
      await setSettings(ctx.db, { queueDepth: 1 });
      const ids = await choose(ctx, 'mini_round_robin');
      expect(await queueOf(ctx.db, 'tbl-1')).toEqual([ids[0]]);
      const [m] = await ctx.db.select().from(matches).where(eq(matches.id, ids[0]!));
      await ctx.db.update(matches).set({ status: 'completed', winnerId: m!.playerAId }).where(eq(matches.id, ids[0]!));
      await ctx.db.transaction((tx) => tablesService.endMatchAtTable(tx, ids[0]!));
      expect(await queueOf(ctx.db, 'tbl-1')).toEqual([ids[1]]);
      // As stored before #1557: scheduled, in no queue.
      await ctx.db.update(matches).set({ tableId: null, queuePosition: null, status: 'scheduled' }).where(eq(matches.id, ids[1]!));
      await tablesService.dealQueues(ctx.db);
      expect(await queueOf(ctx.db, 'tbl-1')).toEqual([ids[1]]);
    });
  });

  it('TAB-003 AC4: with tap-to-confirm on, a decider waits in the admin\'s list', async () => {
    await withApp(async (ctx) => {
      await lastSpotTie(ctx.db, 2);
      await setSettings(ctx.db, { tapToConfirm: true });
      const [id] = await choose(ctx, 'play_in');
      expect((await byId(ctx.db, id!)).tableId).toBeNull();
      expect((await tablesService.pendingMoves(ctx.db)).refills).toEqual([{ matchId: id, tableId: 'tbl-1', queuePosition: 1 }]);
    });
  });

  it('TAB-004 AC1: the admin moves a dealt decider to another table and a refill leaves it there', async () => {
    await withApp(async (ctx) => {
      await lastSpotTie(ctx.db, 2);
      await ctx.db.insert(tables).values({ id: 'tbl-2', tournamentId: 'current', label: 'Stôl 2' });
      const [id] = await choose(ctx, 'play_in');
      const m = await byId(ctx.db, id!);
      expect(m.tableId).toBe('tbl-1');
      await changeQueue(ctx.db, { kind: 'move', matchId: id!, version: m.version, toTableId: 'tbl-2', toIndex: 0 }, 'admin@example.test');
      await tablesService.dealQueues(ctx.db);
      expect((await byId(ctx.db, id!)).tableId).toBe('tbl-2');
    });
  });

  /** Three level players for one spot, a mini round-robin on two tables. */
  async function miniOfThree(ctx: Ctx) {
    const p = await lastSpotTie(ctx.db, 3);
    await ctx.db.insert(tables).values({ id: 'tbl-2', tournamentId: 'current', label: 'Stôl 2' });
    return { p, ids: await choose(ctx, 'mini_round_robin') };
  }
  const onTables = async (ctx: Ctx) => [...await queueOf(ctx.db, 'tbl-1'), ...await queueOf(ctx.db, 'tbl-2')].sort();

  it('BRK-003 AC4 & AC2: marking a tied player as a club player takes the old deciders off the tables; unmarking deals them again', async () => {
    await withApp(async (ctx) => {
      const { p, ids } = await miniOfThree(ctx);
      const dealt = await onTables(ctx);
      expect(dealt.length).toBeGreaterThan(0);
      await setClubPlayer(ctx.db, p.c2!, true, 'admin@example.test', 'current');
      expect(await onTables(ctx)).toEqual([]);
      for (const id of ids) expect(await byId(ctx.db, id)).toMatchObject({ tableId: null, queuePosition: null, status: 'scheduled' });
      // The tie is now between two players: the new play-in is the only decider in the queues.
      const [again] = await choose(ctx, 'play_in');
      expect(await onTables(ctx)).toEqual([again]);
      await setClubPlayer(ctx.db, p.c2!, false, 'admin@example.test', 'current');
      expect(await onTables(ctx)).toEqual(dealt);
    });
  });

  it('BRK-003 AC2: a withdrawal of a tied player leaves no decider of the old tie on a table', async () => {
    await withApp(async (ctx) => {
      const { p, ids } = await miniOfThree(ctx);
      await withdrawPlayer(ctx.db, p.c2!, 'admin@example.test', 'current');
      const waiting = (await Promise.all(ids.map((id) => byId(ctx.db, id)))).filter((m) => m.status !== 'walkover');
      expect(waiting).toHaveLength(1);
      expect(waiting[0]).toMatchObject({ tableId: null, status: 'scheduled' });
    });
  });

  it.each(['referee', 'admin'] as const)('BRK-003 AC2: a group result corrected by the %s that changes the tie takes the old deciders off the tables', async (by) => {
    await withApp(async (ctx) => {
      const { p, ids } = await miniOfThree(ctx);
      const [m] = await ctx.db.select().from(matches).where(and(eq(matches.playerAId, p.c2!), eq(matches.playerBId, p.c3!)));
      const sets = [[11, 5], [5, 11], [11, 5]].map(([pointsA, pointsB]) => ({ pointsA: pointsA!, pointsB: pointsB! }));
      if (by === 'referee') await correctMatch(ctx.db, m!.id, { version: m!.version, refereeName: 'Ján Varga', sets } as Parameters<typeof correctMatch>[2]);
      else await editMatchAsAdmin(ctx.db, m!.id, { version: m!.version, status: 'completed', sets } as Parameters<typeof editMatchAsAdmin>[2], 'admin@example.test');
      expect((await ctx.get('d1/qualifiers')).body.lastSpotTie.players).toHaveLength(2);
      expect(await onTables(ctx)).toEqual([]);
      expect(ids).toHaveLength(3);
      // Settled by a draw, the bracket can open and the old deciders stay out of the queues.
      await choose(ctx, 'draw');
      expect(await onTables(ctx)).toEqual([]);
    });
  });

  it.each(['off', 'withdrawal'] as const)('BRK-003 AC2 & DIV-005 AC5: a group that ends up without a bracket (%s) keeps no decider on a table', async (how) => {
    await withApp(async (ctx) => {
      // One group of six: a wins all, b beats all but a; c, d and e are a circle above f and share places 3 to 5 across the cut.
      await seedBase(ctx.db, { mode: 'per_group', count: 4 });
      if (how === 'off') await ctx.db.update(divisions).set({ oneGroupPlayoff: 'on' }).where(eq(divisions.id, 'd1'));
      const keys = ['a', 'b', 'c', 'd', 'e', 'f'];
      const p = await addPlayers(ctx.db, keys);
      await addGroup(ctx.db, 'ga', keys.map((k) => p[k]!));
      for (let i = 0; i < 6; i++) for (let j = i + 1; j < 6; j++) {
        const [w, l] = keys[i] === 'c' && keys[j] === 'e' ? [j, i] : [i, j];
        await beat(ctx.db, 'ga', p[keys[w]!]!, p[keys[l]!]!);
      }
      expect(await choose(ctx, 'mini_round_robin', 'ga')).toHaveLength(3);
      expect((await queueOf(ctx.db, 'tbl-1')).length).toBeGreaterThan(0);
      if (how === 'off') await divisionsService.updateDivision(ctx.db, 'd1', { oneGroupPlayoff: 'off' });
      else await withdrawPlayer(ctx.db, p.a!, 'admin@example.test', 'current'); // five left: no bracket
      expect(await queueOf(ctx.db, 'tbl-1')).toEqual([]);
    });
  });
});
