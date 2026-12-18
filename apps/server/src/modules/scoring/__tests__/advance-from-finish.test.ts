import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { createApp } from '../../../app.js';
import { events, type DbTransaction } from '../../../lib/events.js';
import { addPlayers, seedBase, symmetricGroup, withApp, type Ctx, type Db } from '../../playoffs/helpers.test-util.js';
import { tables } from '../../tables/schema.js';
import { lockTableQueues } from '../../tables/service.js';
import { hashPin, updateTournamentDetails } from '../../tournament/service.js';
import { liveMatchStates } from '../live-schema.js';
import { games, matches } from '../schema.js';
import { recordWalkoverInTx, recordWithdrawalWalkovers } from '../service.js';

// #903: the scoring end paths advance the bracket themselves (BRK-005), in their own transaction, before the
// bracket refresh goes out; the live module's refresh only sends the event.

const PIN = '4321';
type Row = typeof matches.$inferSelect;

afterEach(() => {
  vi.restoreAllMocks();
});

/** Two alike groups of three, top 2 advance: a confirmed 4-player bracket (two semi-finals, the final, third place). */
async function confirmedBracket(ctx: Ctx) {
  await seedBase(ctx.db, { mode: 'per_group', count: 2 });
  const p = await addPlayers(ctx.db, ['a1', 'a2', 'a3', 'b1', 'b2', 'b3']);
  await symmetricGroup(ctx.db, 'ga', [p.a1!, p.a2!, p.a3!]);
  await symmetricGroup(ctx.db, 'gb', [p.b1!, p.b2!, p.b3!]);
  expect((await ctx.send('POST', 'd1/seed-draw')).res.status).toBe(200);
  const preview = await ctx.get('d1/bracket-preview');
  expect((await ctx.send('POST', 'd1/bracket', { mode: 'byes', version: preview.body.version })).res.status).toBe(201);
  const rows = await ctx.db.select().from(matches).where(and(eq(matches.divisionId, 'd1'), eq(matches.stage, 'playoff')));
  const semis = rows.filter((m) => m.round === 1);
  const final = rows.find((m) => m.round === 2 && rows.some((s) => s.nextMatchId === m.id))!;
  expect(semis).toHaveLength(2);
  return { semi: semis[0]!, final };
}

const row = async (db: Db | DbTransaction, id: string) => (await db.select().from(matches).where(eq(matches.id, id)))[0]!;
const slotOf = (semi: Row, next: Row) => (semi.nextMatchSlot === 'A' ? next.playerAId : next.playerBId);

/** Records the semi-final's slot in the final, read through the emitting transaction, at each bracket refresh. */
function watchBracketRefresh(semi: Row, finalId: string, opts: { fail?: boolean } = {}) {
  const seen: (string | null)[] = [];
  const emit = events.emit;
  vi.spyOn(events, 'emit').mockImplementation(async (tx, table, event) => {
    if (event.kind === 'refresh' && event.what === 'bracket') {
      seen.push(slotOf(semi, await row(tx as DbTransaction, finalId)));
      if (opts.fail) throw new Error('roll back');
    }
    return emit(tx, table, event);
  });
  return seen;
}

async function referee(db: Db) {
  await updateTournamentDetails(db, { refereePinHash: await hashPin(PIN), pinVersion: 1 }, 'admin@example.test');
  const app = createApp({ db });
  const signin = await app.request('/api/referee/signin', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: PIN }),
  });
  const cookie = signin.headers.get('set-cookie')!.split(';')[0]!;
  return (id: string, path: string, body: unknown) =>
    Promise.resolve(app.request(`/api/referee/matches/${id}/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie, 'x-request-id': randomUUID() },
      body: JSON.stringify(body),
    }));
}

/** Puts the semi-final in play alone at tbl-1 with two confirmed sets won by side A; returns its version. */
async function wonInPlay(db: Db, id: string): Promise<number> {
  for (const m of await db.select().from(matches).where(eq(matches.tableId, 'tbl-1'))) {
    if (m.id !== id && m.status !== 'completed') await db.update(matches).set({ status: 'scheduled' }).where(eq(matches.id, m.id));
  }
  const when = new Date('2026-12-29T10:00:00.000Z');
  await db.update(matches).set({
    status: 'in_play', tableId: 'tbl-1', refereeName: 'Martin Tóth', lockDeviceId: 'device-1', lockExpiry: new Date(Date.now() + 600_000),
  }).where(eq(matches.id, id));
  await db.update(tables).set({ status: 'in_play' }).where(eq(tables.id, 'tbl-1'));
  for (const [i, [a, b]] of ([[11, 7], [11, 5]] as const).entries()) {
    await db.insert(games).values({ id: randomUUID(), matchId: id, index: i + 1, pointsA: a, pointsB: b, startedAt: when, endedAt: when });
  }
  await db.insert(liveMatchStates).values({ matchId: id, currentSet: 2, pointsA: 11, pointsB: 5, firstServer: 'A', lastTapSeq: 30 });
  return (await row(db, id)).version;
}

describe('BRK-005 AC1 (#903): each scoring end path advances the bracket in its own transaction', () => {
  it('BRK-005 AC1: finishing a semi-final (closeLiveMatch) fills the final\'s slot in the finish transaction, before the bracket refresh; a rolled-back finish leaves it empty', async () => {
    await withApp(async (ctx) => {
      const { semi, final } = await confirmedBracket(ctx);
      const send = await referee(ctx.db);
      const version = await wonInPlay(ctx.db, semi.id);

      // The finish fails at its bracket refresh: the slot was already filled inside it, and the rollback empties it.
      const failed = watchBracketRefresh(semi, final.id, { fail: true });
      expect((await send(semi.id, 'finish', { version, seq: 31, deviceId: 'device-1' })).status).not.toBe(200);
      expect(failed).toEqual([semi.playerAId]);
      expect(slotOf(semi, await row(ctx.db, final.id))).toBeNull();
      expect((await row(ctx.db, semi.id)).status).toBe('in_play');
      vi.restoreAllMocks();

      const seen = watchBracketRefresh(semi, final.id);
      expect((await send(semi.id, 'finish', { version, seq: 31, deviceId: 'device-1' })).status).toBe(200);
      expect(seen).toEqual([semi.playerAId]);
      expect(slotOf(semi, await row(ctx.db, final.id))).toBe(semi.playerAId);
    });
  });

  it('BRK-005 AC1: a walkover in a semi-final (recordWalkoverInTx) fills the final\'s slot in its transaction, before the bracket refresh; a rollback leaves it empty', async () => {
    await withApp(async (ctx) => {
      const { semi, final } = await confirmedBracket(ctx);
      const seen = watchBracketRefresh(semi, final.id);
      await expect(ctx.db.transaction(async (tx) => {
        await lockTableQueues(tx, 'current');
        const current = await row(tx, semi.id);
        await recordWalkoverInTx(tx, semi.id, { version: current.version, winner: 'B', actor: 'referee: Martin Tóth (device-1)' });
        expect(slotOf(semi, await row(tx, final.id))).toBe(semi.playerBId);
        throw new Error('roll back');
      })).rejects.toThrow('roll back');
      expect(seen).toEqual([semi.playerBId]);
      expect(slotOf(semi, await row(ctx.db, final.id))).toBeNull();
      expect((await row(ctx.db, semi.id)).status).not.toBe('walkover');
    });
  });

  it('BRK-005 AC1: a withdrawal\'s bulk walkovers (recordWithdrawalWalkovers) fill the final\'s slot in the withdrawal transaction, before the bracket refresh; a rollback leaves it empty', async () => {
    await withApp(async (ctx) => {
      const { semi, final } = await confirmedBracket(ctx);
      const seen = watchBracketRefresh(semi, final.id);
      await expect(ctx.db.transaction(async (tx) => {
        await lockTableQueues(tx, 'current');
        const counts = await recordWithdrawalWalkovers(tx, semi.playerAId!, 'admin@example.test');
        expect(counts.walkovers).toBe(1);
        expect(slotOf(semi, await row(tx, final.id))).toBe(semi.playerBId);
        throw new Error('roll back');
      })).rejects.toThrow('roll back');
      expect(seen).toEqual([semi.playerBId]);
      expect(slotOf(semi, await row(ctx.db, final.id))).toBeNull();
      expect((await row(ctx.db, semi.id)).status).not.toBe('walkover');
    });
  });
});
