import { theTournamentId } from '../../../lib/test-tournament.js';
import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { eq } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import { createRefereeAuthRoutes } from '../auth.js';
import { createAdminMatchRoutes } from '../routes.js';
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

const tapBody = (over: Record<string, unknown> = {}) => ({ version: 1, seq: 1, player: 'A', deviceId: 'device-1', ...over });
const takeBody = (over: Record<string, unknown> = {}) => ({ version: 1, refereeName: 'Mária', confirmed: true, deviceId: 'device-2', ...over });

function post(f: Fx, path: string, payload: unknown, requestId: string = randomUUID()): Promise<Response> {
  return Promise.resolve(
    f.app.request(`/api/referee/matches/${f.id}/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie: f.cookie, 'x-request-id': requestId },
      body: JSON.stringify(payload),
    }),
  );
}
const takeover = (f: Fx, payload: unknown) => post(f, 'takeover', payload);
const tap = (f: Fx, payload: unknown) => post(f, 'tap', payload);

async function matchRow(f: Fx) {
  return (await f.db.select().from(matches).where(eq(matches.id, f.id)))[0];
}
async function live(f: Fx) {
  return (await f.db.select().from(liveMatchStates).where(eq(liveMatchStates.matchId, f.id)))[0];
}

describe('SCO-004: taking over a locked match', () => {
  it('SCO-004 AC2: without the confirmation a live lock is refused with MATCH_LOCKED and the state, and nothing changes', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const res = await takeover(f, takeBody({ confirmed: false }));
      expect(res.status).toBe(409);
      const text = await res.text();
      expect(JSON.parse(text)).toMatchObject({ code: 'MATCH_LOCKED', match: { id: f.id, version: 1, locked: true } });
      expect(text).not.toMatch(/device-1|Dušan|lockDeviceId|refereeName/);
      expect(await matchRow(f)).toMatchObject({ lockDeviceId: 'device-1', refereeName: 'Dušan', version: 1 });
    } finally {
      await cleanup();
    }
  });

  it('SCO-004 AC2: a confirmed takeover moves the lock, stores the typed name, raises the version and audits both device ids', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const res = await takeover(f, takeBody());
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(JSON.parse(text)).toMatchObject({ takeover: { version: 2, match: { id: f.id, version: 2, locked: true, live: { lastTapSeq: 0 } } } });
      expect(text).not.toMatch(/device-1|device-2|Dušan|Mária|lockDeviceId|refereeName|undoHistory/);
      const row = await matchRow(f);
      expect(row).toMatchObject({ lockDeviceId: 'device-2', refereeName: 'Mária', version: 2 });
      const ttl = row.lockExpiry!.getTime() - Date.now();
      expect(ttl).toBeGreaterThan(110_000);
      expect(ttl).toBeLessThan(125_000);
      const audit = (await db.select().from(auditEntries)).filter((a) => a.what === 'match.takeover');
      expect(audit).toHaveLength(1);
      expect(audit[0].matchId).toBe(f.id);
      expect(audit[0].who).toBe('referee: Mária (device-2)');
      expect(audit[0].before).toMatchObject({ version: 1, lockDeviceId: 'device-1' });
      expect(audit[0].after).toMatchObject({ version: 2, lockDeviceId: 'device-2' });
      // The old referee's name is nowhere in the entry (a deletion by name could not find it there).
      expect(JSON.stringify(audit[0])).not.toContain('Dušan');
    } finally {
      await cleanup();
    }
  });

  it('SCO-004 AC1 & AC2: an expired lock is taken over without confirmation', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db, { lockExpiry: new Date(Date.now() - 1000) });
      const res = await takeover(f, takeBody({ confirmed: false }));
      expect(res.status).toBe(200);
      expect(await matchRow(f)).toMatchObject({ lockDeviceId: 'device-2', version: 2 });
    } finally {
      await cleanup();
    }
  });

  it('SCO-004 AC4: after the takeover the old device is refused with the state, the new one scores on, and the undo history is kept', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db, {}, { pointsA: 1, pointsB: 1, lastTapSeq: 2, undoHistory: { pointHistory: [1, 2], setPointHistory: [] } });
      expect((await takeover(f, takeBody())).status).toBe(200);
      expect((await live(f)).undoHistory).toEqual({ pointHistory: [1, 2], setPointHistory: [] });

      const old = await tap(f, tapBody({ version: 1, seq: 3 }));
      expect(old.status).toBe(409);
      const oldText = await old.text();
      expect(JSON.parse(oldText)).toMatchObject({ code: 'MATCH_LOCKED', match: { id: f.id, version: 2, live: { pointsA: 1, pointsB: 1, lastTapSeq: 2 } } });
      expect(oldText).not.toMatch(/device-2|Mária/);
      expect(await live(f)).toMatchObject({ pointsA: 1, pointsB: 1, lastTapSeq: 2 });

      const mine = await tap(f, tapBody({ version: 2, seq: 3, deviceId: 'device-2' }));
      expect(mine.status).toBe(200);
      expect((await live(f)).undoHistory).toEqual({ pointHistory: [1, 2, 1], setPointHistory: [] });
    } finally {
      await cleanup();
    }
  });

  it('SCO-004 AC2: the device that holds the lock cannot take it over again; a stale version is refused with the state', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const own = await takeover(f, takeBody({ deviceId: 'device-1' }));
      expect(own.status).toBe(409);
      expect(await own.json()).toMatchObject({ code: 'INVALID_STATE' });
      const stale = await takeover(f, takeBody({ version: 7 }));
      expect(stale.status).toBe(409);
      expect(await stale.json()).toMatchObject({ code: 'STALE_VERSION', match: { version: 1 } });
      expect(await matchRow(f)).toMatchObject({ lockDeviceId: 'device-1', version: 1 });
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC1: a body without the confirmation flag is a 400 and a match that is not in play is INVALID_STATE', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db, { status: 'scheduled', tableId: null });
      const bad = await takeover(f, { version: 1, refereeName: 'Mária', deviceId: 'device-2' });
      expect(bad.status).toBe(400);
      const res = await takeover(f, takeBody());
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: 'INVALID_STATE' });
    } finally {
      await cleanup();
    }
  });

  it('SCO-004 AC2: two devices taking over at the same moment, one wins and the other is refused with the state', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const [a, b] = await Promise.all([
        takeover(f, takeBody({ deviceId: 'device-2', refereeName: 'Mária' })),
        takeover(f, takeBody({ deviceId: 'device-3', refereeName: 'Peter' })),
      ]);
      expect([a.status, b.status].sort()).toEqual([200, 409]);
      const winner = a.status === 200 ? 'device-2' : 'device-3';
      const loser = a.status === 200 ? b : a;
      expect(await loser.json()).toMatchObject({ code: 'STALE_VERSION', match: { version: 2 } });
      expect(await matchRow(f)).toMatchObject({ lockDeviceId: winner, version: 2 });
      expect((await db.select().from(auditEntries)).filter((x) => x.what === 'match.takeover')).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });

  async function holdRows(f: Fx) {
    const c = await f.db.$client.connect();
    await c.query('BEGIN');
    await c.query('select 1 from matches m join live_match_states l on l.match_id = m.id where m.id = $1 for update of m, l', [f.id]);
    return c;
  }
  const pause = () => new Promise((r) => setTimeout(r, 250));

  it('SCO-004 AC4 & LIV-003: a tap of the old device that waits for the takeover is applied first when it came first, never lost or counted twice', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const c = await holdRows(f);
      const tapping = tap(f, tapBody());
      await pause();
      const taking = takeover(f, takeBody());
      await pause();
      await c.query('COMMIT');
      c.release();
      const [t, k] = await Promise.all([tapping, taking]);
      expect(t.status).toBe(200);
      expect(k.status).toBe(200);
      expect(await k.json()).toMatchObject({ takeover: { match: { live: { pointsA: 1, lastTapSeq: 1 } } } });
      expect(await live(f)).toMatchObject({ pointsA: 1, lastTapSeq: 1 });
      expect((await db.select().from(tables).where(eq(tables.id, 't1')))[0].eventSeq).toBe(2);
    } finally {
      await cleanup();
    }
  });

  it('SCO-004 AC4: a tap of the old device that waits behind the takeover is refused with the state and changes nothing', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const c = await holdRows(f);
      const taking = takeover(f, takeBody());
      await pause();
      const tapping = tap(f, tapBody());
      await pause();
      await c.query('COMMIT');
      c.release();
      const [t, k] = await Promise.all([tapping, taking]);
      expect(k.status).toBe(200);
      expect(t.status).toBe(409);
      expect(await t.json()).toMatchObject({ code: 'MATCH_LOCKED', match: { version: 2, live: { pointsA: 0, lastTapSeq: 0 } } });
      expect(await live(f)).toMatchObject({ pointsA: 0, lastTapSeq: 0 });
      expect((await db.select().from(tables).where(eq(tables.id, 't1')))[0].eventSeq).toBe(1);
    } finally {
      await cleanup();
    }
  });
});

/**
 * The admin route, mounted as `/api/admin/matches` like app.ts mounts the other admin routers. The admin middleware
 * sets `user` for a signed-in admin; this test stands in for it with a header, so the route's own admin check is what
 * is tested: no user is 401, a user with an email is let in.
 */
function adminFx(f: Fx): Hono {
  const app = new Hono()
    .use('/api/admin/*', async (c, next) => {
      if (c.req.header('x-test-admin') === 'admin@tournaments.sk') {
        c.set('user' as never, { email: 'admin@tournaments.sk', role: 'platform_admin' } as never);
      }
      await next();
    })
    .route('/api/admin/matches', createAdminMatchRoutes(f.db));
  registerErrorHandlers(app);
  return app;
}

function adminTakeover(f: Fx, payload: unknown, admin = true, requestId: string = randomUUID()): Promise<Response> {
  return Promise.resolve(
    adminFx(f).request(`/api/admin/matches/${f.id}/takeover`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-request-id': requestId,
        ...(admin ? { 'x-test-admin': 'admin@tournaments.sk' } : {}),
        cookie: f.cookie,
      },
      body: JSON.stringify(payload),
    }),
  );
}

describe('SCO-004 AC3: the admin can always take over', () => {
  it('SCO-004 AC3: the admin takes over a live lock held by another device at once, without a confirmation, and the lock moves', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const res = await adminTakeover(f, { version: 1, deviceId: 'device-admin' });
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(JSON.parse(text)).toMatchObject({ takeover: { version: 2, match: { id: f.id, version: 2, locked: true } } });
      expect(text).not.toMatch(/device-1|device-admin|Dušan|lockDeviceId|refereeName/);
      expect(await matchRow(f)).toMatchObject({ lockDeviceId: 'device-admin', refereeName: 'Dušan', version: 2 });
      const audit = (await db.select().from(auditEntries)).filter((a) => a.what === 'match.takeover');
      expect(audit).toHaveLength(1);
      expect(audit[0].who).toBe('admin: admin@tournaments.sk');
      expect(audit[0].matchId).toBe(f.id);
      expect(audit[0].after).toMatchObject({ by: 'admin', lockDeviceId: 'device-admin' });
    } finally {
      await cleanup();
    }
  });

  it('SCO-004 AC3 & PLT-001 AC4: the old device is refused with MATCH_LOCKED after the admin takeover', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      expect((await adminTakeover(f, { version: 1, deviceId: 'device-admin' })).status).toBe(200);
      const old = await tap(f, tapBody({ version: 2 }));
      expect(old.status).toBe(409);
      expect(await old.json()).toMatchObject({ code: 'MATCH_LOCKED', match: { version: 2 } });
      expect(await live(f)).toMatchObject({ pointsA: 0, lastTapSeq: 0 });
    } finally {
      await cleanup();
    }
  });

  it('SCO-004 AC3 & PLT-001 AC3: the admin takeover with a stale version is 409 STALE_VERSION and changes nothing', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const res = await adminTakeover(f, { version: 9, deviceId: 'device-admin' });
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: 'STALE_VERSION', match: { version: 1 } });
      expect(await matchRow(f)).toMatchObject({ lockDeviceId: 'device-1', version: 1 });
    } finally {
      await cleanup();
    }
  });

  it('SCO-004 AC3 & PLT-001 AC1: without an admin session the admin route is 401, and a referee cookie alone is not let in', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const res = await adminTakeover(f, { version: 1, deviceId: 'device-admin' }, false);
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ code: 'UNAUTHORIZED' });
      expect(await matchRow(f)).toMatchObject({ lockDeviceId: 'device-1', version: 1 });
      expect((await db.select().from(auditEntries)).filter((a) => a.what === 'match.takeover')).toHaveLength(0);
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC1: a body with an empty device id is a 400 and changes nothing', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const res = await adminTakeover(f, { version: 1, deviceId: '' });
      expect(res.status).toBe(400);
      expect(await matchRow(f)).toMatchObject({ lockDeviceId: 'device-1', version: 1 });
    } finally {
      await cleanup();
    }
  });
});

describe('SCO-004 review fixes: own expiry, refresh event, repeats, races, unknown match', () => {
  it('SCO-004 AC1: the holder of an expired lock may take it again (its phone was idle), without confirmation', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db, { lockExpiry: new Date(Date.now() - 1000) });
      const res = await takeover(f, takeBody({ deviceId: 'device-1', confirmed: false }));
      expect(res.status).toBe(200);
      expect(await matchRow(f)).toMatchObject({ lockDeviceId: 'device-1', version: 2 });
    } finally {
      await cleanup();
    }
  });

  it('SCO-004 AC2 & LIV-002 AC2: a referee takeover sends one refresh event for the match on the table in the same transaction', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      expect((await takeover(f, takeBody())).status).toBe(200);
      expect((await db.select().from(tables).where(eq(tables.id, 't1')))[0].eventSeq).toBe(1);
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC2: a repeated takeover with the same request id returns the first answer and moves the lock once', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const rid = randomUUID();
      const first = await post(f, 'takeover', takeBody(), rid);
      const second = await post(f, 'takeover', takeBody({ deviceId: 'device-3' }), rid);
      expect(first.status).toBe(200);
      expect(second.status).toBe(200);
      expect(await second.json()).toEqual(await first.json());
      expect(await matchRow(f)).toMatchObject({ lockDeviceId: 'device-2', version: 2 });
      expect((await db.select().from(auditEntries)).filter((a) => a.what === 'match.takeover')).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });

  it('SCO-004 AC4 & LIV-003 AC4: after the takeover the old device cannot confirm a set; it is refused with MATCH_LOCKED and the state', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db, {}, { pointsA: 11, pointsB: 4, lastTapSeq: 0 });
      expect((await takeover(f, takeBody())).status).toBe(200);
      const res = await post(f, 'confirm-set', { version: 1, seq: 1, deviceId: 'device-1' });
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: 'MATCH_LOCKED', match: { version: 2, live: { pointsA: 11, pointsB: 4 } } });
      expect((await db.select().from(games).where(eq(games.matchId, f.id)))[0].endedAt).toBeNull();
    } finally {
      await cleanup();
    }
  });

  it('SCO-004 AC2 & SCO-006 AC2: a takeover racing a set confirmation: exactly one wins, the other is refused with the state', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db, {}, { pointsA: 11, pointsB: 4, lastTapSeq: 0 });
      const [take, confirm] = await Promise.all([
        takeover(f, takeBody()),
        post(f, 'confirm-set', { version: 1, seq: 1, deviceId: 'device-1' }),
      ]);
      expect([take.status, confirm.status].sort()).toEqual([200, 409]);
      const loser = take.status === 409 ? take : confirm;
      const body = (await loser.json()) as { code: string; match: { version: number } };
      expect(['MATCH_LOCKED', 'STALE_VERSION']).toContain(body.code);
      expect(body.match.version).toBe(2);
      expect((await matchRow(f)).version).toBe(2);
      const game = (await db.select().from(games).where(eq(games.matchId, f.id)))[0];
      expect(game.endedAt !== null).toBe(confirm.status === 200);
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC1 & SCO-004 AC2: a takeover of a match that does not exist is 404 NOT_FOUND and changes nothing', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const res = await f.app.request(`/api/referee/matches/${randomUUID()}/takeover`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: f.cookie, 'x-request-id': randomUUID() },
        body: JSON.stringify(takeBody()),
      });
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ code: 'NOT_FOUND' });
      expect(await matchRow(f)).toMatchObject({ lockDeviceId: 'device-1', version: 1 });
    } finally {
      await cleanup();
    }
  });
});
