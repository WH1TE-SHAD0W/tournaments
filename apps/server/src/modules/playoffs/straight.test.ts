import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { auditEntries } from '../audit/schema.js';
import { divisions } from '../divisions/schema.js';
import { players } from '../registration/schema.js';
import { matches } from '../scoring/schema.js';
import { lockTableQueues } from '../tables/service.js';
import { addPlayers, seedBase, symmetricGroup, withApp, type Ctx, type Db } from './helpers.test-util.js';

/** Division d1 started straight to its bracket (DIV-005 item 4): no groups, `n` active players. */
async function straight(ctx: Ctx, n: number) {
  await seedBase(ctx.db);
  await ctx.db.update(divisions).set({ stage: 'started', smallDivisionChoice: 'straight_to_bracket' }).where(eq(divisions.id, 'd1'));
  return addPlayers(ctx.db, Array.from({ length: n }, (_, i) => `s${i + 1}`));
}

const playoffMatches = (db: Db) => db.select().from(matches).where(and(eq(matches.divisionId, 'd1'), eq(matches.stage, 'playoff')));
const audits = (db: Db, what: string) => db.select().from(auditEntries).where(eq(auditEntries.what, what));
type Q = { seed: number; playerId: string };
const order = (body: { qualifiers: Q[] }) => body.qualifiers.map((q) => q.playerId);

describe('BRK-004 item 4 (#893): a division straight to the bracket draws its seed order at random', () => {
  it('BRK-004 item 4: before the draw there is nothing to confirm; the draw orders every active player and is audited', async () => {
    await withApp(async (ctx) => {
      const p = await straight(ctx, 5);
      const before = await ctx.get('d1/bracket-preview');
      expect(before.res.status).toBe(200);
      expect(before.body.blocker).toBe('not_drawn');
      expect(before.body.canConfirm).toBe(false);
      expect(before.body.straight).toEqual({ drawn: false, locked: false, confirmed: false });

      const drawn = await ctx.send('POST', 'd1/bracket-draw');
      expect(drawn.res.status).toBe(200);
      expect([...drawn.body.order].sort()).toEqual(Object.values(p).sort());

      const preview = await ctx.get('d1/bracket-preview');
      expect(preview.body.canConfirm).toBe(true);
      expect(preview.body.blocker).toBeNull();
      expect(preview.body.qualifiers.map((q: Q) => q.seed)).toEqual([1, 2, 3, 4, 5]);
      expect(order(preview.body)).toEqual(drawn.body.order);
      expect(preview.body.brackets.byes.size).toBe(8);
      expect(preview.body.straight).toEqual({ drawn: true, locked: false, confirmed: false });
      // Names for the admin, never age, sex or contact details.
      for (const field of ['age', 'sex', 'phone', 'email', 'personalTokenHash']) expect(preview.text).not.toContain(`"${field}"`);

      // Owner's answer (2026-12-18): the draw is kept in divisions.bracket_draw, ids only.
      const [stored] = await ctx.db.select().from(divisions).where(eq(divisions.id, 'd1'));
      expect(stored!.bracketDraw).toMatchObject({ order: drawn.body.order });
      expect(stored!.tieDraw).toBeNull();
      const [entry] = await audits(ctx.db, 'playoffs.bracket_draw');
      expect(entry!.after).toMatchObject({ divisionId: 'd1', order: drawn.body.order });
      expect(typeof (entry!.after as { seed: unknown }).seed).toBe('number');
      expect(JSON.stringify(entry)).not.toContain('Horváth');
    });
  });

  it('BRK-004 item 4 Default: the draw re-runs until the confirmation, each run audited; after it a draw is refused', async () => {
    await withApp(async (ctx) => {
      await straight(ctx, 4);
      expect((await ctx.send('POST', 'd1/bracket-draw')).res.status).toBe(200);
      expect((await ctx.send('POST', 'd1/bracket-draw')).res.status).toBe(200);
      expect(await audits(ctx.db, 'playoffs.bracket_draw')).toHaveLength(2);
      const { body } = await ctx.get('d1/bracket-preview');
      expect((await ctx.send('POST', 'd1/bracket', { mode: 'byes', version: body.version })).res.status).toBe(201);
      const again = await ctx.send('POST', 'd1/bracket-draw');
      expect(again.res.status).toBe(409);
      expect(again.body).toMatchObject({ code: 'INVALID_STATE' });
      expect(await audits(ctx.db, 'playoffs.bracket_draw')).toHaveLength(2);
    });
  });

  it('BRK-004 item 4: confirming builds the bracket in the chosen mode, the best meets the worst, with a third-place match (RUL-011)', async () => {
    await withApp(async (ctx) => {
      await straight(ctx, 4);
      await ctx.send('POST', 'd1/bracket-draw');
      const { body } = await ctx.get('d1/bracket-preview');
      const seeds = order(body);
      const confirmed = await ctx.send('POST', 'd1/bracket', { mode: 'byes', version: body.version });
      expect(confirmed.res.status).toBe(201);
      const rows = await playoffMatches(ctx.db);
      const first = rows.filter((m) => m.round === 1).map((m) => new Set([m.playerAId, m.playerBId]));
      expect(first).toContainEqual(new Set([seeds[0], seeds[3]]));
      expect(first).toContainEqual(new Set([seeds[1], seeds[2]]));
      // RUL-011 item 1: the semi-final losers go to the third-place match.
      expect(rows.filter((m) => m.loserNextMatchId !== null)).toHaveLength(2);
      expect(rows.every((m) => m.groupId === null)).toBe(true);
      expect(await ctx.db.select().from(matches).where(and(eq(matches.divisionId, 'd1'), eq(matches.stage, 'group')))).toHaveLength(0);
      const [div] = await ctx.db.select().from(divisions).where(eq(divisions.id, 'd1'));
      expect(div!.stage).toBe('playoffs');
      expect(div!.bracketMode).toBe('byes');
    });
  });

  it('BRK-004 item 4: the admin may choose the play-in mode; 3 players play a play-in and a final, no third-place match', async () => {
    await withApp(async (ctx) => {
      await straight(ctx, 3);
      await ctx.send('POST', 'd1/bracket-draw');
      const { body } = await ctx.get('d1/bracket-preview');
      expect((await ctx.send('POST', 'd1/bracket', { mode: 'play_in', version: body.version })).res.status).toBe(201);
      const rows = await playoffMatches(ctx.db);
      expect(rows.some((m) => m.round === 0)).toBe(true);
      expect(rows.filter((m) => m.loserNextMatchId !== null)).toHaveLength(0);
      const [div] = await ctx.db.select().from(divisions).where(eq(divisions.id, 'd1'));
      expect(div!.bracketMode).toBe('play_in');
    });
  });

  it('BRK-004 item 4 Default: a player who leaves after the draw needs a new draw before the bracket can be confirmed', async () => {
    await withApp(async (ctx) => {
      const p = await straight(ctx, 4);
      await ctx.send('POST', 'd1/bracket-draw');
      await ctx.db.update(players).set({ status: 'withdrawn' }).where(eq(players.id, p.s1!));
      const { body } = await ctx.get('d1/bracket-preview');
      expect(body.blocker).toBe('not_drawn');
      expect(body.canConfirm).toBe(false);
    });
  });
});

describe('BRK-004 item 4 (#893): the third-place match follows the bracket size (RUL-011 item 1, BRK-006 item 1)', () => {
  for (const [n, third] of [[2, 0], [3, 0], [4, 1], [5, 1]] as const) {
    it(`BRK-004 item 4: ${n} players, byes: ${third ? 'a third-place match' : 'no third-place match'}`, async () => {
      await withApp(async (ctx) => {
        await straight(ctx, n);
        await ctx.send('POST', 'd1/bracket-draw');
        const { body } = await ctx.get('d1/bracket-preview');
        expect((await ctx.send('POST', 'd1/bracket', { mode: 'byes', version: body.version })).res.status).toBe(201);
        const rows = await playoffMatches(ctx.db);
        const thirdPlace = new Set(rows.map((m) => m.loserNextMatchId).filter(Boolean));
        expect(thirdPlace.size).toBe(third);
        // Every drawn player stands in a match (a bye's player in a later round).
        const placed = new Set(rows.flatMap((m) => [m.playerAId, m.playerBId]).filter(Boolean));
        expect(placed.size).toBe(n);
      });
    });
  }
});

describe('BRK-004 items 5 and 6 (#893): manual swaps of the drawn bracket, locked while a match is started or finished', () => {
  it('BRK-004 item 5: before the confirmation the admin swaps two seed positions; the swap is audited and the preview follows', async () => {
    await withApp(async (ctx) => {
      await straight(ctx, 4);
      await ctx.send('POST', 'd1/bracket-draw');
      const before = (await ctx.get('d1/bracket-preview')).body;
      const seeds = order(before);
      const swapped = await ctx.send('POST', 'd1/bracket-swap', { seedA: 1, seedB: 4, version: before.version });
      expect(swapped.res.status).toBe(200);
      expect(swapped.body.order).toEqual([seeds[3], seeds[1], seeds[2], seeds[0]]);
      const after = (await ctx.get('d1/bracket-preview')).body;
      expect(order(after)).toEqual(swapped.body.order);
      expect(after.version).not.toBe(before.version);
      const [entry] = await audits(ctx.db, 'playoffs.bracket_swap');
      expect(entry!.before).toMatchObject({ order: seeds });
      expect(entry!.after).toMatchObject({ order: swapped.body.order, seedA: 1, seedB: 4 });
      // PLT-001: the old version is stale now.
      const stale = await ctx.send('POST', 'd1/bracket-swap', { seedA: 2, seedB: 3, version: before.version });
      expect(stale.res.status).toBe(409);
      expect(stale.body).toMatchObject({ code: 'STALE_VERSION' });
      // A position outside the order is a 400.
      const outside = await ctx.send('POST', 'd1/bracket-swap', { seedA: 1, seedB: 5, version: after.version });
      expect(outside.res.status).toBe(400);
    });
  });

  it('BRK-004 item 5: after the confirmation a swap changes the players of the created matches, a bye included, and is audited', async () => {
    await withApp(async (ctx) => {
      await straight(ctx, 3); // byes: seed 1 has a bye into the final, seeds 2 and 3 play the semi-final
      await ctx.send('POST', 'd1/bracket-draw');
      const pre = (await ctx.get('d1/bracket-preview')).body;
      const seeds = order(pre);
      await ctx.send('POST', 'd1/bracket', { mode: 'byes', version: pre.version });
      const view = (await ctx.get('d1/bracket-preview')).body;
      expect(view.straight).toEqual({ drawn: true, locked: false, confirmed: true });
      const versionBefore = new Map((await playoffMatches(ctx.db)).map((m) => [m.id, m.version]));
      expect(order(view)).toEqual(seeds);
      const swapped = await ctx.send('POST', 'd1/bracket-swap', { seedA: 1, seedB: 3, version: view.version });
      expect(swapped.res.status).toBe(200);
      const rows = await playoffMatches(ctx.db);
      const has = (id: string) => rows.find((m) => m.playerAId === id || m.playerBId === id)!;
      // Seed 3's player now has the bye (stands in the later round's slot); seed 1's player plays the first round.
      expect(has(seeds[2]!).round).toBeGreaterThan(has(seeds[0]!).round);
      expect(new Set([has(seeds[0]!).playerAId, has(seeds[0]!).playerBId])).toEqual(new Set([seeds[0], seeds[1]]));
      expect(swapped.body.matchIds).toHaveLength(2);
      for (const m of rows.filter((r) => swapped.body.matchIds.includes(r.id))) expect(m.version).toBe(versionBefore.get(m.id)! + 1);
      expect(await audits(ctx.db, 'playoffs.bracket_swap')).toHaveLength(1);
    });
  });

  it('BRK-004 item 6: once a bracket match is started a swap is refused with 409 MATCH_LOCKED and nothing changes; back to not started, it is allowed again', async () => {
    await withApp(async (ctx) => {
      await straight(ctx, 4);
      await ctx.send('POST', 'd1/bracket-draw');
      const pre = (await ctx.get('d1/bracket-preview')).body;
      await ctx.send('POST', 'd1/bracket', { mode: 'byes', version: pre.version });
      const [first] = (await playoffMatches(ctx.db)).filter((m) => m.round === 1);
      await ctx.db.update(matches).set({ status: 'in_play' }).where(eq(matches.id, first!.id));

      const view = (await ctx.get('d1/bracket-preview')).body;
      expect(view.straight.locked).toBe(true);
      const before = await playoffMatches(ctx.db);
      const refused = await ctx.send('POST', 'd1/bracket-swap', { seedA: 1, seedB: 2, version: view.version });
      expect(refused.res.status).toBe(409);
      expect(refused.body).toMatchObject({ code: 'MATCH_LOCKED' });
      expect(await playoffMatches(ctx.db)).toEqual(before);
      expect(await audits(ctx.db, 'playoffs.bracket_swap')).toHaveLength(0);

      // A finished match locks it too, however it finished.
      for (const status of ['completed', 'walkover', 'retired'] as const) {
        await ctx.db.update(matches).set({ status }).where(eq(matches.id, first!.id));
        const locked = await ctx.send('POST', 'd1/bracket-swap', { seedA: 1, seedB: 2, version: view.version });
        expect(locked.res.status).toBe(409);
        expect(locked.body).toMatchObject({ code: 'MATCH_LOCKED' });
      }

      // The lock is computed, not stored: with the match back to not started, the swap is allowed again.
      await ctx.db.update(matches).set({ status: 'scheduled' }).where(eq(matches.id, first!.id));
      const unlocked = (await ctx.get('d1/bracket-preview')).body;
      expect(unlocked.straight.locked).toBe(false);
      expect((await ctx.send('POST', 'd1/bracket-swap', { seedA: 1, seedB: 2, version: unlocked.version })).res.status).toBe(200);
    });
  });

  it('BRK-004 item 6: a swap sent while a referee is starting a match waits for it and is then refused (the table queue lock)', async () => {
    await withApp(async (ctx) => {
      await straight(ctx, 4);
      await ctx.send('POST', 'd1/bracket-draw');
      const pre = (await ctx.get('d1/bracket-preview')).body;
      await ctx.send('POST', 'd1/bracket', { mode: 'byes', version: pre.version });
      const view = (await ctx.get('d1/bracket-preview')).body;
      const [first] = (await playoffMatches(ctx.db)).filter((m) => m.round === 1);
      let swap: Promise<{ res: Response; body: { code?: string } }> | null = null;
      // As start-match.ts does: the table queue lock, then the match goes in play, in one transaction.
      await ctx.db.transaction(async (tx) => {
        await lockTableQueues(tx, 'current');
        swap = ctx.send('POST', 'd1/bracket-swap', { seedA: 1, seedB: 2, version: view.version });
        await new Promise((r) => setTimeout(r, 300));
        await tx.update(matches).set({ status: 'in_play' }).where(eq(matches.id, first!.id));
      });
      const answer = await swap!;
      expect(answer.res.status).toBe(409);
      expect(answer.body).toMatchObject({ code: 'MATCH_LOCKED' });
      expect(await audits(ctx.db, 'playoffs.bracket_swap')).toHaveLength(0);
    });
  });

  it('BRK-004 item 5: a bracket seeded from group results takes no manual change (item 2 stays retired)', async () => {
    await withApp(async (ctx) => {
      await seedBase(ctx.db, { mode: 'per_group', count: 2 });
      const p = await addPlayers(ctx.db, ['a1', 'a2', 'a3', 'b1', 'b2', 'b3']);
      await symmetricGroup(ctx.db, 'ga', [p.a1!, p.a2!, p.a3!]);
      await symmetricGroup(ctx.db, 'gb', [p.b1!, p.b2!, p.b3!]);
      const refused = await ctx.send('POST', 'd1/bracket-swap', { seedA: 1, seedB: 2, version: 'a'.repeat(32) });
      expect(refused.res.status).toBe(409);
      expect(refused.body).toMatchObject({ code: 'INVALID_STATE' });
      expect((await ctx.send('POST', 'd1/bracket-draw')).res.status).toBe(409);
      expect((await ctx.get('d1/bracket-preview')).body.straight).toBeNull();
    });
  });
});
