import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../../app.js';
import { divisions } from '../../divisions/schema.js';
import { players } from '../../registration/schema.js';
import { matches } from '../../scoring/schema.js';
import { tournaments } from '../../tournament/schema.js';
import { addGroup, addPlayers, seedBase, symmetricGroup, withApp, type Ctx, type Db } from '../../playoffs/helpers.test-util.js';
import { publicProgressSchema } from '../schemas.js';
import { expectPublicResponse } from './public-fields.js';

async function progress(db: Db, tournamentId = 'current') {
  const res = await createApp({ db }).request(`/api/public/t/${tournamentId}/progress`);
  return { res, body: (await res.json()) as Record<string, unknown> };
}

async function match(db: Db, status: typeof matches.$inferInsert.status, stage: 'group' | 'decider' | 'playoff' = 'group', divisionId = 'd1') {
  await db.insert(matches).values({ id: randomUUID(), divisionId, stage, round: 1, status });
}

const ARRIVED = new Date('2026-12-29T07:45:12.000Z');
const NINE = ['a1', 'a2', 'a3', 'b1', 'b2', 'b3', 'c1', 'c2', 'c3'];

/** Three groups of three, all played (nine matches), top 2 advance: ready for the bracket. */
async function groupsPlayed(ctx: Ctx) {
  await seedBase(ctx.db, { mode: 'per_group', count: 2 });
  const p = await addPlayers(ctx.db, NINE);
  await symmetricGroup(ctx.db, 'ga', [p.a1!, p.a2!, p.a3!]);
  await symmetricGroup(ctx.db, 'gb', [p.b1!, p.b2!, p.b3!]);
  await symmetricGroup(ctx.db, 'gc', [p.c1!, p.c2!, p.c3!]);
}

describe('DSH-016: the public progress read', () => {
  it('DSH-016 AC3: completed, walkover and retired are played; scheduled, called and in play only in the total; cancelled in neither; a decider counts', async () => {
    await withApp(async (ctx) => {
      await seedBase(ctx.db);
      for (const status of ['completed', 'walkover', 'retired', 'scheduled', 'called', 'in_play', 'cancelled'] as const) await match(ctx.db, status);
      await match(ctx.db, 'completed', 'decider');
      await match(ctx.db, 'scheduled', 'decider');
      const { res, body } = await progress(ctx.db);
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(body).toMatchObject({ playedMatches: 4, totalMatches: 8 });
    });
  });

  it('DSH-016 AC1: playing counts the active players of a started division, in any stage after pool, and nobody else (DIV-012 item 2)', async () => {
    await withApp(async (ctx) => {
      await seedBase(ctx.db);
      await addPlayers(ctx.db, ['a1', 'a2', 'a3']);
      await addPlayers(ctx.db, ['w1'], 'withdrawn');
      const rest = await addPlayers(ctx.db, ['p1', 'n1']);
      await ctx.db.insert(divisions).values({ id: 'pool', tournamentId: 'current', name: 'Ženy', stage: 'pool' });
      await ctx.db.update(players).set({ divisionId: 'pool' }).where(eq(players.id, rest.p1!));
      await ctx.db.update(players).set({ divisionId: null }).where(eq(players.id, rest.n1!));
      for (const stage of ['started', 'group_stage', 'playoffs', 'completed'] as const) {
        await ctx.db.update(divisions).set({ stage }).where(eq(divisions.id, 'd1'));
        expect((await progress(ctx.db)).body.playingPlayers, stage).toBe(3);
      }
    });
  });

  it('DSH-016 AC1: present counts the active players marked present (ADM-021), with or without a division', async () => {
    await withApp(async (ctx) => {
      await seedBase(ctx.db);
      const p = await addPlayers(ctx.db, ['a1', 'a2', 'a3', 'n1']);
      const gone = await addPlayers(ctx.db, ['w1'], 'withdrawn');
      await ctx.db.update(players).set({ divisionId: null }).where(eq(players.id, p.n1!));
      for (const id of [p.a1!, p.n1!, gone.w1!]) await ctx.db.update(players).set({ arrivedAt: ARRIVED }).where(eq(players.id, id));
      expect((await progress(ctx.db)).body.presentPlayers).toBe(2);
      // A tournament with no division at all still has its present players.
      await ctx.db.update(players).set({ divisionId: null });
      await ctx.db.delete(divisions);
      expect((await progress(ctx.db)).body).toEqual({ presentPlayers: 2, playingPlayers: 0, playedMatches: 0, totalMatches: 0, playoffsPending: false });
    });
  });

  it('PRV-001 AC7: only the number of present players is public: no name, id, arrival time or number of missing players', async () => {
    await withApp(async (ctx) => {
      await seedBase(ctx.db);
      const p = await addPlayers(ctx.db, ['a1', 'a2', 'a3']);
      await ctx.db.update(players).set({ arrivedAt: ARRIVED }).where(eq(players.id, p.a1!));
      const res = await createApp({ db: ctx.db }).request('/api/public/t/current/progress');
      const text = await res.text();
      const body = JSON.parse(text) as Record<string, unknown>;
      expectPublicResponse(body, publicProgressSchema);
      expect(Object.keys(body).sort()).toEqual(['playedMatches', 'playingPlayers', 'playoffsPending', 'presentPlayers', 'totalMatches']);
      expect(body.presentPlayers).toBe(1);
      for (const hidden of [...Object.values(p), 'Jozef', 'Mária', 'Peter', ARRIVED.toISOString().slice(0, 10), 'arrived', 'missing', 'absent']) {
        expect(text).not.toContain(hidden);
      }
    });
  });

  it('DSH-016 AC4: confirming a bracket raises the total, leaves the played count and ends "still to come"', async () => {
    await withApp(async (ctx) => {
      await groupsPlayed(ctx);
      const before = (await progress(ctx.db)).body;
      expect(before).toMatchObject({ playedMatches: 9, totalMatches: 9, playoffsPending: true });
      expect((await ctx.send('POST', 'd1/seed-draw')).res.status).toBe(200);
      const preview = await ctx.get('d1/bracket-preview');
      expect((await ctx.send('POST', 'd1/bracket', { mode: 'byes', version: preview.body.version })).res.status).toBe(201);
      const after = (await progress(ctx.db)).body;
      expect(after).toMatchObject({ playedMatches: 9, playoffsPending: false });
      // Six qualifiers in a bracket of eight: two quarter-finals, two semi-finals, the final and the third place; no bye.
      expect(after.totalMatches).toBe(15);
    });
  });

  it('DSH-016 AC4: a division that skips the bracket (DIV-005 item 4) never says playoff matches are still to come', async () => {
    await withApp(async (ctx) => {
      await seedBase(ctx.db);
      const p = await addPlayers(ctx.db, ['a1', 'a2', 'a3']);
      for (const stage of ['started', 'group_stage'] as const) {
        await ctx.db.update(divisions).set({ stage }).where(eq(divisions.id, 'd1'));
        expect((await progress(ctx.db)).body.playoffsPending, `${stage}, no groups`).toBe(false);
      }
      await addGroup(ctx.db, 'ga', [p.a1!, p.a2!, p.a3!]);
      await match(ctx.db, 'completed');
      expect((await progress(ctx.db)).body.playoffsPending).toBe(false);
    });
  });

  it('DSH-016 AC4, DIV-005 AC5, AC6: the organiser\'s choice for one group decides, with at least 4 eligible players', async () => {
    await withApp(async (ctx) => {
      await seedBase(ctx.db);
      const pending = async (oneGroupPlayoff: 'on' | 'off' | null) => {
        await ctx.db.update(divisions).set({ oneGroupPlayoff }).where(eq(divisions.id, 'd1'));
        return (await progress(ctx.db)).body.playoffsPending;
      };
      const five = await addPlayers(ctx.db, ['a1', 'a2', 'a3', 'a4', 'a5']);
      const choices = async () => [await pending(null), await pending('on'), await pending('off')];
      expect(await choices(), 'five, no groups yet').toEqual([false, true, false]);
      const sixth = await addPlayers(ctx.db, ['a6']);
      await addGroup(ctx.db, 'ga', [...Object.values(five), sixth.a6!]);
      expect(await choices(), 'one group of six').toEqual([true, true, false]);
      for (const id of [five.a1!, five.a2!, five.a3!]) await ctx.db.update(players).set({ clubPlayer: true }).where(eq(players.id, id));
      expect(await choices(), 'three eligible').toEqual([false, false, false]);
    });
  });

  it('DSH-016 AC4: a started division of six or more says so before its groups exist; a pool and a completed one do not', async () => {
    await withApp(async (ctx) => {
      await seedBase(ctx.db);
      await addPlayers(ctx.db, ['a1', 'a2', 'a3', 'b1', 'b2', 'b3']);
      const at = async (stage: 'pool' | 'started' | 'completed') => {
        await ctx.db.update(divisions).set({ stage }).where(eq(divisions.id, 'd1'));
        return (await progress(ctx.db)).body.playoffsPending;
      };
      expect(await at('started')).toBe(true);
      expect(await at('pool')).toBe(false);
      expect(await at('completed')).toBe(false);
    });
  });

  it('DSH-016 AC2: each tournament sees its own numbers and nothing but them; an unknown tournament is 404', async () => {
    await withApp(async (ctx) => {
      await seedBase(ctx.db);
      await addPlayers(ctx.db, ['a1', 'a2']);
      await match(ctx.db, 'completed');
      await ctx.db.insert(tournaments).values({ id: 'other', name: 'Druhý', date: '2026-12-30', venue: 'Košice', status: 'Running', settings: '{}', registrationKeyHash: 'h2', refereePinHash: 'h', pinVersion: 1 });
      // A different number present in each, so a count over every tournament would show.
      await ctx.db.update(players).set({ arrivedAt: ARRIVED });
      for (const n of [1, 2, 3]) {
        await ctx.db.insert(players).values({ tournamentId: 'other', name: `Peter Novák ${n}`, personalTokenHash: `test-token-not-real-other-${n}`, arrivedAt: ARRIVED });
      }
      const own = await progress(ctx.db);
      const other = await progress(ctx.db, 'other');
      expectPublicResponse(own.body, publicProgressSchema);
      expect(own.body).toEqual({ presentPlayers: 2, playingPlayers: 2, playedMatches: 1, totalMatches: 1, playoffsPending: false });
      expect(other.body).toEqual({ presentPlayers: 3, playingPlayers: 0, playedMatches: 0, totalMatches: 0, playoffsPending: false });
      const unknown = await progress(ctx.db, 'nope000000');
      expect(unknown.res.status).toBe(404);
      expect(unknown.body).toEqual({ code: 'NOT_FOUND' });
    });
  });
});
