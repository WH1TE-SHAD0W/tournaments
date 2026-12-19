import { theTournamentId } from '../../../lib/test-tournament.js';
import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { eq } from 'drizzle-orm';
import { createMatchScoreState, undo } from '@tournaments/rules';
import { createTestDatabase } from '../../../lib/test-db.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import { createRefereeAuthRoutes } from '../auth.js';
import { updateTournamentDetails, hashPin } from '../../tournament/service.js';
import { divisions } from '../../divisions/schema.js';
import { players } from '../../registration/schema.js';
import { tables } from '../../tables/schema.js';
import { tournaments } from '../../tournament/schema.js';
import { auditEntries } from '../../audit/schema.js';
import { games, matches } from '../schema.js';
import { liveMatchStates } from '../live-schema.js';

type TestDb = Awaited<ReturnType<typeof createTestDatabase>>['db'];

interface Fx {
  app: Hono;
  cookie: string;
  id: string;
  db: TestDb;
}

async function setup(db: TestDb, over: Partial<typeof matches.$inferInsert> = {}, liveOver: Partial<typeof liveMatchStates.$inferInsert> = {}): Promise<Fx> {
  await updateTournamentDetails(db, { refereePinHash: await hashPin('1234'), pinVersion: 1 }, 'admin@tournaments.sk');
  const app = new Hono().route('/api/referee', createRefereeAuthRoutes(db));
  registerErrorHandlers(app);
  const signin = await app.request('/api/referee/signin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: '1234' }),
  });
  const cookie = signin.headers.get('set-cookie')!.split(';')[0];
  const [t] = await db.select().from(tournaments).limit(1);
  await db.insert(divisions).values({ id: 'div-a', tournamentId: t.id, name: 'Muži', stage: 'group_stage' });
  await db.insert(tables).values({ id: 't1', tournamentId: t.id, label: '1', status: 'in_play' });
  const ps = await db.insert(players).values(
    ['Jozef Horváth', 'Mária Kováčová'].map((name, i) => ({ tournamentId: theTournamentId, name, age: 20, sex: 'M', email: `p${i}@example.test`, personalTokenHash: `test-hash-not-real-${i}` })),
  ).returning();
  const id = randomUUID();
  await db.insert(matches).values({
    id, divisionId: 'div-a', round: 1, playerAId: ps[0].id, playerBId: ps[1].id, tableId: 't1', status: 'in_play',
    bestOf: 3, refereeName: 'Dušan', lockDeviceId: 'device-1', lockExpiry: new Date(Date.now() + 60_000), ...over,
  });
  await db.insert(liveMatchStates).values({ matchId: id, currentSet: 1, firstServer: 'A', ...liveOver });
  await db.insert(games).values({ id: randomUUID(), matchId: id, index: 1, startedAt: new Date() });
  return { app, cookie, id, db };
}

const body = (over: Record<string, unknown> = {}) => ({ version: 1, seq: 1, deviceId: 'device-1', ...over });
const tapBody = (over: Record<string, unknown> = {}) => ({ ...body(), player: 'A', ...over });

function post(f: Fx, path: string, payload: unknown, requestId: string = randomUUID()): Promise<Response> {
  return Promise.resolve(
    f.app.request(`/api/referee/matches/${f.id}/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie: f.cookie, 'x-request-id': requestId },
      body: JSON.stringify(payload),
    }),
  );
}

async function live(f: Fx) {
  return (await f.db.select().from(liveMatchStates).where(eq(liveMatchStates.matchId, f.id)))[0];
}

const tap = (f: Fx, payload: unknown, requestId?: string) => post(f, 'tap', payload, requestId);
const confirm = (f: Fx, payload: unknown, requestId?: string) => post(f, 'confirm-set', payload, requestId);
const finishedSet = { pointsA: 11, pointsB: 7, lastTapSeq: 18 };
const startedAt = new Date('2026-12-29T10:00:00.000Z');


describe('SCO-006 AC2 / LIV-007 AC1 / SCO-014 AC1: confirming a finished set', () => {
  it('SCO-006 AC2: only a finished score can be confirmed; otherwise 409 INVALID_STATE and nothing is written', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db, {}, { pointsA: 10, pointsB: 9, lastTapSeq: 19 });
      const res = await confirm(f, body({ seq: 20 }));
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: 'INVALID_STATE', match: { id: f.id } });
      expect(await db.select().from(games).where(eq(games.matchId, f.id))).toHaveLength(1);
      expect((await db.select().from(matches).where(eq(matches.id, f.id)))[0].version).toBe(1);
      expect(await live(f)).toMatchObject({ currentSet: 1, pointsA: 10, lastTapSeq: 19 });
    } finally {
      await cleanup();
    }
  });

  it('SCO-006 AC2 & SCO-014 AC1 & LIV-007 AC1: the set is stored with points and server-clock times, the next set opens, the version rises by one; SCO-009 item 8 & LIV-001 item 1: a running timeout and its player are cleared', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db, {}, finishedSet);
      await db.update(games).set({ startedAt }).where(eq(games.matchId, f.id));
      // SCO-009 item 8, LIV-001 item 1 (#1086): a timeout left running at the set's end goes with it, player included.
      await db.update(liveMatchStates).set({ timeoutEnd: new Date(Date.now() + 30_000), timeoutPlayer: 'B' }).where(eq(liveMatchStates.matchId, f.id));
      const t0 = Date.now();
      const res = await confirm(f, body({ seq: 19 }));
      const t1 = Date.now();
      expect(res.status).toBe(200);
      const { confirm: r } = (await res.json()) as { confirm: { version: number; sets: number[]; matchWon: boolean; next: unknown; set: { startedAt: string; endedAt: string } } };
      expect(r).toMatchObject({ version: 2, sets: [1, 0], matchWon: false, next: { currentSet: 2, points: [0, 0], server: 'B' } });
      const gs = (await db.select().from(games).where(eq(games.matchId, f.id))).sort((a, b) => a.index - b.index);
      expect(gs).toHaveLength(2);
      expect(gs[0]).toMatchObject({ index: 1, pointsA: 11, pointsB: 7 });
      expect(gs[0].startedAt!.toISOString()).toBe(startedAt.toISOString());
      expect(gs[0].endedAt!.getTime()).toBeGreaterThanOrEqual(t0 - 1000);
      expect(gs[0].endedAt!.getTime()).toBeLessThanOrEqual(t1 + 1000);
      expect(r.set.endedAt).toBe(gs[0].endedAt!.toISOString());
      expect(gs[1]).toMatchObject({ index: 2, pointsA: 0, pointsB: 0, endedAt: null });
      expect(gs[1].startedAt!.getTime()).toBeGreaterThanOrEqual(t0 - 1000);
      expect(await live(f)).toMatchObject({ currentSet: 2, pointsA: 0, pointsB: 0, lastTapSeq: 19, undoHistory: { pointHistory: [], setPointHistory: [[]] }, timeoutEnd: null, timeoutPlayer: null });
      expect((await db.select().from(matches).where(eq(matches.id, f.id)))[0]).toMatchObject({ version: 2, status: 'in_play' });
    } finally {
      await cleanup();
    }
  });

  it('LIV-007 AC1: the score event, the audit entry (with the match id) and the rows are one transaction; the reply holds no referee name', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db, {}, finishedSet);
      const listener = await db.$client.connect();
      await listener.query('LISTEN table_t1');
      const notes: Record<string, unknown>[] = [];
      listener.on('notification', (n) => notes.push(JSON.parse(n.payload ?? '{}')));
      const res = await confirm(f, body({ seq: 19 }));
      const text = await res.text();
      expect(text).not.toContain('Dušan');
      expect(text).not.toContain('device-1');
      await new Promise((r) => setTimeout(r, 150));
      expect(notes).toEqual([{ kind: 'score', tournament: expect.any(String), table: 't1', seq: 1, match: f.id, sets: [1, 0], points: [0, 0], server: 'B', setIndex: 1, timeoutEndsAt: null }]);
      const entries = await db.select().from(auditEntries).where(eq(auditEntries.matchId, f.id));
      expect(entries.map((e) => e.what)).toEqual(['set.finish']);
      expect(entries[0].after).toMatchObject({ setStored: 1, sets: [1, 0], matchWon: false, version: 2 });
      listener.release();
    } finally {
      await cleanup();
    }
  });

  it('LIV-007 AC1: when any write fails, nothing is stored and no event or sequence moves', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db, {}, finishedSet);
      // The LAST write of the confirm is the audit entry: make it fail, so every earlier write must roll back.
      await db.execute(`ALTER TABLE audit_entries ADD CONSTRAINT no_set_finish CHECK (what <> 'set.finish')` as never);
      const listener = await db.$client.connect();
      await listener.query('LISTEN table_t1');
      const notes: string[] = [];
      listener.on('notification', (n) => notes.push(n.payload ?? ''));
      const res = await confirm(f, body({ seq: 19 }));
      expect(res.status).toBe(500);
      await new Promise((r) => setTimeout(r, 150));
      expect(notes).toEqual([]);
      expect((await db.select().from(tables).where(eq(tables.id, 't1')))[0].eventSeq).toBe(0);
      const gs = await db.select().from(games).where(eq(games.matchId, f.id));
      expect(gs).toHaveLength(1);
      expect(gs[0].endedAt).toBeNull();
      expect(await live(f)).toMatchObject({ currentSet: 1, pointsA: 11, pointsB: 7, lastTapSeq: 18 });
      expect((await db.select().from(matches).where(eq(matches.id, f.id)))[0].version).toBe(1);
      expect(await db.select().from(auditEntries).where(eq(auditEntries.what, 'set.finish'))).toHaveLength(0);
      listener.release();
    } finally {
      await cleanup();
    }
  });

  it('SCO-006 AC2: a set that wins the match is stored but no next set opens; the reply says matchWon and a further tap is refused', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db, {}, { currentSet: 2, pointsA: 11, pointsB: 9, lastTapSeq: 30, timeoutEnd: new Date(Date.now() + 30_000) });
      const listener = await db.$client.connect();
      await listener.query('LISTEN table_t1');
      const notes: Record<string, unknown>[] = [];
      listener.on('notification', (n) => notes.push(JSON.parse(n.payload ?? '{}')));
      await db.update(games).set({ pointsA: 11, pointsB: 4, endedAt: new Date() }).where(eq(games.matchId, f.id));
      await db.insert(games).values({ id: randomUUID(), matchId: f.id, index: 2, startedAt: new Date() });
      const res = await confirm(f, body({ seq: 31 }));
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ confirm: { matchWon: true, next: null, sets: [2, 0], version: 2 } });
      const gs = await db.select().from(games).where(eq(games.matchId, f.id));
      expect(gs).toHaveLength(2);
      expect(gs.every((g) => g.endedAt !== null)).toBe(true);
      expect(await live(f)).toMatchObject({ currentSet: 2, pointsA: 11, pointsB: 9, lastTapSeq: 31, timeoutEnd: null });
      await new Promise((r) => setTimeout(r, 150));
      // Set 2 was served first by B (the first server alternates); the match-winning event keeps that set's server.
      expect(notes).toEqual([{ kind: 'score', tournament: expect.any(String), table: 't1', seq: 1, match: f.id, sets: [2, 0], points: [11, 9], server: 'B', setIndex: 1, timeoutEndsAt: null }]);
      listener.release();
      expect((await db.select().from(matches).where(eq(matches.id, f.id)))[0].status).toBe('in_play');
      const tapAfter = await tap(f, tapBody({ version: 2, seq: 32 }));
      expect(tapAfter.status).toBe(409);
      expect(await tapAfter.json()).toMatchObject({ code: 'INVALID_STATE' });
    } finally {
      await cleanup();
    }
  });

  it('LIV-003 AC4 & PLT-001 AC3: another device, a stale version and a wrong sequence number are refused with the state; invalid input is 400; no session is 401', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db, {}, finishedSet);
      const other = await confirm(f, body({ seq: 19, deviceId: 'device-2' }));
      expect(other.status).toBe(409);
      expect(await other.json()).toMatchObject({ code: 'MATCH_LOCKED' });
      expect(await (await confirm(f, body({ seq: 19, version: 5 }))).json()).toMatchObject({ code: 'STALE_VERSION' });
      expect(await (await confirm(f, body({ seq: 3 }))).json()).toMatchObject({ code: 'CONFLICT' });
      for (const [field, over] of [['seq', { seq: 0 }], ['version', { version: undefined }], ['deviceId', { deviceId: '' }]] as const) {
        const res = await confirm(f, body(over));
        expect(res.status).toBe(400);
        expect(await res.json()).toEqual({ code: 'VALIDATION_ERROR', field });
      }
      const anon = await f.app.request(`/api/referee/matches/${f.id}/confirm-set`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-request-id': 'x' }, body: JSON.stringify(body()) });
      expect(anon.status).toBe(401);
      expect(await db.select().from(games).where(eq(games.matchId, f.id))).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC2 & LIV-003 AC3: a repeated request id returns the first result; two confirms at once, same or different request ids, store one set', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db, {}, finishedSet);
      const first = await confirm(f, body({ seq: 19 }), 'confirm-1');
      const text = await first.text();
      const replay = await confirm(f, body({ seq: 19 }), 'confirm-1');
      expect(replay.headers.get('X-Idempotent-Replay')).toBe('true');
      expect(await replay.text()).toBe(text);

      const g = await setup2(db);
      const results = await Promise.all([
        ...Array.from({ length: 3 }, () => confirm(g, body({ seq: 19 }), 'same')),
        ...Array.from({ length: 3 }, () => confirm(g, body({ seq: 19 }))),
      ]);
      expect(results.every((r) => r.status === 200 || r.status === 409)).toBe(true);
      const gs = await db.select().from(games).where(eq(games.matchId, g.id));
      expect(gs.filter((x) => x.endedAt !== null)).toHaveLength(1);
      expect(gs).toHaveLength(2);
      expect((await db.select().from(matches).where(eq(matches.id, g.id)))[0].version).toBe(2);
      expect(await db.select().from(auditEntries).where(eq(auditEntries.what, 'set.finish'))).toHaveLength(2);
    } finally {
      await cleanup();
    }
  });

  it('SCO-006 AC2: after a confirm the next tap must carry the new version and the next sequence number', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db, {}, finishedSet);
      await confirm(f, body({ seq: 19 }));
      expect(await (await tap(f, tapBody({ version: 1, seq: 20 }))).json()).toMatchObject({ code: 'STALE_VERSION' });
      const ok = await tap(f, tapBody({ version: 2, seq: 20, player: 'B' }));
      expect(ok.status).toBe(200);
      expect(await ok.json()).toMatchObject({ tap: { currentSet: 2, points: [0, 1], sets: [1, 0], server: 'B' } });
    } finally {
      await cleanup();
    }
  });

  it('SCO-006 AC3 & RUL-003 AC2: the stored rows let the rules reopen the confirmed set with its exact point order (undo builds on it); before the confirm, undo of the last point still works', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const order: (1 | 2)[] = [1, 1, 2, 1, 1, 2, 1, 2, 1, 1, 2, 1, 2, 1, 2, 1, 2, 1]; // 11 for A, 7 for B
      const f = await setup(db, {}, { pointsA: 11, pointsB: 7, lastTapSeq: 18, undoHistory: { pointHistory: order, setPointHistory: [] } });
      const l0 = await live(f);
      const raw0 = l0.undoHistory as { pointHistory: (1 | 2)[] };
      const state0 = { ...createMatchScoreState(3, 1), player1CurrentPoints: l0.pointsA, player2CurrentPoints: l0.pointsB, pointHistory: raw0.pointHistory, lastScorer: 1 as const };
      expect(undo(state0)).toMatchObject({ player1CurrentPoints: 10, player2CurrentPoints: 7 });

      await confirm(f, body({ seq: 19 }));
      const l1 = await live(f);
      const stored = l1.undoHistory as { pointHistory: (1 | 2)[]; setPointHistory: (1 | 2)[][] };
      expect(stored).toEqual({ pointHistory: [], setPointHistory: [order] });
      const done = (await db.select().from(games).where(eq(games.matchId, f.id))).find((g) => g.endedAt !== null)!;
      const state1 = {
        ...createMatchScoreState(3, 1),
        sets: [{ player1Points: done.pointsA, player2Points: done.pointsB }],
        player1CurrentPoints: l1.pointsA,
        player2CurrentPoints: l1.pointsB,
        setIndex: l1.currentSet - 1,
        pointHistory: stored.pointHistory,
        setPointHistory: stored.setPointHistory,
      };
      const reopened = undo(state1);
      expect(reopened).toMatchObject({ player1CurrentPoints: 11, player2CurrentPoints: 7, setIndex: 0, sets: [] });
      expect(reopened.pointHistory).toEqual(order);
    } finally {
      await cleanup();
    }
  });
});

async function setup2(db: TestDb): Promise<Fx> {
  // A second match on the same app, own table, for the concurrent test.
  const [t] = await db.select().from(tournaments).limit(1);
  await db.insert(tables).values({ id: 't2', tournamentId: t.id, label: '2', status: 'in_play' });
  const ps = await db.insert(players).values(
    ['Peter Novák', 'Lucia Szabová'].map((name, i) => ({ tournamentId: theTournamentId, name, age: 20, sex: 'M', email: `q${i}@example.test`, personalTokenHash: `test-hash-not-real-q${i}` })),
  ).returning();
  const id = randomUUID();
  await db.insert(matches).values({ id, divisionId: 'div-a', round: 1, playerAId: ps[0].id, playerBId: ps[1].id, tableId: 't2', status: 'in_play', bestOf: 3, refereeName: 'Dušan', lockDeviceId: 'device-1', lockExpiry: new Date(Date.now() + 60_000) });
  await db.insert(liveMatchStates).values({ matchId: id, currentSet: 1, firstServer: 'A', ...finishedSet });
  await db.insert(games).values({ id: randomUUID(), matchId: id, index: 1, startedAt: new Date() });
  const first = await setupFx(db);
  return { ...first, id };
}

async function setupFx(db: TestDb): Promise<{ app: Hono; cookie: string; db: TestDb }> {
  const app = new Hono().route('/api/referee', createRefereeAuthRoutes(db));
  registerErrorHandlers(app);
  const signin = await app.request('/api/referee/signin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: '1234' }) });
  return { app, cookie: signin.headers.get('set-cookie')!.split(';')[0], db };
}
