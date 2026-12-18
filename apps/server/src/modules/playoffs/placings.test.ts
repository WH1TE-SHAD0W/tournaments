import { randomUUID } from 'node:crypto';
import { and, eq, isNotNull } from 'drizzle-orm';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { events } from '../../lib/events.js';
import { auditEntries } from '../audit/schema.js';
import { divisions } from '../divisions/schema.js';
import { emitBracketChanged } from '../live/service.js';
import { players } from '../registration/schema.js';
import { matches, games } from '../scoring/schema.js';
import { liveMatchStates } from '../scoring/live-schema.js';
import { tables } from '../tables/schema.js';
import { hashPin, updateTournamentDetails } from '../tournament/service.js';
import { createApp } from '../../app.js';
import { advanceDecidedMatches } from './service.js';
import { addPlayers, seedBase, symmetricGroup, withApp, type Ctx, type Db } from './helpers.test-util.js';

const PIN = '4321';

afterEach(() => {
  vi.restoreAllMocks();
});

type Row = typeof matches.$inferSelect;

/** Two alike groups of three, top 2 advance: the confirmed bracket (byes, size 4) has two semi-finals, the final and T1. */
async function confirmedBracket(ctx: Ctx) {
  await seedBase(ctx.db, { mode: 'per_group', count: 2 });
  const p = await addPlayers(ctx.db, ['a1', 'a2', 'a3', 'b1', 'b2', 'b3']);
  await symmetricGroup(ctx.db, 'ga', [p.a1!, p.a2!, p.a3!]);
  await symmetricGroup(ctx.db, 'gb', [p.b1!, p.b2!, p.b3!]);
  expect((await ctx.send('POST', 'd1/seed-draw')).res.status).toBe(200);
  const preview = await ctx.get('d1/bracket-preview');
  expect((await ctx.send('POST', 'd1/bracket', { mode: 'byes', version: preview.body.version })).res.status).toBe(201);
  return bracket(ctx.db);
}

async function bracket(db: Db) {
  const rows = await db.select().from(matches).where(and(eq(matches.divisionId, 'd1'), eq(matches.stage, 'playoff')));
  const semis = rows.filter((m) => m.round === 1).sort((a, b) => (a.nextMatchSlot ?? '').localeCompare(b.nextMatchSlot ?? ''));
  const final = rows.find((m) => m.round === 2 && rows.some((s) => s.nextMatchId === m.id))!;
  const third = rows.find((m) => m.round === 2 && rows.some((s) => s.loserNextMatchId === m.id))!;
  expect(semis).toHaveLength(2);
  return { semis: semis as [Row, Row], final, third };
}

const row = async (db: Db, id: string) => (await db.select().from(matches).where(eq(matches.id, id)))[0]!;

/** Decides a bracket match for side A (or B) and runs the bracket refresh in the same transaction, as a finish does. */
async function decide(db: Db, id: string, side: 'A' | 'B', status: 'completed' | 'walkover' | 'retired' = 'completed') {
  const m = await row(db, id);
  const winner = side === 'A' ? m.playerAId : m.playerBId;
  expect(winner).not.toBeNull();
  await db.transaction(async (tx) => {
    await tx.update(matches).set({ status, winnerId: winner, tableId: null, queuePosition: null }).where(eq(matches.id, id));
    await advanceDecidedMatches(tx, 'current'); // as the finish paths do before the bracket refresh (#903)
    await emitBracketChanged(tx, { tournamentId: 'current' });
  });
  return winner!;
}

const loserOf = async (db: Db, id: string) => {
  const m = await row(db, id);
  return m.winnerId === m.playerAId ? m.playerBId! : m.playerAId!;
};

const stored = async (db: Db) =>
  Object.fromEntries(
    (await db.select({ id: players.id, place: players.finalPlacing }).from(players).where(isNotNull(players.finalPlacing)))
      .map((p) => [p.id, p.place]),
  );

const audits = (db: Db, what: string) => db.select().from(auditEntries).where(eq(auditEntries.what, what));
const stageOf = async (db: Db) => (await db.select().from(divisions).where(eq(divisions.id, 'd1')))[0]!.stage;

/** Semi-finals and the final decided (side A wins each); the third-place match is left to the test. */
async function upToThird(ctx: Ctx) {
  const b = await confirmedBracket(ctx);
  await decide(ctx.db, b.semis[0].id, 'A');
  await decide(ctx.db, b.semis[1].id, 'A');
  await decide(ctx.db, b.final.id, 'A');
  return b;
}

/** A referee session with the shared PIN (SCO-001), for the real finish route. */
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

/** Puts a match in play at tbl-1 with two sets won by side A, as the taps would leave it; returns its version. */
async function wonInPlay(db: Db, id: string): Promise<number> {
  const when = new Date('2026-12-29T10:00:00.000Z');
  const at = await db.select().from(matches).where(eq(matches.tableId, 'tbl-1'));
  for (const m of at) if (m.id !== id && m.status !== 'completed') await db.update(matches).set({ status: 'scheduled', tableId: null }).where(eq(matches.id, m.id));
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

describe('BRK-006 AC1: the final placings are fixed when the final and the third-place match are complete', () => {
  it('BRK-006 AC1: finishing the third-place match through the referee route stores places 1 to 4 in the same request, audited with ids only', async () => {
    await withApp(async (ctx) => {
      const { final, third } = await upToThird(ctx);
      expect(await stored(ctx.db)).toEqual({});
      const send = await referee(ctx.db);
      const version = await wonInPlay(ctx.db, third.id);
      expect((await send(third.id, 'finish', { version, seq: 31, deviceId: 'device-1' })).status).toBe(200);

      const t = await row(ctx.db, third.id);
      const f = await row(ctx.db, final.id);
      expect(await stored(ctx.db)).toEqual({
        [f.winnerId!]: 1, [await loserOf(ctx.db, final.id)]: 2, [t.winnerId!]: 3, [await loserOf(ctx.db, third.id)]: 4,
      });
      const entries = await audits(ctx.db, 'playoffs.final_placings');
      expect(entries).toHaveLength(1);
      expect(entries[0]!.after).toMatchObject({ divisionId: 'd1' });
      expect(JSON.stringify(entries)).not.toMatch(/Horváth|Kováčová|Novák|example\.test|\+421/);
    });
  });

  it('BRK-006 AC1: a walkover in the final counts like a finish; nothing is stored while the third-place match is open, and a repeat refresh writes nothing', async () => {
    await withApp(async (ctx) => {
      const { semis, final, third } = await confirmedBracket(ctx);
      await decide(ctx.db, semis[0].id, 'A');
      await decide(ctx.db, semis[1].id, 'B');
      await decide(ctx.db, final.id, 'B', 'walkover');
      expect(await stored(ctx.db)).toEqual({});
      const view = await ctx.get('d1/placings');
      expect(view.body).toMatchObject({ status: 'waiting', reason: 'third_place_not_decided', canComplete: false, version: null, placings: [] });

      await decide(ctx.db, third.id, 'A', 'retired');
      expect(Object.values(await stored(ctx.db)).sort()).toEqual([1, 2, 3, 4]);
      await ctx.db.transaction(async (tx) => {
        await advanceDecidedMatches(tx, 'current');
        await emitBracketChanged(tx, { tournamentId: 'current' });
      });
      expect(await audits(ctx.db, 'playoffs.final_placings')).toHaveLength(1);
    });
  });

  it('BRK-006 AC1: a corrected final (SCO-012) before completion swaps places 1 and 2 on the next bracket refresh', async () => {
    await withApp(async (ctx) => {
      const { final, third } = await upToThird(ctx);
      await decide(ctx.db, third.id, 'A');
      const f = await row(ctx.db, final.id);
      expect((await stored(ctx.db))[f.playerAId!]).toBe(1);
      await decide(ctx.db, final.id, 'B');
      const after = await stored(ctx.db);
      expect(after[f.playerBId!]).toBe(1);
      expect(after[f.playerAId!]).toBe(2);
      expect(Object.values(after).sort()).toEqual([1, 2, 3, 4]);
    });
  });

  it('BRK-006 Default: without a third-place match (3 qualifiers) the loser of the match before the final is 3rd and nobody is 4th', async () => {
    await withApp(async (ctx) => {
      await seedBase(ctx.db, { stage: 'playoffs' });
      const p = await addPlayers(ctx.db, ['s1', 's2', 's3']);
      const finalId = randomUUID();
      const firstId = randomUUID();
      await ctx.db.insert(matches).values([
        { id: finalId, divisionId: 'd1', stage: 'playoff', round: 2, playerAId: p.s1!, playerBId: null, status: 'scheduled', bestOf: 3 },
        { id: firstId, divisionId: 'd1', stage: 'playoff', round: 1, playerAId: p.s2!, playerBId: p.s3!, status: 'scheduled', bestOf: 3, nextMatchId: finalId, nextMatchSlot: 'B' },
      ]);
      await decide(ctx.db, firstId, 'A');
      expect(await stored(ctx.db)).toEqual({});
      await decide(ctx.db, finalId, 'B');
      expect(await stored(ctx.db)).toEqual({ [p.s2!]: 1, [p.s1!]: 2, [p.s3!]: 3 });
      const view = await ctx.get('d1/placings');
      expect(view.body.status).toBe('fixed');
      expect(view.body.placings.map((x: { place: number }) => x.place)).toEqual([1, 2, 3]);
    });
  });
});

describe('BRK-006 AC1: the admin moves the division to completed', () => {
  it('BRK-006 AC1, DIV-004, PLT-001: with the placings fixed the admin completes the division through the divisions service, audited, with a stage refresh in the same transaction; a repeated request id returns the first result', async () => {
    await withApp(async (ctx) => {
      const { third } = await upToThird(ctx);
      await decide(ctx.db, third.id, 'B');
      const view = await ctx.get('d1/placings');
      expect(view.res.status).toBe(200);
      expect(view.body).toMatchObject({ status: 'fixed', canComplete: true, stage: 'playoffs' });
      expect(view.body.version).toMatch(/^[0-9a-f]{32}$/);
      expect(view.body.placings.map((x: { place: number }) => x.place)).toEqual([1, 2, 3, 4]);
      expect(view.text).not.toMatch(/"age"|"sex"|"phone"|"email"|Hash/);

      const kinds: string[] = [];
      const emit = events.emit;
      vi.spyOn(events, 'emit').mockImplementation(async (tx, table, event) => {
        if (event.kind === 'refresh') kinds.push(event.what);
        return emit(tx, table, event);
      });
      const requestId = randomUUID();
      const done = await ctx.send('POST', 'd1/complete', { version: view.body.version }, requestId);
      expect(done.res.status).toBe(200);
      expect(done.body).toMatchObject({ status: 'completed', stage: 'completed', canComplete: false });
      expect(await stageOf(ctx.db)).toBe('completed');
      expect(kinds).toContain('stage');
      expect(await audits(ctx.db, 'division.update_stage')).not.toHaveLength(0);
      const complete = await audits(ctx.db, 'playoffs.complete');
      expect(complete).toHaveLength(1);
      expect(JSON.stringify(complete.map((a) => [a.before, a.after]))).not.toMatch(/Horváth|Kováčová|Novák|example\.test|\+421/);

      const again = await ctx.send('POST', 'd1/complete', { version: view.body.version }, requestId);
      expect(again.res.status).toBe(200);
      expect(again.body).toEqual(done.body);
      expect(await audits(ctx.db, 'playoffs.complete')).toHaveLength(1);

      const fresh = await ctx.send('POST', 'd1/complete', { version: view.body.version });
      expect(fresh.res.status).toBe(409);
      expect(fresh.body).toMatchObject({ field: 'stage' });
    });
  });

  it('BRK-006 AC1: completing is refused while the final or the third-place match is undecided, with a stale version, and with an invalid body', async () => {
    await withApp(async (ctx) => {
      const { final, third } = await upToThird(ctx);
      const version = 'a'.repeat(32);
      const early = await ctx.send('POST', 'd1/complete', { version });
      expect(early.res.status).toBe(409);
      expect(early.body).toMatchObject({ field: 'third_place_not_decided' });

      await decide(ctx.db, third.id, 'A');
      const view = await ctx.get('d1/placings');
      // The final is corrected after the admin looked: the version no longer matches.
      await decide(ctx.db, final.id, 'B');
      const stale = await ctx.send('POST', 'd1/complete', { version: view.body.version });
      expect(stale.res.status).toBe(409);
      expect(stale.body).toMatchObject({ field: 'version' });
      expect(await stageOf(ctx.db)).toBe('playoffs');

      expect((await ctx.send('POST', 'd1/complete', { version: 'nope' })).res.status).toBe(400);
      expect((await ctx.send('POST', 'd1/complete', { version, extra: 1 })).res.status).toBe(400);
      expect((await ctx.send('POST', 'unknown/complete', { version })).res.status).toBe(404);
    });
  });

  it('BRK-006 AC1: a division still in its group stage has no placings and cannot be completed', async () => {
    await withApp(async (ctx) => {
      await seedBase(ctx.db);
      const view = await ctx.get('d1/placings');
      expect(view.body).toMatchObject({ status: 'no_bracket', canComplete: false, placings: [] });
      const res = await ctx.send('POST', 'd1/complete', { version: 'a'.repeat(32) });
      expect(res.res.status).toBe(409);
      expect(res.body).toMatchObject({ field: 'stage' });
    });
  });
});

describe('BRK-006 AC2: the placings are stored for the export and the diplomas', () => {
  it('BRK-006 AC2: once complete the places stay in players.final_placing (the column the export and diplomas read), a later refresh does not change them, and the admin read returns them', async () => {
    await withApp(async (ctx) => {
      const { final, third } = await upToThird(ctx);
      await decide(ctx.db, third.id, 'A');
      const view = await ctx.get('d1/placings');
      expect((await ctx.send('POST', 'd1/complete', { version: view.body.version })).res.status).toBe(200);
      const before = await stored(ctx.db);
      expect(Object.values(before).sort()).toEqual([1, 2, 3, 4]);

      // A late change to the final after completion: the bracket refresh no longer touches a completed division.
      await decide(ctx.db, final.id, 'B');
      expect(await stored(ctx.db)).toEqual(before);

      const read = await ctx.get('d1/placings');
      expect(read.body.status).toBe('completed');
      expect(read.body.placings.map((x: { place: number; playerId: string }) => [x.place, x.playerId]))
        .toEqual(Object.entries(before).map(([id, place]) => [place, id]).sort((a, b) => (a[0] as number) - (b[0] as number)));
    });
  });
});
