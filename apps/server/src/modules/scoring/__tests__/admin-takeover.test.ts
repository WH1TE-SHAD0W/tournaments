import { theTournamentId } from '../../../lib/test-tournament.js';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { createAuth } from '../../auth/auth.js';
import { user } from '../../auth/schema.js';
import { updateTournamentDetails, hashPin } from '../../tournament/service.js';
import { tournaments } from '../../tournament/schema.js';
import { divisions } from '../../divisions/schema.js';
import { players } from '../../registration/schema.js';
import { tables } from '../../tables/schema.js';
import { auditEntries } from '../../audit/schema.js';
import { games, matches } from '../schema.js';
import { liveMatchStates } from '../live-schema.js';

type TestDb = Awaited<ReturnType<typeof createTestDatabase>>['db'];

const ADMIN = 'admin@tournaments.sk';

async function signInAdmin(db: TestDb, email: string): Promise<string> {
  const auth = createAuth(db);
  await auth.api.signUpEmail({ body: { email, password: 'Password123!', name: 'Test User' }, asResponse: false });
  await db.update(user).set({ role: 'platform_admin', emailVerified: true }).where(eq(user.email, email));
  const res = await auth.api.signInEmail({ body: { email, password: 'Password123!' }, asResponse: true });
  return res.headers.get('set-cookie') || '';
}

/** A match in play at table 1, locked by `device-1` under the referee name `Dušan`, with one game and a live row. */
async function fixture(db: TestDb) {
  await updateTournamentDetails(db, { refereePinHash: await hashPin('1234'), pinVersion: 1 }, ADMIN);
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
  const adminCookie = await signInAdmin(db, ADMIN);
  // `cookie` is passed explicitly: `null` sends no cookie at all (a default parameter would replace `undefined`).
  const takeover = (body: unknown, requestId: string, cookie: string | null = adminCookie) =>
    app.request(`/api/admin/matches/${id}/takeover`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-request-id': requestId, ...(cookie ? { Cookie: cookie } : {}) },
      body: JSON.stringify(body),
    });
  const tap = (body: unknown, requestId: string) =>
    app.request(`/api/referee/matches/${id}/tap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie: refereeCookie, 'x-request-id': requestId },
      body: JSON.stringify(body),
    });
  return { db, id, refereeCookie, adminCookie, takeover, tap };
}

async function matchRow(db: TestDb, id: string) {
  return (await db.select().from(matches).where(eq(matches.id, id)))[0];
}

describe('SCO-004 AC3: the admin can always take over, from the admin API only', () => {
  it('SCO-004 AC3: without an admin session the takeover is 401, and a referee cookie alone is refused too; nothing moves', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await fixture(db);
      const body = { version: 1, deviceId: 'device-admin' };
      expect((await f.takeover(body, 'rid-anon', null)).status).toBe(401);
      expect((await f.takeover(body, 'rid-referee', f.refereeCookie)).status).toBe(401);
      expect(await matchRow(f.db, f.id)).toMatchObject({ lockDeviceId: 'device-1', version: 1, refereeName: 'Dušan' });
      expect((await db.select().from(auditEntries)).filter((a) => a.what === 'match.takeover')).toHaveLength(0);
    } finally {
      await cleanup();
    }
  });

  it('SCO-004 AC3: the admin takes over a live lock at once with no confirmation and no typed name; the referee name is kept and the version goes up', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await fixture(db);
      const res = await f.takeover({ version: 1, deviceId: 'device-admin' }, 'rid-admin-ok');
      expect(res.status).toBe(200);
      expect(await matchRow(f.db, f.id)).toMatchObject({ lockDeviceId: 'device-admin', refereeName: 'Dušan', version: 2 });
    } finally {
      await cleanup();
    }
  });

  it('SCO-004 AC3 & PLT-001 AC2: a repeat with the same request id returns the first answer and moves the lock once', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await fixture(db);
      const body = { version: 1, deviceId: 'device-admin' };
      const first = await f.takeover(body, 'rid-admin-replay');
      expect(first.status).toBe(200);
      const firstText = await first.text();
      const again = await f.takeover(body, 'rid-admin-replay');
      expect(again.status).toBe(200);
      expect(await again.text()).toBe(firstText);
      expect(await matchRow(f.db, f.id)).toMatchObject({ lockDeviceId: 'device-admin', version: 2 });
      const audit = (await db.select().from(auditEntries)).filter((a) => a.what === 'match.takeover');
      expect(audit).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });

  it('SCO-004 AC3 & PLT-001 AC3: a stale version is 409 STALE_VERSION with the current state, and nothing changes', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await fixture(db);
      const res = await f.takeover({ version: 5, deviceId: 'device-admin' }, 'rid-admin-stale');
      expect(res.status).toBe(409);
      const body = await res.json();
      expect(body).toMatchObject({ code: 'STALE_VERSION', match: { id: f.id, version: 1 } });
      expect(JSON.stringify(body)).not.toMatch(/device-1|device-admin|Dušan/);
      expect(await matchRow(f.db, f.id)).toMatchObject({ lockDeviceId: 'device-1', version: 1 });
    } finally {
      await cleanup();
    }
  });

  it('SCO-004 AC3 & ADM-005: the audit entry names the admin, both devices and the version change, and no player names', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await fixture(db);
      expect((await f.takeover({ version: 1, deviceId: 'device-admin' }, 'rid-admin-audit')).status).toBe(200);
      const [entry] = (await db.select().from(auditEntries)).filter((a) => a.what === 'match.takeover');
      expect(entry.who).toBe(`admin: ${ADMIN}`);
      expect(entry.matchId).toBe(f.id);
      expect(entry.before).toMatchObject({ version: 1, lockDeviceId: 'device-1', lockExpired: false });
      expect(entry.after).toMatchObject({ version: 2, lockDeviceId: 'device-admin', by: 'admin' });
      expect(JSON.stringify(entry)).not.toMatch(/Horváth|Kováčová|Dušan/);
    } finally {
      await cleanup();
    }
  });

  it('SCO-004 AC3 & SCO-004 AC4: after the admin takeover the old device is refused on its next tap with the state, and the live score is unchanged', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await fixture(db);
      expect((await f.takeover({ version: 1, deviceId: 'device-admin' }, 'rid-admin-old')).status).toBe(200);
      const res = await f.tap({ version: 2, seq: 1, player: 'A', deviceId: 'device-1' }, 'rid-old-tap');
      expect(res.status).toBe(409);
      const body = await res.json();
      expect(body).toMatchObject({ code: 'MATCH_LOCKED', match: { version: 2 } });
      expect(JSON.stringify(body)).not.toMatch(/device-1|device-admin|Dušan/);
      const [live] = await db.select().from(liveMatchStates).where(eq(liveMatchStates.matchId, f.id));
      expect(live).toMatchObject({ pointsA: 0, lastTapSeq: 0 });
    } finally {
      await cleanup();
    }
  });
});
