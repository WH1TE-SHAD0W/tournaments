import { eq } from 'drizzle-orm';
import { describe, it, expect } from 'vitest';
import { players } from '../registration/schema.js';
import { addPlayers, seedBase, symmetricGroup, withApp, type Ctx, type Db } from './helpers.test-util.js';

/**
 * ADM-019 item 4 / BRK-004 item 7 (#1326): the bracket preview's "Preskočení" row, the skipped club players of each
 * group and the eligible player who moved up into each spot. Admin only (`GET /api/admin/playoffs/:id/qualifiers`).
 */

const markClub = (db: Db, id: string) => db.update(players).set({ clubPlayer: true }).where(eq(players.id, id));

type Skipped = Array<{
  groupId: string;
  groupName: string;
  pairs: Array<{ skipped: { playerId: string; name: string; nickname: string | null }; movedUp: { playerId: string; name: string; nickname: string | null } | null }>;
}>;

/** Two groups of three in division d1; `1` beats `2` and `3`, `2` beats `3`, so the groups are level with each other. */
async function twoGroups(ctx: Ctx, opts: { mode?: 'per_group' | 'total'; count?: number } = {}) {
  await seedBase(ctx.db, { mode: opts.mode ?? 'per_group', count: opts.count ?? 2 });
  const p = await addPlayers(ctx.db, ['a1', 'a2', 'a3', 'b1', 'b2', 'b3']);
  await symmetricGroup(ctx.db, 'ga', [p.a1!, p.a2!, p.a3!]);
  await symmetricGroup(ctx.db, 'gb', [p.b1!, p.b2!, p.b3!]);
  return p;
}

const nameOf = async (db: Db, id: string) => (await db.select({ name: players.name }).from(players).where(eq(players.id, id)))[0]!.name;

describe('ADM-019 item 4 / BRK-004 item 7: the skipped club players and who moved up', () => {
  it('ADM-019 AC4 / BRK-004 AC7: a qualifier rule per group pairs the club player who won the group with the third-placed player; a group without one has no row', async () => {
    await withApp(async (ctx) => {
      const p = await twoGroups(ctx, { mode: 'per_group', count: 2 });
      await markClub(ctx.db, p.a1!);
      const { body } = await ctx.get('d1/qualifiers');
      const skipped = body.skipped as Skipped;
      expect(skipped).toHaveLength(1);
      expect(skipped[0]!.groupId).toBe('ga');
      expect(skipped[0]!.groupName).toBe('Skupina ga');
      expect(skipped[0]!.pairs).toEqual([
        { skipped: { playerId: p.a1, name: await nameOf(ctx.db, p.a1!), nickname: null }, movedUp: { playerId: p.a3, name: await nameOf(ctx.db, p.a3!), nickname: null } },
      ]);
      // The real qualifiers are the ones who moved up; the skipped player is in neither list.
      expect(body.qualifiers.map((q: { playerId: string }) => q.playerId)).not.toContain(p.a1);
    });
  });

  it('ADM-019 AC4 / BRK-004 AC7: a group with fewer eligible players than spots leaves a pair without anybody who moved up (movedUp null)', async () => {
    await withApp(async (ctx) => {
      const p = await twoGroups(ctx, { mode: 'per_group', count: 2 });
      await markClub(ctx.db, p.a1!);
      await markClub(ctx.db, p.a2!);
      const { body } = await ctx.get('d1/qualifiers');
      const skipped = body.skipped as Skipped;
      expect(skipped).toHaveLength(1);
      expect(skipped[0]!.pairs.map((x) => [x.skipped.playerId, x.movedUp?.playerId ?? null])).toEqual([
        [p.a1, p.a3],
        [p.a2, null],
      ]);
    });
  });

  it('ADM-019 AC4 / BRK-004 AC7: a total for the division pairs across it in the cross-group comparison order, each pair in the skipped player\'s group', async () => {
    await withApp(async (ctx) => {
      const p = await twoGroups(ctx, { mode: 'total', count: 2 });
      await markClub(ctx.db, p.a1!);
      await markClub(ctx.db, p.b1!);
      const { body } = await ctx.get('d1/qualifiers');
      const skipped = body.skipped as Skipped;
      expect(skipped.map((g) => [g.groupId, g.pairs.map((x) => [x.skipped.playerId, x.movedUp?.playerId ?? null])])).toEqual([
        ['ga', [[p.a1, p.a2]]],
        ['gb', [[p.b1, p.b2]]],
      ]);
      expect(new Set(body.qualifiers.map((q: { playerId: string }) => q.playerId))).toEqual(new Set([p.a2, p.b2]));
    });
  });

  it('ADM-019 AC4: with no club player the row is empty, and the names in it are the group\'s own players', async () => {
    await withApp(async (ctx) => {
      const p = await twoGroups(ctx, { mode: 'per_group', count: 1 });
      expect((await ctx.get('d1/qualifiers')).body.skipped).toEqual([]);
      await markClub(ctx.db, p.b1!);
      const { body } = await ctx.get('d1/qualifiers');
      const skipped = body.skipped as Skipped;
      expect(skipped.map((g) => g.groupId)).toEqual(['gb']);
      expect(skipped[0]!.pairs[0]!.skipped.name).toBe(await nameOf(ctx.db, p.b1!));
      expect(skipped[0]!.pairs[0]!.movedUp!.playerId).toBe(p.b2);
    });
  });
});
