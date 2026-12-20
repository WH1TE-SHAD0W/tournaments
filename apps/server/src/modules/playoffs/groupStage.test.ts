import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { createTestDatabase } from '../../lib/test-db.js';
import { divisions } from '../divisions/schema.js';
import { matches } from '../scoring/schema.js';
import { addGroup, addPlayers, beat, pendingMatch, seedBase, signIn, symmetricGroup, withApp, type Ctx, type Db } from './helpers.test-util.js';

type EndState = 'completed' | 'walkover' | 'retired' | 'cancelled';
const REFUSED = { code: 'INVALID_STATE', field: 'group_stage_incomplete' };
/** The preview while the group stage is open: it names why, with no bracket, no qualifiers and no version to confirm. */
const CLOSED = {
  canConfirm: false, blocker: 'group_stage_incomplete', version: null, brackets: null, qualifiers: [], players: [], countsSameInBothModes: null,
};

/** A cancelled group match: no winner, no sets (it never counts in the table). */
async function cancelledMatch(db: Db, groupId: string, a: string, b: string) {
  await db.insert(matches).values({ id: randomUUID(), divisionId: 'd1', groupId, round: 3, playerAId: a, playerBId: b, status: 'cancelled' });
}

/** One group of three: a1 beats a2 and a3; the third match (a2 v a3) ends in `last`. */
async function oneGroup(ctx: Ctx, last: EndState) {
  await seedBase(ctx.db, { mode: 'per_group', count: 2 });
  const p = await addPlayers(ctx.db, ['a1', 'a2', 'a3']);
  await addGroup(ctx.db, 'ga', [p.a1!, p.a2!, p.a3!]);
  await beat(ctx.db, 'ga', p.a1!, p.a2!);
  await beat(ctx.db, 'ga', p.a1!, p.a3!);
  if (last === 'cancelled') await cancelledMatch(ctx.db, 'ga', p.a2!, p.a3!);
  else await beat(ctx.db, 'ga', p.a2!, p.a3!, [[11, 5], [11, 5]], last);
  return p;
}

/** Three alike groups of three, every match finished: 6 qualifiers once the seed draw is made. */
async function threeGroups(ctx: Ctx) {
  await seedBase(ctx.db, { mode: 'per_group', count: 2 });
  const p = await addPlayers(ctx.db, ['a1', 'a2', 'a3', 'b1', 'b2', 'b3', 'c1', 'c2', 'c3']);
  await symmetricGroup(ctx.db, 'ga', [p.a1!, p.a2!, p.a3!]);
  await symmetricGroup(ctx.db, 'gb', [p.b1!, p.b2!, p.b3!]);
  await symmetricGroup(ctx.db, 'gc', [p.c1!, p.c2!, p.c3!]);
  return p;
}

const playoffMatches = (db: Db) =>
  db.select().from(matches).where(and(eq(matches.divisionId, 'd1'), eq(matches.stage, 'playoff')));
const stageOf = async (db: Db) => (await db.select().from(divisions).where(eq(divisions.id, 'd1')))[0]!.stage;

describe('BRK-001 AC1: the bracket preview opens only once every group match is finished', () => {
  it.each<EndState>(['completed', 'walkover', 'retired', 'cancelled'])(
    'BRK-001 AC1: a group match ended as %s counts as finished; the stage is complete and the preview opens',
    async (last) => {
      await withApp(async (ctx) => {
        await oneGroup(ctx, last);
        const { res, body } = await ctx.get('d1/group-stage');
        expect(res.status).toBe(200);
        expect(res.headers.get('cache-control')).toBe('no-store');
        expect(body).toEqual({ divisionId: 'd1', stage: 'group_stage', complete: true, totalMatches: 3, unfinishedMatches: 0, bracketOpen: true });
        const preview = await ctx.get('d1/bracket-preview');
        expect(preview.res.status).toBe(200);
        expect(preview.body.divisionId).toBe('d1');
        expect(preview.body.blocker).not.toBe('group_stage_incomplete');
      });
    },
  );

  it.each(['scheduled', 'called', 'in_play'] as const)(
    'BRK-001 AC1: one group match still %s keeps the stage open; the preview is closed with a code and the confirmation refused',
    async (status) => {
      await withApp(async (ctx) => {
        const p = await threeGroups(ctx);
        expect((await ctx.send('POST', 'd1/seed-draw')).res.status).toBe(200);
        const { body: open } = await ctx.get('d1/bracket-preview');
        expect(open.canConfirm).toBe(true);

        await ctx.db.insert(matches).values({
          id: randomUUID(), divisionId: 'd1', groupId: 'gb', round: 2, playerAId: p.b1!, playerBId: p.b2!, status,
        });
        const { body } = await ctx.get('d1/group-stage');
        expect(body).toMatchObject({ complete: false, totalMatches: 10, unfinishedMatches: 1, bracketOpen: false });

        const preview = await ctx.get('d1/bracket-preview');
        expect(preview.res.status).toBe(200);
        expect(preview.body).toMatchObject(CLOSED);

        const confirm = await ctx.send('POST', 'd1/bracket', { mode: 'byes', version: open.version });
        expect(confirm.res.status).toBe(409);
        expect(confirm.body).toEqual(REFUSED);
        expect(await playoffMatches(ctx.db)).toHaveLength(0);
        expect(await stageOf(ctx.db)).toBe('group_stage');
      });
    },
  );

  it('BRK-001 AC1: once the last open match finishes, the preview opens and the bracket can be confirmed', async () => {
    await withApp(async (ctx) => {
      const p = await threeGroups(ctx);
      // Each group's matches end in a different way: a retirement and a walkover with their sets, plus a cancelled one.
      await beat(ctx.db, 'ga', p.a1!, p.a2!, [[11, 5], [11, 5]], 'retired');
      await beat(ctx.db, 'gb', p.b1!, p.b2!, [[11, 5], [11, 5]], 'walkover');
      await cancelledMatch(ctx.db, 'gc', p.c1!, p.c2!);
      await pendingMatch(ctx.db, 'gc', p.c2!, p.c3!, 'in_play');
      expect((await ctx.get('d1/bracket-preview')).body).toMatchObject(CLOSED);

      await ctx.db.update(matches).set({ status: 'cancelled' }).where(and(eq(matches.groupId, 'gc'), eq(matches.status, 'in_play')));
      expect((await ctx.get('d1/group-stage')).body).toMatchObject({ complete: true, unfinishedMatches: 0, bracketOpen: true });
      expect((await ctx.send('POST', 'd1/seed-draw')).res.status).toBe(200);
      const { res, body: preview } = await ctx.get('d1/bracket-preview');
      expect(res.status).toBe(200);
      expect(preview.canConfirm).toBe(true);
      const confirm = await ctx.send('POST', 'd1/bracket', { mode: 'byes', version: preview.version });
      expect(confirm.res.status).toBe(201);
      expect(await stageOf(ctx.db)).toBe('playoffs');
      // After the confirmation the stage stays open for the bracket view.
      expect((await ctx.get('d1/group-stage')).body).toMatchObject({ stage: 'playoffs', complete: true, bracketOpen: true });
    });
  });

  it('BRK-001 AC1: a division with no group match is not complete and the preview stays closed', async () => {
    await withApp(async (ctx) => {
      await seedBase(ctx.db);
      // Six players, so the division goes on to a bracket (fewer skip it, BRK-001 item 4).
      const p = await addPlayers(ctx.db, ['a1', 'a2', 'a3', 'a4', 'a5', 'a6']);
      await addGroup(ctx.db, 'ga', [p.a1!, p.a2!, p.a3!, p.a4!, p.a5!, p.a6!], false);
      expect((await ctx.get('d1/group-stage')).body).toEqual({
        divisionId: 'd1', stage: 'group_stage', complete: false, totalMatches: 0, unfinishedMatches: 0, bracketOpen: false,
      });
      const preview = await ctx.get('d1/bracket-preview');
      expect(preview.res.status).toBe(200);
      expect(preview.body).toMatchObject({ ...CLOSED, status: 'no_groups' });
    });
  });

  it('BRK-001 AC1: the state carries ids and counts only; an unknown division is a 404', async () => {
    await withApp(async (ctx) => {
      await oneGroup(ctx, 'completed');
      const { text } = await ctx.get('d1/group-stage');
      for (const secret of ['+421', 'example.test', 'test-token-not-real', '"name"', '"age"', '"sex"']) expect(text).not.toContain(secret);
      expect((await ctx.get('nope/group-stage')).res.status).toBe(404);
    });
  });

  it('BRK-001 AC1: the group stage state answers 401 to a visitor and a referee', async () => {
    const t = await createTestDatabase();
    try {
      await seedBase(t.db);
      const app = createApp({ db: t.db });
      const refereeCookie = await signIn(t.db, 'referee@example.test', 'organiser');
      for (const cookie of [undefined, refereeCookie]) {
        const res = await app.request('/api/admin/playoffs/d1/group-stage', { headers: cookie ? { Cookie: cookie } : {} });
        expect(res.status).toBe(401);
      }
    } finally {
      await t.cleanup();
    }
  });
});
