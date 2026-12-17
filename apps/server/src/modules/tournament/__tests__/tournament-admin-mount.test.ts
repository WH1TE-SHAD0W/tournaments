import { eq } from 'drizzle-orm';
import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { createAuth } from '../../auth/auth.js';
import { user } from '../../auth/schema.js';
import { auditEntries } from '../../audit/schema.js';
import { getOrCreateTournament } from '../service.js';
import { tournaments } from '../schema.js';

type Db = Awaited<ReturnType<typeof createTestDatabase>>['db'];

// Synthetic accounts only (example.test addresses, a made-up password).
async function signIn(db: Db, email: string, role: 'admin' | 'referee'): Promise<string> {
  const auth = createAuth(db);
  await auth.api.signUpEmail({ body: { email, password: 'Password123!', name: 'Test User' }, asResponse: false });
  await db.update(user).set({ role, emailVerified: true }).where(eq(user.email, email));
  const res = await auth.api.signInEmail({ body: { email, password: 'Password123!' }, asResponse: true });
  return res.headers.get('set-cookie') || '';
}

const patch = (body: unknown, rid: string, cookie?: string) => ({
  method: 'PATCH',
  headers: { 'Content-Type': 'application/json', 'x-request-id': rid, ...(cookie ? { Cookie: cookie } : {}) },
  body: JSON.stringify(body),
});

describe('ADM-002 AC1: the tournament router is mounted under the admin API only', () => {
  it('ADM-002 AC1: the details answer 401 to a visitor and to a referee, 200 to an admin, and the audit names the admin', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const app = createApp({ db });
      const refereeCookie = await signIn(db, 'referee@example.test', 'referee');
      const adminCookie = await signIn(db, 'admin@example.test', 'admin');
      expect(refereeCookie).not.toBe('');

      expect((await app.request('/api/admin/tournament')).status).toBe(401);
      expect((await app.request('/api/admin/tournament', { headers: { Cookie: refereeCookie } })).status).toBe(401);
      expect((await app.request('/api/admin/tournament/start', { method: 'POST', headers: { 'x-request-id': 'rid-anon-start' } })).status).toBe(401);
      // A refused request changes nothing.
      expect((await getOrCreateTournament(db)).name).toBe('Rally — Slovenský pohár');
      expect((await db.select().from(auditEntries)).filter((a) => a.what === 'tournament.update')).toHaveLength(0);

      const read = await app.request('/api/admin/tournament', { headers: { Cookie: adminCookie } });
      expect(read.status).toBe(200);
      expect((await app.request('/api/admin/tournament', patch({ venue: 'Trnava' }, 'rid-admin-1', adminCookie))).status).toBe(200);
      const audit = (await db.select().from(auditEntries)).find((a) => a.what === 'tournament.update');
      expect(audit?.who).toBe('admin@example.test');
    } finally {
      await cleanup();
    }
  }, 60000);

  it('ADM-002 AC2: two admins start the tournament at once: one succeeds, the other is refused, and one audit entry is written', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const app = createApp({ db });
      const first = await signIn(db, 'admin-one@example.test', 'admin');
      const second = await signIn(db, 'admin-two@example.test', 'admin');

      const start = (cookie: string, rid: string) =>
        app.request('/api/admin/tournament/start', { method: 'POST', headers: { 'x-request-id': rid, Cookie: cookie } });
      const [a, b] = await Promise.all([start(first, 'rid-start-one'), start(second, 'rid-start-two')]);
      expect([a.status, b.status].sort()).toEqual([200, 400]);

      expect((await getOrCreateTournament(db)).status).toBe('Running');
      const starts = (await db.select().from(auditEntries)).filter((e) => e.what === 'tournament.start');
      expect(starts).toHaveLength(1);
    } finally {
      await cleanup();
    }
  }, 60000);

  it('ADM-002 AC2: two admins complete the tournament at once: one succeeds, and one audit entry is written', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      await db.update(tournaments).set({ status: 'Running' }).where(eq(tournaments.id, 'current'));
      const app = createApp({ db });
      const first = await signIn(db, 'admin-three@example.test', 'admin');
      const second = await signIn(db, 'admin-four@example.test', 'admin');
      const complete = (cookie: string, rid: string) =>
        app.request('/api/admin/tournament/complete', { method: 'POST', headers: { 'x-request-id': rid, Cookie: cookie } });
      const [a, b] = await Promise.all([complete(first, 'rid-done-one'), complete(second, 'rid-done-two')]);
      expect([a.status, b.status].sort()).toEqual([200, 400]);
      const completes = (await db.select().from(auditEntries)).filter((e) => e.what === 'tournament.complete');
      expect(completes).toHaveLength(1);
    } finally {
      await cleanup();
    }
  }, 60000);
});
