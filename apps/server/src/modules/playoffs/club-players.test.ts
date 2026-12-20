import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { describe, it, expect } from 'vitest';
import { createApp } from '../../app.js';
import { auditEntries } from '../audit/schema.js';
import { divisions } from '../divisions/schema.js';
import { players } from '../registration/schema.js';
import { matches } from '../scoring/schema.js';
import { addPlayers, seedBase, signIn, symmetricGroup, withApp, type Ctx, type Db } from './helpers.test-util.js';

/** Club players (ADM-018, #1323): the admin flag, qualification, the bracket, public standings. */

const markClub = (db: Db, id: string) => db.update(players).set({ clubPlayer: true }).where(eq(players.id, id));
const ids = (qs: Array<{ playerId: string }>) => qs.map((q) => q.playerId);

/** Calls an admin players route with the same session the playoffs helper signs in. */
async function playersCall(ctx: Ctx, method: string, path: string, body?: unknown) {
  const app = createApp({ db: ctx.db });
  const cookie = await signIn(ctx.db, `admin-${randomUUID()}@example.test`, 'platform_admin');
  const res = await app.request(path ? `/api/admin/players/${path}` : "/api/admin/players", {
    method,
    headers: { 'Content-Type': 'application/json', Cookie: cookie, 'x-request-id': randomUUID() },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { res, body: text ? JSON.parse(text) : null };
}

async function twoGroups(ctx: Ctx, count = 1) {
  await seedBase(ctx.db, { mode: 'per_group', count });
  const p = await addPlayers(ctx.db, ['a1', 'a2', 'a3', 'b1', 'b2', 'b3']);
  await symmetricGroup(ctx.db, 'ga', [p.a1!, p.a2!, p.a3!]);
  await symmetricGroup(ctx.db, 'gb', [p.b1!, p.b2!, p.b3!]);
  return p;
}

describe('ADM-018 item 1: the admin marks or unmarks a club player, audited without the name', () => {
  it('ADM-018 AC1 / ADM-018 Default: PUT club-player sets and clears the flag; each change is one audit entry with the flag only', async () => {
    await withApp(async (ctx) => {
      const p = await twoGroups(ctx);
      const on = await playersCall(ctx, 'PUT', `${p.a1}/club-player`, { clubPlayer: true });
      expect(on.res.status).toBe(200);
      expect(on.body.player.clubPlayer).toBe(true);
      const list = await playersCall(ctx, 'GET', '');
      expect(list.body.players.find((x: { id: string }) => x.id === p.a1).clubPlayer).toBe(true);
      const off = await playersCall(ctx, 'PUT', `${p.a1}/club-player`, { clubPlayer: false });
      expect(off.body.player.clubPlayer).toBe(false);
      const rows = await ctx.db.select().from(auditEntries).where(eq(auditEntries.what, 'player.club_player'));
      expect(rows).toHaveLength(2);
      const [name] = (await ctx.db.select({ name: players.name }).from(players).where(eq(players.id, p.a1!))).map((r) => r.name);
      for (const r of rows) {
        expect(r.playerId).toBe(p.a1);
        expect(JSON.stringify([r.before, r.after])).not.toContain(name!);
      }
      expect(rows.map((r) => r.after)).toEqual(expect.arrayContaining([{ clubPlayer: true }, { clubPlayer: false }]));
    });
  });

  it('ADM-018 AC1: invalid input is 400 and an unknown player 404; setting the same value writes no audit entry', async () => {
    await withApp(async (ctx) => {
      const p = await twoGroups(ctx);
      expect((await playersCall(ctx, 'PUT', `${p.a1}/club-player`, { clubPlayer: 'yes' })).res.status).toBe(400);
      expect((await playersCall(ctx, 'PUT', `${p.a1}/club-player`, { clubPlayer: true, name: 'x' })).res.status).toBe(400);
      expect((await playersCall(ctx, 'PUT', `${randomUUID()}/club-player`, { clubPlayer: true })).res.status).toBe(404);
      expect((await playersCall(ctx, 'PUT', `${p.a1}/club-player`, { clubPlayer: false })).res.status).toBe(200);
      expect(await ctx.db.select().from(auditEntries).where(eq(auditEntries.what, 'player.club_player'))).toHaveLength(0);
    });
  });

  it('ADM-018 Default: once the bracket is confirmed (stage playoffs or completed) the change is refused with 409 INVALID_STATE', async () => {
    await withApp(async (ctx) => {
      const p = await twoGroups(ctx);
      await ctx.db.update(divisions).set({ stage: 'playoffs' }).where(eq(divisions.id, 'd1'));
      const r = await playersCall(ctx, 'PUT', `${p.a1}/club-player`, { clubPlayer: true });
      expect(r.res.status).toBe(409);
      expect(r.body).toMatchObject({ code: 'INVALID_STATE', field: 'clubPlayer' });
      await ctx.db.update(divisions).set({ stage: 'completed' }).where(eq(divisions.id, 'd1'));
      expect((await playersCall(ctx, 'PUT', `${p.a1}/club-player`, { clubPlayer: true })).res.status).toBe(409);
    });
  });
});

describe('ADM-018 items 4 and 5: ranked in the group, skipped at qualification', () => {
  it('RUL-009 AC4 / BRK-002 AC3: a club player who wins the group keeps first place; the next eligible player takes the spot', async () => {
    await withApp(async (ctx) => {
      const p = await twoGroups(ctx, 1);
      await markClub(ctx.db, p.a1!);
      const { body } = await ctx.get('d1/qualifiers');
      expect(ids(body.qualifiers)).not.toContain(p.a1);
      expect(new Set(ids(body.qualifiers))).toEqual(new Set([p.a2, p.b1]));
      expect(body.qualifiers.find((q: { playerId: string }) => q.playerId === p.a2).position).toBe(1);
    });
  });

  it('RUL-009 AC4 / BRK-002 AC3: a group with fewer eligible players than spots leaves them empty, not filled from another group', async () => {
    await withApp(async (ctx) => {
      const p = await twoGroups(ctx, 2);
      await markClub(ctx.db, p.a1!);
      await markClub(ctx.db, p.a2!);
      const { body } = await ctx.get('d1/qualifiers');
      expect(new Set(ids(body.qualifiers))).toEqual(new Set([p.a3, p.b1, p.b2]));
    });
  });

  it('BRK-003 AC4: a last-spot tie between groups is among eligible players only', async () => {
    await withApp(async (ctx) => {
      await seedBase(ctx.db, { mode: 'total', count: 1 });
      const p = await addPlayers(ctx.db, ['a1', 'a2', 'a3', 'b1', 'b2', 'b3']);
      await symmetricGroup(ctx.db, 'ga', [p.a1!, p.a2!, p.a3!]);
      await symmetricGroup(ctx.db, 'gb', [p.b1!, p.b2!, p.b3!]);
      await markClub(ctx.db, p.a1!);
      await markClub(ctx.db, p.b1!);
      const { body } = await ctx.get('d1/qualifiers');
      const named = [...ids(body.qualifiers), ...((body.lastSpotTie?.players ?? []) as Array<{ playerId: string }>).map((x) => x.playerId)];
      expect(named).not.toContain(p.a1);
      expect(named).not.toContain(p.b1);
      expect(new Set(named)).toEqual(new Set([p.a2, p.b2]));
    });
  });

  it('BRK-006 AC3 / ADM-008 AC3: a club player never enters the bracket, so gets no final placing or diploma', async () => {
    await withApp(async (ctx) => {
      const p = await twoGroups(ctx, 1);
      await markClub(ctx.db, p.a1!);
      const preview = await ctx.get('d1/bracket-preview');
      const confirmed = await ctx.send('POST', 'd1/bracket', { mode: 'byes', version: preview.body.version });
      expect(confirmed.res.status).toBe(201);
      const bracket = await ctx.db.select().from(matches).where(and(eq(matches.divisionId, 'd1'), eq(matches.stage, 'playoff')));
      expect(bracket.length).toBeGreaterThan(0);
      const inBracket = new Set(bracket.flatMap((m) => [m.playerAId, m.playerBId]));
      expect(inBracket.has(p.a1!)).toBe(false);
      expect(inBracket.has(p.a2!)).toBe(true);
    });
  });

  it('BRK-004 AC1 / AC3: a spot left empty by club players is built as a missing qualifier: byes, with only eligible players in the bracket', async () => {
    await withApp(async (ctx) => {
      const p = await twoGroups(ctx, 2);
      await markClub(ctx.db, p.a1!);
      await markClub(ctx.db, p.a2!);
      const preview = await ctx.get('d1/bracket-preview');
      expect(preview.res.status).toBe(200);
      const confirmed = await ctx.send('POST', 'd1/bracket', { mode: 'byes', version: preview.body.version });
      expect(confirmed.res.status).toBe(201);
      const bracket = await ctx.db.select().from(matches).where(and(eq(matches.divisionId, 'd1'), eq(matches.stage, 'playoff')));
      const inBracket = new Set(bracket.flatMap((m) => [m.playerAId, m.playerBId]).filter(Boolean));
      expect(inBracket).toEqual(new Set([p.a3, p.b1, p.b2]));
    });
  });
});
