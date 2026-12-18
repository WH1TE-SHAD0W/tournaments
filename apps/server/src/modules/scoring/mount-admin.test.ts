import { theTournamentId } from '../../lib/test-tournament.js';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../lib/test-db.js';
import { createApp } from '../../app.js';
import { createAuth } from '../auth/auth.js';
import { user } from '../auth/schema.js';
import { updateTournamentDetails, hashPin } from '../tournament/service.js';
import { tournaments } from '../tournament/schema.js';
import { divisions } from '../divisions/schema.js';
import { players } from '../registration/schema.js';
import { tables } from '../tables/schema.js';
import { auditEntries } from '../audit/schema.js';
import { games, matches } from './schema.js';
import { liveMatchStates } from './live-schema.js';

type Db = Awaited<ReturnType<typeof createTestDatabase>>['db'];

async function signInAdmin(db: Db, email: string): Promise<string> {
  const auth = createAuth(db);
  await auth.api.signUpEmail({ body: { email, password: 'Password123!', name: 'Test User' }, asResponse: false });
  await db.update(user).set({ role: 'platform_admin', emailVerified: true }).where(eq(user.email, email));
  const res = await auth.api.signInEmail({ body: { email, password: 'Password123!' }, asResponse: true });
  return res.headers.get('set-cookie') || '';
}

describe('SCO-004 AC3: the admin takeover route is mounted under the admin API', () => {
  it('SCO-004 AC3 & PLT-001 AC1: POST /api/admin/matches/:id/takeover is 401 without a session and with only a referee cookie, and an admin session moves the lock', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await updateTournamentDetails(db, { refereePinHash: await hashPin('1234'), pinVersion: 1 }, 'admin@example.test');
      const [t] = await db.select().from(tournaments).limit(1);
      await db.insert(divisions).values({ id: 'div-a', tournamentId: t.id, name: 'Muži', stage: 'group_stage' });
      await db.insert(tables).values({ id: 't1', tournamentId: t.id, label: '1', status: 'in_play' });
      const ps = await db.insert(players).values(
        ['Jozef Horváth', 'Mária Kováčová'].map((name, i) => ({ tournamentId: theTournamentId, name, age: 20, sex: 'M', email: `p${i}@example.test`, personalTokenHash: `test-hash-not-real-${i}` })),
      ).returning();
      const id = randomUUID();
      await db.insert(matches).values({
        id, divisionId: 'div-a', round: 1, playerAId: ps[0].id, playerBId: ps[1].id, tableId: 't1', status: 'in_play',
        bestOf: 3, refereeName: 'Dušan', lockDeviceId: 'device-1', lockExpiry: new Date(Date.now() + 60_000),
      });
      await db.insert(liveMatchStates).values({ matchId: id, currentSet: 1, firstServer: 'A' });
      await db.insert(games).values({ id: randomUUID(), matchId: id, index: 1, startedAt: new Date() });

      const app = createApp({ db });
      const signin = await app.request('/api/referee/signin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: '1234' }),
      });
      const refereeCookie = signin.headers.get('set-cookie')!.split(';')[0];
      const adminCookie = await signInAdmin(db, 'admin@example.test');
      expect(refereeCookie).not.toBe('');
      expect(adminCookie).not.toBe('');

      const send = (cookie: string | undefined, rid: string) =>
        app.request(`/api/admin/matches/${id}/takeover`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-request-id': rid, ...(cookie ? { Cookie: cookie } : {}) },
          body: JSON.stringify({ version: 1, deviceId: 'device-admin' }),
        });

      expect((await send(undefined, 'rid-anon')).status).toBe(401);
      expect((await send(refereeCookie, 'rid-ref')).status).toBe(401);
      expect(await db.select().from(matches).where(eq(matches.id, id)).then((r) => r[0])).toMatchObject({ lockDeviceId: 'device-1', version: 1 });

      const ok = await send(adminCookie, 'rid-admin');
      expect(ok.status).toBe(200);
      expect(await db.select().from(matches).where(eq(matches.id, id)).then((r) => r[0])).toMatchObject({ lockDeviceId: 'device-admin', version: 2 });
      const audit = (await db.select().from(auditEntries)).filter((a) => a.what === 'match.takeover');
      expect(audit).toHaveLength(1);
      expect(audit[0].who).toBe('admin: admin@example.test');
    } finally {
      await cleanup();
    }
  });
});

async function adminTakeoverFixture(db: Db) {
  await updateTournamentDetails(db, { refereePinHash: await hashPin('1234'), pinVersion: 1 }, 'admin@example.test');
  const [t] = await db.select().from(tournaments).limit(1);
  await db.insert(divisions).values({ id: 'div-a', tournamentId: t.id, name: 'Muži', stage: 'group_stage' });
  await db.insert(tables).values({ id: 't1', tournamentId: t.id, label: '1', status: 'in_play' });
  const ps = await db.insert(players).values(
    ['Jozef Horváth', 'Mária Kováčová'].map((name, i) => ({ tournamentId: theTournamentId, name, age: 20, sex: 'M', email: `p${i}@example.test`, personalTokenHash: `test-hash-not-real-${i}` })),
  ).returning();
  const id = randomUUID();
  await db.insert(matches).values({
    id, divisionId: 'div-a', round: 1, playerAId: ps[0].id, playerBId: ps[1].id, tableId: 't1', status: 'in_play',
    bestOf: 3, refereeName: 'Dušan', lockDeviceId: 'device-1', lockExpiry: new Date(Date.now() + 60_000),
  });
  await db.insert(liveMatchStates).values({ matchId: id, currentSet: 1, firstServer: 'A' });
  await db.insert(games).values({ id: randomUUID(), matchId: id, index: 1, startedAt: new Date() });
  const app = createApp({ db });
  const signin = await app.request('/api/referee/signin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: '1234' }),
  });
  const refereeCookie = signin.headers.get('set-cookie')!.split(';')[0];
  const adminCookie = await signInAdmin(db, 'admin@example.test');
  const takeover = (cookie: string | undefined, rid: string) =>
    app.request(`/api/admin/matches/${id}/takeover`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-request-id': rid, ...(cookie ? { Cookie: cookie } : {}) },
      body: JSON.stringify({ version: 1, deviceId: 'device-admin' }),
    });
  return { app, id, refereeCookie, adminCookie, takeover };
}

describe('SCO-004 AC3 & LIV-002: an admin takeover changes no score and sends no event', () => {
  it('SCO-004 AC3 & LIV-002 AC2: after an admin takeover the next event is the referee tap, the first one on the table (no extra refresh)', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await adminTakeoverFixture(db);
      const listener = await db.$client.connect();
      await listener.query('LISTEN table_t1');
      const notes: { kind?: string; seq?: number }[] = [];
      listener.on('notification', (n) => notes.push(JSON.parse(n.payload ?? '{}')));
      expect((await f.takeover(f.adminCookie, 'rid-takeover-events')).status).toBe(200);
      const tapped = await f.app.request(`/api/referee/matches/${f.id}/tap`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: f.refereeCookie, 'x-request-id': 'rid-tap-after' },
        body: JSON.stringify({ version: 2, seq: 1, player: 'A', deviceId: 'device-admin' }),
      });
      expect(tapped.status).toBe(200);
      const deadline = Date.now() + 2000;
      while (notes.length < 1 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));
      expect(notes.map((n) => n.kind)).toEqual(['score']);
      expect(notes[0].seq).toBe(1);
      listener.release();
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC2 & SCO-004 AC3: the admin check runs before a stored reply: the same request id without an admin session gets 401, not the stored answer', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await adminTakeoverFixture(db);
      const first = await f.takeover(f.adminCookie, 'rid-stored-admin');
      expect(first.status).toBe(200);
      const anon = await f.takeover(undefined, 'rid-stored-admin');
      expect(anon.status).toBe(401);
      const referee = await f.takeover(f.refereeCookie, 'rid-stored-admin');
      expect(referee.status).toBe(401);
      const replay = await f.takeover(f.adminCookie, 'rid-stored-admin');
      expect(replay.status).toBe(200);
      expect(await db.select().from(matches).where(eq(matches.id, f.id)).then((r) => r[0])).toMatchObject({ lockDeviceId: 'device-admin', version: 2 });
    } finally {
      await cleanup();
    }
  });
});
