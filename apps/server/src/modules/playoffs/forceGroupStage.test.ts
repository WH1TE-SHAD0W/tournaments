import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { createTestDatabase } from '../../lib/test-db.js';
import { auditEntries } from '../audit/schema.js';
import { divisions } from '../divisions/schema.js';
import { matches } from '../scoring/schema.js';
import { tables } from '../tables/schema.js';
import { addGroup, addPlayers, beat, seedBase, signIn, symmetricGroup, withApp, type Ctx, type Db } from './helpers.test-util.js';

type Pending = 'scheduled' | 'called' | 'in_play';

/** An unplayed group match of division d1 (`round` orders it within the group). Returns its id. */
async function unplayed(db: Db, groupId: string, a: string, b: string, status: Pending, round = 2, tableId: string | null = null) {
  const id = randomUUID();
  await db.insert(matches).values({ id, divisionId: 'd1', groupId, round, playerAId: a, playerBId: b, status, bestOf: 3, tableId });
  return id;
}

/** One group of four: three matches played (a1 beats a2, a3, a4); the other three are left as `pending` says. */
async function groupWithGaps(ctx: Ctx, pending: Pending[] = ['scheduled', 'called', 'scheduled']) {
  await seedBase(ctx.db, { mode: 'per_group', count: 2 });
  const p = await addPlayers(ctx.db, ['a1', 'a2', 'a3', 'a4']);
  await addGroup(ctx.db, 'ga', [p.a1!, p.a2!, p.a3!, p.a4!]);
  await beat(ctx.db, 'ga', p.a1!, p.a2!);
  await beat(ctx.db, 'ga', p.a1!, p.a3!);
  await beat(ctx.db, 'ga', p.a1!, p.a4!);
  // A second, finished group: with 6 or more players in the groups the division goes on to a bracket (#1321).
  const q = await addPlayers(ctx.db, ['b1', 'b2', 'b3']);
  await symmetricGroup(ctx.db, 'gb', [q.b1!, q.b2!, q.b3!]);
  const ids = [
    await unplayed(ctx.db, 'ga', p.a2!, p.a3!, pending[0]!, 3),
    await unplayed(ctx.db, 'ga', p.a2!, p.a4!, pending[1]!, 2),
    await unplayed(ctx.db, 'ga', p.a3!, p.a4!, pending[2]!, 4),
  ];
  return { p, ids };
}

const matchRow = async (db: Db, id: string) => (await db.select().from(matches).where(eq(matches.id, id)))[0]!;
const audits = (db: Db, id: string) => db.select().from(auditEntries).where(eq(auditEntries.matchId, id));

interface Listener {
  notes: Record<string, unknown>[];
  release: () => void;
}
async function listen(db: Db, tableId: string): Promise<Listener> {
  const client: PoolClient = await db.$client.connect();
  const notes: Record<string, unknown>[] = [];
  client.on('notification', (n) => notes.push(JSON.parse(n.payload ?? '{}')));
  await client.query(`LISTEN table_${tableId}`);
  return { notes, release: () => client.release() };
}
const settle = () => new Promise((r) => setTimeout(r, 200));

describe('BRK-001 AC2: forcing completion lists the unplayed group matches', () => {
  it('BRK-001 AC2: the list has every unfinished group match with its version and players, in group then round order; finished matches are left out', async () => {
    await withApp(async (ctx) => {
      const { p, ids } = await groupWithGaps(ctx, ['scheduled', 'called', 'in_play']);
      const { res, body } = await ctx.get('d1/unplayed-matches');
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(body.divisionId).toBe('d1');
      expect(body.stage).toBe('group_stage');
      // Ordered by round within the group: round 2 (called), round 3 (scheduled), round 4 (in play).
      expect(body.matches.map((m: { id: string }) => m.id)).toEqual([ids[1], ids[0], ids[2]]);
      expect(body.matches[0]).toMatchObject({
        id: ids[1], version: 1, status: 'called', round: 2, groupId: 'ga', groupName: 'Skupina ga', tableLabel: null,
        playerA: { id: p.a2 }, playerB: { id: p.a4 }, forceable: true,
      });
      expect(typeof body.matches[0].playerA.name).toBe('string');
      // A match in play is listed (it keeps the stage open) but not forceable: its referee ends it, or the admin takes it over.
      expect(body.matches[2]).toMatchObject({ status: 'in_play', forceable: false });
    });
  });

  it('BRK-001 AC2: the list carries no age, sex, contact details or token hashes; an unknown division is a 404', async () => {
    await withApp(async (ctx) => {
      await groupWithGaps(ctx);
      const { text } = await ctx.get('d1/unplayed-matches');
      for (const secret of ['+421', 'example.test', 'test-token-not-real', '"age"', '"sex"', '"phone"', '"email"']) expect(text).not.toContain(secret);
      expect((await ctx.get('nope/unplayed-matches')).res.status).toBe(404);
    });
  });

  it('BRK-001 AC2: once the bracket is confirmed nothing is forceable any more', async () => {
    await withApp(async (ctx) => {
      const { ids } = await groupWithGaps(ctx);
      await ctx.db.update(divisions).set({ stage: 'playoffs' }).where(eq(divisions.id, 'd1'));
      const { body } = await ctx.get('d1/unplayed-matches');
      expect(body.matches.every((m: { forceable: boolean }) => !m.forceable)).toBe(true);
      const refused = await ctx.send('POST', `d1/unplayed-matches/${ids[0]}/cancel`, { version: 1 });
      expect(refused.res.status).toBe(409);
      expect(refused.body.code).toBe('INVALID_STATE');
      expect((await matchRow(ctx.db, ids[0]!)).status).toBe('scheduled');
    });
  });
});

describe('BRK-001 AC2: the admin records an unplayed match as a walkover or cancels it', () => {
  it.each(['A', 'B'] as const)('BRK-001 AC2: a walkover for side %s: the flagged result, the version raised, audited with the admin', async (winner) => {
    await withApp(async (ctx) => {
      const { p, ids } = await groupWithGaps(ctx);
      const id = ids[0]!; // a2 (A) v a3 (B), scheduled
      const { res, body } = await ctx.send('POST', `d1/unplayed-matches/${id}/walkover`, { version: 1, winner });
      expect(res.status).toBe(200);
      expect(body.walkover).toEqual({ version: 2, status: 'walkover', winner, sets: winner === 'A' ? [2, 0] : [0, 2] });
      expect(body.groupStage).toMatchObject({ complete: false, unfinishedMatches: 2, bracketOpen: false });
      const row = await matchRow(ctx.db, id);
      expect(row).toMatchObject({ status: 'walkover', version: 2, winnerId: winner === 'A' ? p.a2 : p.a3 });
      const entries = await audits(ctx.db, id);
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({ who: 'admin@example.test', what: 'match.walkover', playerId: winner === 'A' ? p.a2 : p.a3 });
      expect(entries[0]!.after).toMatchObject({ status: 'walkover', winner, version: 2 });
      // It leaves the list.
      const { body: list } = await ctx.get('d1/unplayed-matches');
      expect(list.matches.map((m: { id: string }) => m.id)).not.toContain(id);
    });
  });

  it('BRK-001 AC2: a cancellation: status cancelled, no winner, the version raised, audited as match.cancel with no names', async () => {
    await withApp(async (ctx) => {
      const { ids } = await groupWithGaps(ctx);
      const id = ids[1]!; // called
      const { res, body } = await ctx.send('POST', `d1/unplayed-matches/${id}/cancel`, { version: 1 });
      expect(res.status).toBe(200);
      expect(body.cancel).toEqual({ version: 2, status: 'cancelled' });
      expect(await matchRow(ctx.db, id)).toMatchObject({ status: 'cancelled', version: 2, winnerId: null, lockDeviceId: null });
      const entries = await audits(ctx.db, id);
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({ who: 'admin@example.test', what: 'match.cancel', playerId: null });
      expect(entries[0]!.before).toEqual({ version: 1, status: 'called' });
      expect(entries[0]!.after).toEqual({ version: 2, status: 'cancelled', tableFreed: false });
      // A cancelled match never counts in the table: a2 keeps the one loss and no win.
      const { body: q } = await ctx.get('d1/qualifiers');
      expect(JSON.stringify(q)).not.toContain(id);
    });
  });

  it('BRK-001 AC2: a cancellation on a table frees it and sends the table, match, queue and standings refreshes in the same transaction', async () => {
    await withApp(async (ctx) => {
      await seedBase(ctx.db);
      const p = await addPlayers(ctx.db, ['a1', 'a2']);
      await addGroup(ctx.db, 'ga', [p.a1!, p.a2!]);
      // A table id that is a plain identifier, so that the test can LISTEN on its channel unquoted.
      await ctx.db.insert(tables).values({ id: 't7', tournamentId: 'current', label: 'Stôl 7', status: 'in_play' });
      const id = await unplayed(ctx.db, 'ga', p.a1!, p.a2!, 'called', 1, 't7');
      const listener = await listen(ctx.db, 't7');
      try {
        expect((await ctx.send('POST', `d1/unplayed-matches/${id}/cancel`, { version: 1 })).res.status).toBe(200);
        await settle();
        // The table is freed first (its status event), then the match, queue and standings refreshes, in sequence.
        expect(listener.notes.map((n) => n.what)).toEqual(['table', 'match', 'queue', 'standings']);
        expect(listener.notes.map((n) => n.seq)).toEqual([1, 2, 3, 4]);
        expect((await ctx.db.select().from(tables).where(eq(tables.id, 't7')))[0]!.status).toBe('free');
        expect((await audits(ctx.db, id)).find((e) => e.what === 'match.cancel')!.after).toMatchObject({ status: 'cancelled', tableFreed: true });
      } finally {
        listener.release();
      }
    });
  });

  it('BRK-001 AC2: a stale version is refused with 409 STALE_VERSION and the current match; nothing is written or audited', async () => {
    await withApp(async (ctx) => {
      const { ids } = await groupWithGaps(ctx);
      for (const [action, body] of [['walkover', { version: 7, winner: 'A' }], ['cancel', { version: 7 }]] as const) {
        const { res, body: reply } = await ctx.send('POST', `d1/unplayed-matches/${ids[0]}/${action}`, body);
        expect(res.status).toBe(409);
        expect(reply.code).toBe('STALE_VERSION');
        expect(reply.match).toMatchObject({ id: ids[0], version: 1, status: 'scheduled' });
      }
      expect(await matchRow(ctx.db, ids[0]!)).toMatchObject({ status: 'scheduled', version: 1 });
      expect(await audits(ctx.db, ids[0]!)).toHaveLength(0);
    });
  });

  it('BRK-001 AC2: a match in play, a finished match, a playoff match or another division\'s match cannot be forced', async () => {
    await withApp(async (ctx) => {
      const { p, ids } = await groupWithGaps(ctx, ['scheduled', 'called', 'in_play']);
      const live = await ctx.send('POST', `d1/unplayed-matches/${ids[2]}/cancel`, { version: 1 });
      expect(live.res.status).toBe(409);
      expect(live.body.code).toBe('INVALID_STATE');
      const done = await beat(ctx.db, 'ga', p.a2!, p.a3!);
      expect((await ctx.send('POST', `d1/unplayed-matches/${done}/walkover`, { version: 1, winner: 'A' })).body.code).toBe('INVALID_STATE');
      const playoff = randomUUID();
      await ctx.db.insert(matches).values({ id: playoff, divisionId: 'd1', stage: 'playoff', round: 1, playerAId: p.a1, playerBId: p.a2, status: 'scheduled' });
      expect((await ctx.send('POST', `d1/unplayed-matches/${playoff}/cancel`, { version: 1 })).res.status).toBe(404);
      await ctx.db.insert(divisions).values({ id: 'd2', tournamentId: 'current', name: 'Ženy', stage: 'group_stage' });
      expect((await ctx.send('POST', `d2/unplayed-matches/${ids[0]}/cancel`, { version: 1 })).res.status).toBe(404);
      expect((await ctx.send('POST', `d1/unplayed-matches/${randomUUID()}/cancel`, { version: 1 })).res.status).toBe(404);
      expect(await matchRow(ctx.db, ids[0]!)).toMatchObject({ status: 'scheduled', version: 1 });
    });
  });

  it('BRK-001 AC2, PLT-001: an invalid body is a 400; a repeated request id answers the first reply and writes once', async () => {
    await withApp(async (ctx) => {
      const { ids } = await groupWithGaps(ctx);
      expect((await ctx.send('POST', `d1/unplayed-matches/${ids[0]}/walkover`, { version: 1, winner: 'C' })).res.status).toBe(400);
      expect((await ctx.send('POST', `d1/unplayed-matches/${ids[0]}/cancel`, { version: 0 })).res.status).toBe(400);
      expect((await ctx.send('POST', `d1/unplayed-matches/${ids[0]}/cancel`, { version: 1, extra: true })).res.status).toBe(400);
      const requestId = randomUUID();
      const first = await ctx.send('POST', `d1/unplayed-matches/${ids[0]}/cancel`, { version: 1 }, requestId);
      const again = await ctx.send('POST', `d1/unplayed-matches/${ids[0]}/cancel`, { version: 1 }, requestId);
      expect(first.res.status).toBe(200);
      expect(again.res.status).toBe(200);
      expect(again.body).toEqual(first.body);
      expect(await audits(ctx.db, ids[0]!)).toHaveLength(1);
    });
  });

  it('BRK-001 AC2: the list, the walkover and the cancellation answer 401 to a visitor and a referee', async () => {
    const t = await createTestDatabase();
    try {
      await seedBase(t.db);
      const p = await addPlayers(t.db, ['a1', 'a2']);
      await addGroup(t.db, 'ga', [p.a1!, p.a2!]);
      const id = await unplayed(t.db, 'ga', p.a1!, p.a2!, 'scheduled');
      const app = createApp({ db: t.db });
      const refereeCookie = await signIn(t.db, 'referee@example.test', 'organiser');
      for (const cookie of [undefined, refereeCookie]) {
        const headers = { 'Content-Type': 'application/json', 'x-request-id': randomUUID(), ...(cookie ? { Cookie: cookie } : {}) };
        expect((await app.request('/api/admin/playoffs/d1/unplayed-matches', { headers })).status).toBe(401);
        for (const [action, body] of [['walkover', { version: 1, winner: 'A' }], ['cancel', { version: 1 }]] as const) {
          const res = await app.request(`/api/admin/playoffs/d1/unplayed-matches/${id}/${action}`, { method: 'POST', headers, body: JSON.stringify(body) });
          expect(res.status).toBe(401);
        }
      }
      expect((await t.db.select().from(matches).where(and(eq(matches.id, id), eq(matches.status, 'scheduled'))))).toHaveLength(1);
    } finally {
      await t.cleanup();
    }
  });
});

describe('BRK-001 AC1: once no unplayed match is left, the forced group stage opens the bracket preview', () => {
  it('BRK-001 AC1: walkovers and cancellations close the last gaps; the preview opens and the bracket can be confirmed', async () => {
    await withApp(async (ctx) => {
      const { ids } = await groupWithGaps(ctx);
      expect((await ctx.get('d1/bracket-preview')).body.blocker).toBe('group_stage_incomplete');

      expect((await ctx.send('POST', `d1/unplayed-matches/${ids[0]}/walkover`, { version: 1, winner: 'A' })).res.status).toBe(200);
      expect((await ctx.send('POST', `d1/unplayed-matches/${ids[1]}/cancel`, { version: 1 })).res.status).toBe(200);
      expect((await ctx.get('d1/bracket-preview')).body.blocker).toBe('group_stage_incomplete');

      // a3 beats a4, so a2 (who beat a3) is second with no tie to decide.
      const last = await ctx.send('POST', `d1/unplayed-matches/${ids[2]}/walkover`, { version: 1, winner: 'A' });
      expect(last.res.status).toBe(200);
      expect(last.body.groupStage).toEqual({
        divisionId: 'd1', stage: 'group_stage', complete: true, totalMatches: 9, unfinishedMatches: 0, bracketOpen: true,
      });
      expect((await ctx.get('d1/unplayed-matches')).body.matches).toEqual([]);

      const { res, body: preview } = await ctx.get('d1/bracket-preview');
      expect(res.status).toBe(200);
      expect(preview.blocker).not.toBe('group_stage_incomplete');
      if (!preview.canConfirm) expect((await ctx.send('POST', 'd1/seed-draw')).res.status).toBe(200);
      const { body: ready } = await ctx.get('d1/bracket-preview');
      expect(ready.canConfirm).toBe(true);
      expect((await ctx.send('POST', 'd1/bracket', { mode: 'byes', version: ready.version })).res.status).toBe(201);
    });
  });
});
