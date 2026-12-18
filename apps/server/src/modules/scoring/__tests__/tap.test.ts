import { theTournamentId } from '../../../lib/test-tournament.js';
import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { eq } from 'drizzle-orm';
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
import { applyTap } from '../tap.js';
import { confirmSetForMatch } from '../confirm-set.js';
import { sql } from 'drizzle-orm';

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

const tapBody = (over: Record<string, unknown> = {}) => ({ version: 1, seq: 1, player: 'A', deviceId: 'device-1', ...over });

function tap(f: Fx, payload: unknown, requestId: string = randomUUID()): Promise<Response> {
  return Promise.resolve(
    f.app.request(`/api/referee/matches/${f.id}/tap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie: f.cookie, 'x-request-id': requestId },
      body: JSON.stringify(payload),
    }),
  );
}

async function live(f: Fx) {
  return (await f.db.select().from(liveMatchStates).where(eq(liveMatchStates.matchId, f.id)))[0];
}

describe('SCO-005 / LIV-001 / LIV-003: applying a tap', () => {
  it('SCO-005 AC3 & LIV-001 AC1: a tap adds one point, stores it on the live row, keeps the version, and sends the score event with the next table seq', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const listener = await db.$client.connect();
      await listener.query('LISTEN table_t1');
      const notes: Record<string, unknown>[] = [];
      listener.on('notification', (n) => notes.push(JSON.parse(n.payload ?? '{}')));
      const res = await tap(f, tapBody({ player: 'B' }));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ tap: { seq: 1, version: 1, currentSet: 1, points: [0, 1], sets: [0, 0], server: 'A', setFinished: false, matchWon: false } });
      expect(await live(f)).toMatchObject({ pointsA: 0, pointsB: 1, lastTapSeq: 1 });
      const [row] = await db.select().from(matches).where(eq(matches.id, f.id));
      expect(row.version).toBe(1);
      await new Promise((r) => setTimeout(r, 150));
      expect(notes).toEqual([{ kind: 'score', tournament: expect.any(String), table: 't1', seq: 1, match: f.id, sets: [0, 0], points: [0, 1], server: 'A', setIndex: 0, timeoutEndsAt: null }]);
      expect((await db.select().from(tables).where(eq(tables.id, 't1')))[0].eventSeq).toBe(1);
      listener.release();
    } finally {
      await cleanup();
    }
  });

  it('SCO-005 AC3: the server follows the rules: serve changes every 2 points, a finished set refuses more points, sets won count from stored sets', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const servers: string[] = [];
      for (let i = 1; i <= 4; i++) {
        const r = (await (await tap(f, tapBody({ seq: i }))).json()) as { tap: { server: string } };
        servers.push(r.tap.server);
      }
      expect(servers).toEqual(['A', 'B', 'B', 'A']);
      for (let i = 5; i <= 11; i++) await tap(f, tapBody({ seq: i }));
      const last = (await live(f));
      expect(last).toMatchObject({ pointsA: 11, pointsB: 0, lastTapSeq: 11 });
      const refused = await tap(f, tapBody({ seq: 12 }));
      expect(refused.status).toBe(409);
      expect(await refused.json()).toMatchObject({ code: 'INVALID_STATE' });
      expect((await live(f)).lastTapSeq).toBe(11);
      // A confirmed set 1 (A won) already stored: set 2 shows sets [1, 0] and the first server alternates.
      await db.update(games).set({ pointsA: 11, pointsB: 5, endedAt: new Date() }).where(eq(games.matchId, f.id));
      await db.update(liveMatchStates).set({ currentSet: 2, pointsA: 0, pointsB: 0 }).where(eq(liveMatchStates.matchId, f.id));
      const r2 = (await (await tap(f, tapBody({ seq: 12, player: 'B' }))).json()) as { tap: { sets: number[]; server: string; currentSet: number } };
      expect(r2.tap).toMatchObject({ sets: [1, 0], currentSet: 2, server: 'B' });
    } finally {
      await cleanup();
    }
  });

  it('LIV-003 AC2: only the next sequence number is applied; a gap, an old and a repeated seq with a new request id are 409 with the state and change nothing', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      expect((await tap(f, tapBody({ seq: 1 }))).status).toBe(200);
      for (const seq of [3, 1, 2 + 5]) {
        const res = await tap(f, tapBody({ seq }));
        expect(res.status).toBe(409);
        expect(await res.json()).toMatchObject({ code: 'CONFLICT', match: { id: f.id, live: { pointsA: 1, lastTapSeq: 1 } } });
      }
      expect(await live(f)).toMatchObject({ pointsA: 1, lastTapSeq: 1 });
      expect((await db.select().from(tables).where(eq(tables.id, 't1')))[0].eventSeq).toBe(1);
    } finally {
      await cleanup();
    }
  });

  it('LIV-003 AC4: a tap from a device that does not hold the match is refused with MATCH_LOCKED and the state, without the holder device id', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const res = await tap(f, tapBody({ deviceId: 'device-2' }));
      expect(res.status).toBe(409);
      const text = await res.text();
      expect(JSON.parse(text)).toMatchObject({ code: 'MATCH_LOCKED', match: { id: f.id } });
      expect(text).not.toContain('device-1');
      expect(text).not.toContain('Dušan');
      expect((await live(f)).lastTapSeq).toBe(0);
    } finally {
      await cleanup();
    }
  });

  it('LIV-003 AC4 & SCO-004: a tap from another device is refused with the state also when the lock has expired (it must take over), and nothing changes', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db, { lockExpiry: new Date(Date.now() - 5000) });
      const res = await tap(f, tapBody({ deviceId: 'device-2' }));
      expect(res.status).toBe(409);
      const text = await res.text();
      expect(JSON.parse(text)).toMatchObject({ code: 'MATCH_LOCKED', match: { id: f.id, locked: false, live: { lastTapSeq: 0 } } });
      expect(text).not.toMatch(/device-1|device-2|Dušan/);
      expect(await live(f)).toMatchObject({ pointsA: 0, lastTapSeq: 0 });
      expect((await db.select().from(tables).where(eq(tables.id, 't1')))[0].eventSeq).toBe(0);
    } finally {
      await cleanup();
    }
  });

  it('LIV-003 AC4 & SCO-004: the holding device keeps the lock alive with each tap; its own expired lock is renewed', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db, { lockExpiry: new Date(Date.now() - 5000) });
      expect((await tap(f, tapBody())).status).toBe(200);
      const [row] = await db.select().from(matches).where(eq(matches.id, f.id));
      const ttl = row.lockExpiry!.getTime() - Date.now();
      expect(ttl).toBeGreaterThan(110_000);
      expect(ttl).toBeLessThan(125_000);
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC3: the tap carries the match version; a stale one is 409 STALE_VERSION with the state, and taps do not raise the version', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      await db.update(matches).set({ version: 3 }).where(eq(matches.id, f.id));
      const stale = await tap(f, tapBody({ version: 2 }));
      expect(stale.status).toBe(409);
      expect(await stale.json()).toMatchObject({ code: 'STALE_VERSION', match: { version: 3 } });
      expect((await tap(f, tapBody({ version: 3, seq: 1 }))).status).toBe(200);
      expect((await tap(f, tapBody({ version: 3, seq: 2 }))).status).toBe(200);
      expect((await db.select().from(matches).where(eq(matches.id, f.id)))[0].version).toBe(3);
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC1: invalid input is 400 with the field; a match that is not in play is 409 INVALID_STATE; no session is 401', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const bad: [string, Record<string, unknown>][] = [
        ['seq', { seq: 0 }], ['seq', { seq: 1.5 }], ['player', { player: 'C' }], ['version', { version: undefined }], ['deviceId', { deviceId: '' }],
      ];
      for (const [field, over] of bad) {
        const res = await tap(f, tapBody(over));
        expect(res.status).toBe(400);
        expect(await res.json()).toEqual({ code: 'VALIDATION_ERROR', field });
      }
      await db.update(matches).set({ status: 'called' }).where(eq(matches.id, f.id));
      const res = await tap(f, tapBody());
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: 'INVALID_STATE' });
      const anon = await f.app.request(`/api/referee/matches/${f.id}/tap`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-request-id': 'x' }, body: JSON.stringify(tapBody()) });
      expect(anon.status).toBe(401);
    } finally {
      await cleanup();
    }
  });

  it('SCO-001 AC2: a tap with the cookie of an old PIN version is 401 and changes nothing', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      await updateTournamentDetails(db, { refereePin: '5678' }, 'admin@tournaments.sk');
      const res = await tap(f, tapBody());
      expect(res.status).toBe(401);
      expect(await live(f)).toMatchObject({ pointsA: 0, lastTapSeq: 0 });
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC2 & LIV-003 AC3: a repeated request id returns the first result and does not score twice; the reply holds no referee name', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const first = await tap(f, tapBody(), 'tap-req-1');
      const text = await first.text();
      expect(text).not.toContain('Dušan');
      const replay = await tap(f, tapBody(), 'tap-req-1');
      expect(replay.headers.get('X-Idempotent-Replay')).toBe('true');
      expect(await replay.text()).toBe(text);
      expect(await live(f)).toMatchObject({ pointsA: 1, lastTapSeq: 1 });
      expect((await db.select().from(tables).where(eq(tables.id, 't1')))[0].eventSeq).toBe(1);
    } finally {
      await cleanup();
    }
  });

  it('LIV-003 AC3: the same request id sent twice at the same time scores once (the sequence number refuses the second)', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const results = await Promise.all(Array.from({ length: 6 }, () => tap(f, tapBody(), 'same-req')));
      // Each answer is either the one real result (or its stored replay) or a 409 from the sequence number.
      const bodies = await Promise.all(results.filter((r) => r.status === 200).map((r) => r.text()));
      expect(bodies.length).toBeGreaterThanOrEqual(1);
      expect(new Set(bodies).size).toBe(1);
      expect(results.every((r) => r.status === 200 || r.status === 409)).toBe(true);
      expect(await live(f)).toMatchObject({ pointsA: 1, lastTapSeq: 1 });
      expect((await db.select().from(tables).where(eq(tables.id, 't1')))[0].eventSeq).toBe(1);
    } finally {
      await cleanup();
    }
  });

  it('LIV-001 AC2: when the write rolls back, no event is sent and the table seq does not move', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      // Make the live row's update impossible after the checks: a CHECK that rejects the new points.
      await db.execute(`ALTER TABLE live_match_states ADD CONSTRAINT no_points CHECK (points_a < 1)` as never);
      const listener = await db.$client.connect();
      await listener.query('LISTEN table_t1');
      const notes: string[] = [];
      listener.on('notification', (n) => notes.push(n.payload ?? ''));
      const res = await tap(f, tapBody());
      expect(res.status).toBe(500);
      await new Promise((r) => setTimeout(r, 150));
      expect(notes).toEqual([]);
      expect((await db.select().from(tables).where(eq(tables.id, 't1')))[0].eventSeq).toBe(0);
      expect(await live(f)).toMatchObject({ pointsA: 0, lastTapSeq: 0 });
      listener.release();
    } finally {
      await cleanup();
    }
  });

  it('LIV-001 AC3: a tap writes no audit entry and no per-point row; only the live row and the current undo list change', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const before = (await db.select().from(auditEntries)).length;
      await tap(f, tapBody({ seq: 1 }));
      await tap(f, tapBody({ seq: 2, player: 'B' }));
      expect((await db.select().from(auditEntries)).length).toBe(before);
      expect(await db.select().from(games).where(eq(games.matchId, f.id))).toHaveLength(1);
      expect((await live(f)).undoHistory).toEqual({ pointHistory: [1, 2], setPointHistory: [] });
    } finally {
      await cleanup();
    }
  });

  it('LIV-001 AC1: a running timeout is carried into the score event as an ISO time and the tap still works', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const end = new Date('2026-12-29T10:05:00.000Z');
      const f = await setup(db);
      await db.update(liveMatchStates).set({ timeoutEnd: end }).where(eq(liveMatchStates.matchId, f.id));
      const listener = await db.$client.connect();
      await listener.query('LISTEN table_t1');
      const notes: Record<string, unknown>[] = [];
      listener.on('notification', (n) => notes.push(JSON.parse(n.payload ?? '{}')));
      expect((await tap(f, tapBody())).status).toBe(200);
      await new Promise((r) => setTimeout(r, 150));
      expect(notes).toHaveLength(1);
      expect(notes[0]).toMatchObject({ kind: 'score', timeoutEndsAt: end.toISOString() });
      listener.release();
    } finally {
      await cleanup();
    }
  });

  it('SCO-005 AC3: the winning point of the deciding set says matchWon, the point that only finishes a set does not', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      // Best of 3, set 1 already won by A: A's 11th point in set 2 wins the match.
      const f = await setup(db, {}, { currentSet: 2, pointsA: 10, pointsB: 4, lastTapSeq: 20 });
      await db.update(games).set({ pointsA: 11, pointsB: 5, endedAt: new Date() }).where(eq(games.matchId, f.id));
      await db.insert(games).values({ id: randomUUID(), matchId: f.id, index: 2, startedAt: new Date() });
      const win = await tap(f, tapBody({ seq: 21 }));
      expect(await win.json()).toMatchObject({ tap: { setFinished: true, matchWon: true, sets: [1, 0] } });

      // A set that finishes but does not win: set 1 of a fresh match.
      const g = await setup2(db);
      const fin = await tap(g, tapBody({ seq: 1 }));
      expect(await fin.json()).toMatchObject({ tap: { setFinished: true, matchWon: false } });
    } finally {
      await cleanup();
    }
  });
});

describe('SCO-004 AC1: the lock expiry comes from the database clock', () => {
  async function dbNow(f: Fx): Promise<number> {
    const r = await f.db.execute(sql`select (extract(epoch from clock_timestamp()) * 1000)::bigint as ms`);
    return Number((r.rows[0] as { ms: string }).ms);
  }

  it('SCO-004 AC1: a tap sets the expiry to 2 minutes after the database time, whatever time the server code believes', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db, { lockExpiry: new Date(Date.now() + 1000) });
      // The server code's clock is wrong by 26 years; the stored expiry must not follow it.
      const res = await applyTap(db, f.id, { version: 1, seq: 1, player: 'A', deviceId: 'device-1' }, { now: new Date('2000-01-01T00:00:00Z') });
      expect(res.ok).toBe(true);
      const [row] = await db.select().from(matches).where(eq(matches.id, f.id));
      const ttl = row.lockExpiry!.getTime() - (await dbNow(f));
      expect(ttl).toBeGreaterThan(115_000);
      expect(ttl).toBeLessThanOrEqual(120_000);
    } finally {
      await cleanup();
    }
  });

  it('SCO-004 AC1: confirming a set extends the lock the same way', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db, { lockExpiry: new Date(Date.now() + 1000) }, { pointsA: 11, pointsB: 7, lastTapSeq: 18, undoHistory: { pointHistory: [1, 1, 2, 1, 1, 2, 1, 2, 1, 1, 2, 1, 2, 1, 2, 1, 2, 1], setPointHistory: [] } });
      const res = await confirmSetForMatch(db, f.id, { version: 1, seq: 19, deviceId: 'device-1' }, { now: new Date('2000-01-01T00:00:00Z') });
      expect(res.ok).toBe(true);
      const [row] = await db.select().from(matches).where(eq(matches.id, f.id));
      const ttl = row.lockExpiry!.getTime() - (await dbNow(f));
      expect(ttl).toBeGreaterThan(115_000);
      expect(ttl).toBeLessThanOrEqual(120_000);
    } finally {
      await cleanup();
    }
  });
});

describe('SCO-005 AC3: the stored undo history', () => {
  it('SCO-005 AC3: a stored list [1, 2] grows with the next tap, in the object form', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db, {}, { pointsA: 1, pointsB: 1, lastTapSeq: 2, undoHistory: [1, 2] });
      expect((await tap(f, tapBody({ seq: 3, player: 'B' }))).status).toBe(200);
      expect((await live(f)).undoHistory).toEqual({ pointHistory: [1, 2, 2], setPointHistory: [] });
    } finally {
      await cleanup();
    }
  });

  it('SCO-005 AC3: a damaged stored value counts as no history, and the tap still works', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db, {}, { undoHistory: { pointHistory: 'broken', setPointHistory: 7 } as unknown as object });
      expect((await tap(f, tapBody())).status).toBe(200);
      expect((await live(f)).undoHistory).toEqual({ pointHistory: [1], setPointHistory: [] });
    } finally {
      await cleanup();
    }
  });

  it('SCO-005 AC3: a tap in the second set keeps the stored order of the first set', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db, {}, { currentSet: 2, pointsA: 0, pointsB: 0, lastTapSeq: 19, undoHistory: { pointHistory: [], setPointHistory: [[1, 2, 1]] } });
      await db.update(games).set({ pointsA: 11, pointsB: 7, endedAt: new Date() }).where(eq(games.matchId, f.id));
      await db.insert(games).values({ id: randomUUID(), matchId: f.id, index: 2, startedAt: new Date() });
      expect((await tap(f, tapBody({ seq: 20, player: 'B' }))).status).toBe(200);
      expect((await live(f)).undoHistory).toEqual({ pointHistory: [2], setPointHistory: [[1, 2, 1]] });
    } finally {
      await cleanup();
    }
  });
});

async function setup2(db: TestDb): Promise<Fx> {
  const [t] = await db.select().from(tournaments).limit(1);
  await db.insert(tables).values({ id: 't2', tournamentId: t.id, label: '2', status: 'in_play' });
  const ps = await db.insert(players).values(
    ['Peter Novák', 'Lucia Szabová'].map((name, i) => ({ tournamentId: theTournamentId, name, age: 20, sex: 'M', email: `q${i}@example.test`, personalTokenHash: `test-hash-not-real-q${i}` })),
  ).returning();
  const id = randomUUID();
  await db.insert(matches).values({ id, divisionId: 'div-a', round: 1, playerAId: ps[0].id, playerBId: ps[1].id, tableId: 't2', status: 'in_play', bestOf: 3, refereeName: 'Dušan', lockDeviceId: 'device-1', lockExpiry: new Date(Date.now() + 60_000) });
  await db.insert(liveMatchStates).values({ matchId: id, currentSet: 1, firstServer: 'A', pointsA: 10, pointsB: 3, lastTapSeq: 0 });
  await db.insert(games).values({ id: randomUUID(), matchId: id, index: 1, startedAt: new Date() });
  const app = new Hono().route('/api/referee', createRefereeAuthRoutes(db));
  registerErrorHandlers(app);
  const signin = await app.request('/api/referee/signin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: '1234' }) });
  return { app, cookie: signin.headers.get('set-cookie')!.split(';')[0], id, db };
}
