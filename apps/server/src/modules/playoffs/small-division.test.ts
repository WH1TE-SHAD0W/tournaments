import { and, eq, isNotNull } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { auditEntries } from '../audit/schema.js';
import { divisions } from '../divisions/schema.js';
import { divisionsService } from '../divisions/service.js';
import { loadDivisionResults } from '../exports/service.js';
import { players } from '../registration/schema.js';
import { addGroup, addPlayers, beat, pendingMatch, seedBase, withApp, type Ctx, type Db } from './helpers.test-util.js';

/**
 * #1321: a division whose groups hold fewer than 6 players plays one group, never a bracket, and its group standings
 * are its final placings (DIV-005 items 3 and 4, BRK-001 item 4, BRK-006 item 4).
 */

/** One locked group of `keys`, every match played: the earlier key beats each later one 2-0. */
async function playedGroup(ctx: Ctx, keys: string[], status: 'active' | 'withdrawn' = 'active') {
  await seedBase(ctx.db);
  const p = await addPlayers(ctx.db, keys, status);
  const ids = keys.map((k) => p[k]!);
  await addGroup(ctx.db, 'ga', ids);
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) await beat(ctx.db, 'ga', ids[i]!, ids[j]!);
  return ids;
}

const stageOf = async (db: Db) => (await db.select().from(divisions).where(eq(divisions.id, 'd1')))[0]!.stage;
const stored = async (db: Db) =>
  Object.fromEntries(
    (await db.select({ id: players.id, place: players.finalPlacing }).from(players).where(and(eq(players.divisionId, 'd1'), isNotNull(players.finalPlacing))))
      .map((r) => [r.id, r.place]),
  );

describe('BRK-001 item 4 (#1321): a division under 6 players has no bracket', () => {
  it('BRK-001 AC4: the bracket preview stays closed with the blocker small_division and a confirmation is refused', async () => {
    await withApp(async (ctx) => {
      await playedGroup(ctx, ['a1', 'a2', 'a3', 'a4', 'a5']);
      const preview = await ctx.get('d1/bracket-preview');
      expect(preview.res.status).toBe(200);
      expect(preview.body).toMatchObject({ canConfirm: false, blocker: 'small_division', brackets: null, version: null });
      const confirm = await ctx.send('POST', 'd1/bracket', { mode: 'byes', version: 'f'.repeat(32) });
      expect(confirm.res.status).toBe(409);
      expect(confirm.body).toMatchObject({ code: 'INVALID_STATE', field: 'small_division' });
      expect(await stageOf(ctx.db)).toBe('group_stage');
    });
  });

  it('BRK-001 AC4 Default: the stage route refuses playoffs for it (409 INVALID_STATE, field stage)', async () => {
    await withApp(async (ctx) => {
      await playedGroup(ctx, ['a1', 'a2', 'a3']);
      await expect(divisionsService.updateDivisionStage(ctx.db, 'd1', { stage: 'playoffs' }, 'admin@example.test')).rejects.toMatchObject({
        status: 409, code: 'INVALID_STATE', field: 'stage',
      });
      expect(await stageOf(ctx.db)).toBe('group_stage');
    });
  });

  it('DIV-005 AC4: a division that shrank below 6 (one of 6 withdrawn) also skips the bracket', async () => {
    await withApp(async (ctx) => {
      const ids = await playedGroup(ctx, ['a1', 'a2', 'a3', 'a4', 'a5', 'a6']);
      expect((await ctx.get('d1/bracket-preview')).body.blocker).not.toBe('small_division');
      await ctx.db.update(players).set({ status: 'withdrawn' }).where(eq(players.id, ids[5]!));
      expect((await ctx.get('d1/bracket-preview')).body.blocker).toBe('small_division');
    });
  });
});

describe('DIV-005 item 4 (#1321): only a division of one group skips the bracket', () => {
  it('DIV-005 AC4: two groups left with 5 players (two withdrawn) keep their bracket; no group placings', async () => {
    await withApp(async (ctx) => {
      await seedBase(ctx.db);
      const p = await addPlayers(ctx.db, ['a1', 'a2', 'a3', 'a4', 'b1', 'b2', 'b3']);
      await addGroup(ctx.db, 'ga', [p.a1!, p.a2!, p.a3!, p.a4!]);
      await addGroup(ctx.db, 'gb', [p.b1!, p.b2!, p.b3!]);
      await ctx.db.update(players).set({ status: 'withdrawn' }).where(eq(players.id, p.a4!));
      await ctx.db.update(players).set({ status: 'withdrawn' }).where(eq(players.id, p.b3!));
      expect((await ctx.get('d1/bracket-preview')).body.blocker).not.toBe('small_division');
      expect((await ctx.get('d1/placings')).body).toMatchObject({ status: 'no_bracket', placings: [] });
    });
  });
});

describe('BRK-006 item 4 (#1321): a division without a bracket completes from its group standings', () => {
  it('BRK-006 AC4: while a group match is undecided the placings wait and the completion is refused', async () => {
    await withApp(async (ctx) => {
      await seedBase(ctx.db);
      const p = await addPlayers(ctx.db, ['a1', 'a2', 'a3']);
      await addGroup(ctx.db, 'ga', [p.a1!, p.a2!, p.a3!]);
      await beat(ctx.db, 'ga', p.a1!, p.a2!);
      await beat(ctx.db, 'ga', p.a1!, p.a3!);
      await pendingMatch(ctx.db, 'ga', p.a2!, p.a3!);
      const view = await ctx.get('d1/placings');
      expect(view.body).toMatchObject({ status: 'waiting', reason: 'group_stage_incomplete', canComplete: false, placings: [] });
      const done = await ctx.send('POST', 'd1/complete', { version: 'f'.repeat(32) });
      expect(done.res.status).toBe(409);
      expect(done.body).toMatchObject({ code: 'INVALID_STATE', field: 'group_stage_incomplete' });
      expect(await stageOf(ctx.db)).toBe('group_stage');
    });
  });

  it('BRK-006 AC4, DIV-005 AC4: the standings order is the placings 1 to 4, a fifth gets none; completing stores them and moves to completed', async () => {
    await withApp(async (ctx) => {
      const ids = await playedGroup(ctx, ['a1', 'a2', 'a3', 'a4', 'a5']);
      const view = await ctx.get('d1/placings');
      expect(view.res.status).toBe(200);
      expect(view.body).toMatchObject({ stage: 'group_stage', status: 'fixed', canComplete: true });
      expect(view.body.placings.map((p: { place: number; playerId: string }) => [p.place, p.playerId])).toEqual([
        [1, ids[0]], [2, ids[1]], [3, ids[2]], [4, ids[3]],
      ]);
      // Nothing is stored before the completion.
      expect(await stored(ctx.db)).toEqual({});

      const done = await ctx.send('POST', 'd1/complete', { version: view.body.version });
      expect(done.res.status).toBe(200);
      expect(await stageOf(ctx.db)).toBe('completed');
      expect(await stored(ctx.db)).toEqual({ [ids[0]!]: 1, [ids[1]!]: 2, [ids[2]!]: 3, [ids[3]!]: 4 });
      const audit = await ctx.db.select().from(auditEntries).where(eq(auditEntries.what, 'playoffs.complete'));
      expect(audit).toHaveLength(1);
      expect(audit[0]!.before).toMatchObject({ divisionId: 'd1', stage: 'group_stage' });
      expect((await ctx.get('d1/placings')).body).toMatchObject({ status: 'completed' });
      // Completed, it still has no bracket: the preview keeps saying so (the screen keeps its small-division wording).
      expect((await ctx.get('d1/bracket-preview')).body.blocker).toBe('small_division');
    });
  });

  it('ADM-008, BRK-006 AC2: the completed small division feeds the export and diplomas with its places', async () => {
    await withApp(async (ctx) => {
      await playedGroup(ctx, ['a1', 'a2', 'a3', 'a4']);
      const view = await ctx.get('d1/placings');
      expect((await ctx.send('POST', 'd1/complete', { version: view.body.version })).res.status).toBe(200);
      const results = await loadDivisionResults(ctx.db, 'd1');
      expect(results.placings.map((p) => p.place)).toEqual([1, 2, 3, 4]);
      expect(results.placings.filter((p) => p.place <= 3)).toHaveLength(3);
    });
  });

  it('BRK-006 AC4 Default: players the ranking cannot separate share the place', async () => {
    await withApp(async (ctx) => {
      await seedBase(ctx.db);
      const p = await addPlayers(ctx.db, ['a1', 'a2', 'a3']);
      await addGroup(ctx.db, 'ga', [p.a1!, p.a2!, p.a3!]);
      // A circle with the same sets and points: no criterion separates them (RUL-008 item 4).
      await beat(ctx.db, 'ga', p.a1!, p.a2!);
      await beat(ctx.db, 'ga', p.a2!, p.a3!);
      await beat(ctx.db, 'ga', p.a3!, p.a1!);
      const view = await ctx.get('d1/placings');
      expect(view.body.status).toBe('fixed');
      expect(view.body.placings.map((x: { place: number }) => x.place)).toEqual([1, 1, 1]);
    });
  });

  it('BRK-006 AC3: a withdrawn player takes no place and the next eligible player moves up', async () => {
    await withApp(async (ctx) => {
      const ids = await playedGroup(ctx, ['a1', 'a2', 'a3', 'a4']);
      await ctx.db.update(players).set({ status: 'withdrawn' }).where(eq(players.id, ids[0]!));
      const view = await ctx.get('d1/placings');
      expect(view.body.placings.map((x: { place: number; playerId: string }) => [x.place, x.playerId])).toEqual([
        [1, ids[1]], [2, ids[2]], [3, ids[3]],
      ]);
    });
  });

  it('BRK-006 AC3, ADM-018: a club player in a small division takes no place and the next eligible player moves up', async () => {
    await withApp(async (ctx) => {
      const ids = await playedGroup(ctx, ['a1', 'a2', 'a3', 'a4']);
      await ctx.db.update(players).set({ clubPlayer: true }).where(eq(players.id, ids[1]!));
      const view = await ctx.get('d1/placings');
      expect(view.body.placings.map((x: { place: number; playerId: string }) => [x.place, x.playerId])).toEqual([
        [1, ids[0]], [2, ids[2]], [3, ids[3]],
      ]);
    });
  });

  it('BRK-006 AC4 Default: the stage route alone never completes it without storing its places', async () => {
    await withApp(async (ctx) => {
      await playedGroup(ctx, ['a1', 'a2', 'a3']);
      await expect(divisionsService.updateDivisionStage(ctx.db, 'd1', { stage: 'completed' }, 'admin@example.test')).rejects.toMatchObject({
        status: 409, code: 'INVALID_STATE', field: 'placings',
      });
      expect(await stageOf(ctx.db)).toBe('group_stage');
    });
  });

  it('BRK-006 AC4: a stale version (a result corrected since the admin looked) is refused', async () => {
    await withApp(async (ctx) => {
      await playedGroup(ctx, ['a1', 'a2', 'a3']);
      const done = await ctx.send('POST', 'd1/complete', { version: 'f'.repeat(32) });
      expect(done.res.status).toBe(409);
      expect(done.body).toMatchObject({ code: 'STALE_VERSION' });
    });
  });
});
