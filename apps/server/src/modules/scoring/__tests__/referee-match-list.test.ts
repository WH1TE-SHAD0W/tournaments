import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { hc } from 'hono/client';
import { eq } from 'drizzle-orm';
import { expectTypeOf } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import { createRefereeAuthRoutes } from '../auth.js';
import { updateTournamentDetails, hashPin } from '../../tournament/service.js';
import { divisions } from '../../divisions/schema.js';
import { groups } from '../../divisions/group-schema.js';
import { players } from '../../registration/schema.js';
import { tables } from '../../tables/schema.js';
import { tournaments } from '../../tournament/schema.js';
import { games, matches } from '../schema.js';
import { liveMatchStates } from '../live-schema.js';
import { DEVICE_ID_HEADER, deviceIdSchema, type RefereeMatchList } from '../service.js';
import type { AppType } from '../../../app.js';
import type { createRefereeAuthRoutes as AuthRoutesFactory } from '../auth.js';

type TestDb = Awaited<ReturnType<typeof createTestDatabase>>['db'];

const NAMES = ['Jozef Horváth', 'Mária Kováčová', 'Peter Novák', 'Lucia Szabová', 'Martin Tóth', 'Zuzana Balážová', 'Ján Varga', 'Katarína Molnárová'];

async function setup(db: TestDb) {
  await updateTournamentDetails(db, { refereePinHash: await hashPin('1234'), pinVersion: 1 }, 'admin@tournaments.sk');
  const app = new Hono().route('/api/referee', createRefereeAuthRoutes(db));
  registerErrorHandlers(app);
  const signin = await app.request('/api/referee/signin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: '1234' }),
  });
  const cookie = signin.headers.get('set-cookie')!.split(';')[0];
  return { app, cookie };
}

async function seed(db: TestDb) {
  const [t] = await db.insert(tournaments).values({ id: 'current', name: 'Rally', date: '2026-12-29', venue: 'Bratislava', refereePinHash: 'hash' }).returning();
  await db.insert(divisions).values([
    { id: 'div-a', tournamentId: t.id, name: 'Muži 18-35', stage: 'group_stage' },
    { id: 'div-pool', tournamentId: t.id, name: 'Deti', stage: 'pool' },
    { id: 'div-done', tournamentId: t.id, name: 'Ženy', stage: 'completed' },
  ]);
  await db.insert(groups).values({ id: 'grp-a', divisionId: 'div-a', name: 'Skupina A' });
  await db.insert(tables).values([
    { id: 't9', tournamentId: t.id, label: '9' },
    { id: 't10', tournamentId: t.id, label: '10' },
    { id: 't2', tournamentId: t.id, label: '2' },
    { id: 'tx', tournamentId: t.id, label: '5', status: 'out_of_service' },
  ]);
  const ps = await db.insert(players).values(
    NAMES.map((name, i) => ({ tournamentId: 'current', name, age: 20 + i, sex: 'M', phone: '+421900000000', email: `p${i}@example.test`, personalTokenHash: `h${i}` })),
  ).returning();
  const [p0, p1, p2, p3, p4, p5, p6, p7] = ps.map((p) => p.id);
  const base = { divisionId: 'div-a', groupId: 'grp-a', round: 1 };
  await db.insert(matches).values([
    { ...base, id: 'm-q2', playerAId: p0, playerBId: p1, tableId: 't10', queuePosition: 2, status: 'scheduled' },
    { ...base, id: 'm-q1', playerAId: p2, playerBId: p3, tableId: 't10', queuePosition: 1, status: 'scheduled' },
    { ...base, id: 'm-called', playerAId: p4, playerBId: p5, tableId: 't10', queuePosition: 0, status: 'called' },
    { ...base, id: 'm-live', playerAId: p6, playerBId: p7, tableId: 't9', status: 'in_play', refereeName: 'Dušan', lockDeviceId: 'device-secret-A', lockExpiry: new Date(Date.now() + 60000) },
    { ...base, id: 'm-9q', playerAId: p0, playerBId: p2, tableId: 't9', queuePosition: 1, status: 'scheduled' },
    { ...base, id: 'm-rest', round: 2, playerAId: p1, playerBId: p3, status: 'called' },
    { ...base, id: 'm-no-table', round: 2, playerAId: p4, playerBId: p6, status: 'scheduled' },
    { ...base, id: 'm-oos-called', playerAId: p5, playerBId: p7, tableId: 'tx', queuePosition: 0, status: 'called' },
    { ...base, id: 'm-oos-live', playerAId: p2, playerBId: p6, tableId: 'tx', status: 'in_play', refereeName: 'Dušan', lockDeviceId: 'device-secret-A', lockExpiry: new Date(Date.now() - 60000) },
    // never shown (m-oos is a queued match on an out-of-service table; m-no-table is queued on no table):
    { ...base, id: 'm-done', playerAId: p0, playerBId: p4, tableId: 't2', status: 'completed' },
    { ...base, id: 'm-wo', playerAId: p0, playerBId: p5, tableId: 't2', status: 'walkover' },
    { ...base, id: 'm-oos', playerAId: p0, playerBId: p6, tableId: 'tx', queuePosition: 1, status: 'scheduled' },
    { divisionId: 'div-pool', round: 1, id: 'm-pool', playerAId: p1, playerBId: p5, tableId: 't2', status: 'scheduled' },
    { divisionId: 'div-done', round: 1, id: 'm-divdone', playerAId: p1, playerBId: p6, status: 'scheduled' },
    { ...base, id: 'm-tbd', stage: 'playoff', playerAId: p1, playerBId: null, status: 'scheduled' },
  ]);
  await db.insert(liveMatchStates).values({ matchId: 'm-live', currentSet: 3, pointsA: 4, pointsB: 6 });
  await db.insert(games).values([
    { id: 'g1', matchId: 'm-live', index: 1, pointsA: 11, pointsB: 5, endedAt: new Date() },
    { id: 'g2', matchId: 'm-live', index: 2, pointsA: 8, pointsB: 11, endedAt: new Date() },
    { id: 'g3', matchId: 'm-live', index: 3, pointsA: 4, pointsB: 6 },
  ]);
}

const get = (app: Hono, cookie: string, headers: Record<string, string> = {}) =>
  app.request('/api/referee/matches', { headers: { cookie, ...headers } });

describe('SCO-002: the referee match list', () => {
  it('SCO-002 AC1: needs the referee session; no cookie and a cookie from an old PIN version get 401', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { app, cookie } = await setup(db);
      expect((await app.request('/api/referee/matches')).status).toBe(401);
      expect((await get(app, cookie)).status).toBe(200);
      await updateTournamentDetails(db, { refereePin: '5678' }, 'admin@tournaments.sk');
      expect((await get(app, cookie)).status).toBe(401);
    } finally {
      await cleanup();
    }
  });

  it('SCO-002 AC1: lists called, in-play and queued matches and never finished, out-of-service, unstarted or unplayable ones', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const { app, cookie } = await setup(db);
      const body = (await (await get(app, cookie)).json()) as RefereeMatchList;
      const ids = [...body.tables.flatMap((t) => t.matches), ...body.rest].map((m) => m.id).sort();
      expect(ids).toEqual(['m-9q', 'm-called', 'm-live', 'm-oos-called', 'm-oos-live', 'm-q1', 'm-q2', 'm-rest']);
    } finally {
      await cleanup();
    }
  });

  it('SCO-002 AC2: tables in a fixed human order (9 before 10), in play then called then the queue by position, then the rest', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const { app, cookie } = await setup(db);
      const body = (await (await get(app, cookie)).json()) as RefereeMatchList;
      expect(body.tables.map((t) => t.label)).toEqual(['5', '9', '10']);
      expect(body.tables[0]).toMatchObject({ status: 'out_of_service' });
      expect(body.tables[0].matches.map((m) => m.id)).toEqual(['m-oos-live', 'm-oos-called']);
      expect(body.tables[1].matches.map((m) => m.id)).toEqual(['m-live', 'm-9q']);
      expect(body.tables[2].matches.map((m) => m.id)).toEqual(['m-called', 'm-q1', 'm-q2']);
      expect(body.rest.map((m) => m.id)).toEqual(['m-rest']);
      expect(body.tables[2].matches[1]).toMatchObject({
        version: 1,
        divisionName: 'Muži 18-35',
        groupName: 'Skupina A',
        round: 1,
        status: 'scheduled',
        playerA: { name: 'Peter Novák' },
        playerB: { name: 'Lucia Szabová' },
      });
    } finally {
      await cleanup();
    }
  });

  it('SCO-002 AC3: a live match locked by another device shows as live with the referee name, the score and no device id', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const { app, cookie } = await setup(db);
      const other = await get(app, cookie, { 'x-device-id': 'device-B' });
      const text = await other.text();
      expect(text).not.toContain('device-secret-A');
      expect(text).not.toContain('device-B');
      const live = (JSON.parse(text) as RefereeMatchList).tables[1].matches[0];
      expect(live).toMatchObject({
        id: 'm-live',
        status: 'in_play',
        refereeName: 'Dušan',
        lock: 'other',
        score: {
          currentSet: 3,
          pointsA: 4,
          pointsB: 6,
          setsA: 1,
          setsB: 1,
          // SCO-007 AC1: the finished sets with their points, in order; the running set 3 is not one of them.
          games: [
            { index: 1, pointsA: 11, pointsB: 5 },
            { index: 2, pointsA: 8, pointsB: 11 },
          ],
        },
      });
      // No device id sent: still "other".
      const anon = (await (await get(app, cookie)).json()) as RefereeMatchList;
      expect(anon.tables[1].matches[0].lock).toBe('other');
    } finally {
      await cleanup();
    }
  });

  it('SCO-002 AC3: the lock is "own" for the locking device and "expired" after expiry; queued matches have no lock', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const { app, cookie } = await setup(db);
      const own = (await (await get(app, cookie, { 'x-device-id': 'device-secret-A' })).json()) as RefereeMatchList;
      expect(own.tables[1].matches[0].lock).toBe('own');
      expect(own.tables[1].matches[1]).toMatchObject({ lock: 'none', refereeName: null, score: null });
      // LIV-003 AC1: the holder gets the last tap sequence (its next tap is last + 1); other devices never do.
      await db.update(liveMatchStates).set({ lastTapSeq: 7 }).where(eq(liveMatchStates.matchId, 'm-live'));
      const seqOwn = (await (await get(app, cookie, { 'x-device-id': 'device-secret-A' })).json()) as RefereeMatchList;
      expect(seqOwn.tables[1].matches[0].score).toMatchObject({ lastTapSeq: 7 });
      const seqOther = (await (await get(app, cookie, { 'x-device-id': 'device-secret-B' })).json()) as RefereeMatchList;
      expect(seqOther.tables[1].matches[0].score).toMatchObject({ lastTapSeq: null });
      // The list says the match format, so the phone can tell a won match and draw the set chips (SCO-007).
      expect(seqOwn.tables[1].matches[0]).toMatchObject({ bestOf: 3 });
      await db.update(matches).set({ lockExpiry: new Date(Date.now() - 1000) }).where(eq(matches.id, 'm-live'));
      const expired = (await (await get(app, cookie, { 'x-device-id': 'device-secret-A' })).json()) as RefereeMatchList;
      expect(expired.tables[1].matches[0]).toMatchObject({ status: 'in_play', lock: 'own', refereeName: 'Dušan' });
      // Another device sees the same lapsed lock as expired, not as its own.
      const other = (await (await get(app, cookie, { 'x-device-id': 'device-secret-B' })).json()) as RefereeMatchList;
      expect(other.tables[1].matches[0]).toMatchObject({ status: 'in_play', lock: 'expired', refereeName: 'Dušan' });
    } finally {
      await cleanup();
    }
  });

  it('SCO-002 AC1: public fields only (no age, sex, contact, token, flag or lock device) and an invalid device id is 400', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const { app, cookie } = await setup(db);
      const res = await get(app, cookie);
      const text = await res.text();
      expect(text).not.toMatch(/"(age|sex|phone|email|personalTokenHash|isDuplicate|lockDeviceId|lockExpiry|undoHistory)"|example\.test|\+421|device-secret/);
      const first = (JSON.parse(text) as RefereeMatchList).tables[1].matches[0];
      expect(Object.keys(first).sort()).toEqual([
        'bestOf', 'calledAt', 'divisionName', 'groupName', 'id', 'lock', 'noShowAt', 'playerA', 'playerB', 'queuePosition', 'refereeName', 'round', 'score', 'stage', 'status', 'version',
      ]);
      expect(Object.keys(first.playerA).sort()).toEqual(['id', 'name', 'nickname']);
      const bad = await get(app, cookie, { 'x-device-id': 'x'.repeat(101) });
      expect(bad.status).toBe(400);
      expect(await bad.json()).toEqual({ code: 'VALIDATION_ERROR', field: 'deviceId' });
    } finally {
      await cleanup();
    }
  });

  it('SCO-002 AC1: a called or live match on an out-of-service table stays listed, a queued one does not, and an unqueued match is not in the rest', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const { app, cookie } = await setup(db);
      const body = (await (await get(app, cookie)).json()) as RefereeMatchList;
      const oos = body.tables.find((t) => t.id === 'tx')!;
      expect(oos.status).toBe('out_of_service');
      expect(oos.matches.map((m) => m.id)).toEqual(['m-oos-live', 'm-oos-called']);
      expect(oos.matches[0]).toMatchObject({ status: 'in_play', lock: 'expired' });
      expect(body.rest.map((m) => m.id)).toEqual(['m-rest']);
    } finally {
      await cleanup();
    }
  });

  it('SCO-002 AC1: every answer of the route is Cache-Control: no-store, the 400 too', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const { app, cookie } = await setup(db);
      const ok = await get(app, cookie);
      expect(ok.status).toBe(200);
      expect(ok.headers.get('cache-control')).toBe('no-store');
      const bad = await get(app, cookie, { [DEVICE_ID_HEADER]: 'x'.repeat(101) });
      expect(bad.status).toBe(400);
      expect(bad.headers.get('cache-control')).toBe('no-store');
    } finally {
      await cleanup();
    }
  });

  it('SCO-002 AC3: sets won are counted for a live match only; one device id format is exported', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      await db.insert(games).values({ id: 'g-called', matchId: 'm-called', index: 1, pointsA: 11, pointsB: 0, endedAt: new Date() });
      await db.insert(liveMatchStates).values({ matchId: 'm-called' });
      const { app, cookie } = await setup(db);
      const body = (await (await get(app, cookie)).json()) as RefereeMatchList;
      const called = body.tables.find((t) => t.id === 't10')!.matches[0];
      expect(called).toMatchObject({ id: 'm-called', score: null });
      expect(deviceIdSchema.safeParse('device-1').success).toBe(true);
      expect(deviceIdSchema.safeParse('').success).toBe(false);
      expect(DEVICE_ID_HEADER).toBe('x-device-id');
    } finally {
      await cleanup();
    }
  });

  it('SCO-007 AC1: the list gives the finished sets of a live match in set order, the running set left out', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      // Stored out of order on purpose: the list still answers in set order.
      await db.delete(games).where(eq(games.matchId, 'm-live'));
      await db.insert(games).values([
        { id: 'g-b', matchId: 'm-live', index: 2, pointsA: 8, pointsB: 11, endedAt: new Date() },
        { id: 'g-a', matchId: 'm-live', index: 1, pointsA: 11, pointsB: 5, endedAt: new Date() },
        { id: 'g-run', matchId: 'm-live', index: 3, pointsA: 4, pointsB: 6 },
      ]);
      const { app, cookie } = await setup(db);
      const live = ((await (await get(app, cookie)).json()) as RefereeMatchList).tables[1].matches[0];
      expect(live.score?.games).toEqual([
        { index: 1, pointsA: 11, pointsB: 5 },
        { index: 2, pointsA: 8, pointsB: 11 },
      ]);
    } finally {
      await cleanup();
    }
  });

  it('SCO-007 AC1: a live match with no finished set has an empty list of sets, and the score carries nothing else', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      await db.delete(games).where(eq(games.matchId, 'm-live'));
      const { app, cookie } = await setup(db);
      const live = ((await (await get(app, cookie)).json()) as RefereeMatchList).tables[1].matches[0];
      expect(live.score?.games).toEqual([]);
      expect(Object.keys(live.score ?? {}).sort()).toEqual(['cards', 'currentSet', 'firstServer', 'games', 'lastTapSeq', 'matchStartedAt', 'pointsA', 'pointsB', 'setStartedAt', 'setsA', 'setsB', 'startLeft', 'timeoutEnd', 'timeoutPlayer', 'timeoutUsed']);
    } finally {
      await cleanup();
    }
  });

  it('SCO-014 AC2: a live match in set 2 gives the open set\'s start, the match start from set 1, only the finished set in games, the first server and the server time', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const t0 = new Date('2026-12-29T09:00:00.000Z');
      const t1 = new Date('2026-12-29T09:12:00.000Z');
      const t2 = new Date('2026-12-29T09:14:00.000Z');
      await db.delete(games).where(eq(games.matchId, 'm-live'));
      await db.insert(games).values([
        { id: 'g-set1', matchId: 'm-live', index: 1, pointsA: 11, pointsB: 5, startedAt: t0, endedAt: t1 },
        { id: 'g-set2', matchId: 'm-live', index: 2, pointsA: 3, pointsB: 1, startedAt: t2 },
      ]);
      await db.update(liveMatchStates).set({ currentSet: 2, pointsA: 3, pointsB: 1, firstServer: 'B' }).where(eq(liveMatchStates.matchId, 'm-live'));
      const { app, cookie } = await setup(db);
      const body = (await (await get(app, cookie)).json()) as RefereeMatchList;
      const live = body.tables[1].matches[0];
      expect(live.id).toBe('m-live');
      expect(live.score?.setStartedAt).toBe(t2.toISOString());
      expect(live.score?.matchStartedAt).toBe(t0.toISOString());
      expect(live.score?.games).toEqual([{ index: 1, pointsA: 11, pointsB: 5 }]);
      expect(live.score?.firstServer).toBe('B');
      expect(Number.isNaN(Date.parse(body.serverTime))).toBe(false);
      expect(body.serverTime).toBe(new Date(body.serverTime).toISOString());
    } finally {
      await cleanup();
    }
  });

  it('SCO-002 AC1: the match list route type reaches the RPC client', () => {
    type Client = ReturnType<typeof hc<ReturnType<typeof AuthRoutesFactory>>>;
    type Res = Awaited<ReturnType<Client['matches']['$get']>>;
    expectTypeOf<Awaited<ReturnType<Res['json']>>>().toMatchTypeOf<RefereeMatchList | { code: string; field?: string }>();
    type AppClient = ReturnType<typeof hc<AppType>>;
    expectTypeOf<AppClient['api']['referee']['matches']['$get']>().toBeFunction();
    expectTypeOf<Client['session']['$get']>().toBeFunction();
    expectTypeOf<Client['signin']['$post']>().toBeFunction();
  });
});
