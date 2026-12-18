import { theTournamentId } from '../../../lib/test-tournament.js';
import { eq } from 'drizzle-orm';
import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { createAuth } from '../../auth/auth.js';
import { user } from '../../auth/schema.js';
import { auditEntries } from '../../audit/schema.js';
import { getOrCreateTournament, hashPin, updateTournamentDetails } from '../service.js';
import { tournaments } from '../schema.js';

type Db = Awaited<ReturnType<typeof createTestDatabase>>['db'];

// Synthetic accounts only (example.test addresses, a made-up password and PIN).
async function signInAdmin(db: Db, email: string): Promise<string> {
  const auth = createAuth(db);
  await auth.api.signUpEmail({ body: { email, password: 'Password123!', name: 'Test User' }, asResponse: false });
  await db.update(user).set({ role: 'platform_admin', emailVerified: true }).where(eq(user.email, email));
  const res = await auth.api.signInEmail({ body: { email, password: 'Password123!' }, asResponse: true });
  return res.headers.get('set-cookie') || '';
}

const patch = (body: unknown, rid: string, cookie?: string) => ({
  method: 'PATCH',
  headers: { 'Content-Type': 'application/json', 'x-request-id': rid, ...(cookie ? { Cookie: cookie } : {}) },
  body: JSON.stringify(body),
});

describe('ADM-002 AC1: the tournament router is mounted under the admin API only', () => {
  it('ADM-002 AC1: the details answer 401 to a visitor and to a referee signed in with the PIN, 200 to an admin, and the audit names the admin', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await updateTournamentDetails(db, { refereePinHash: await hashPin('1234'), pinVersion: 1 }, 'admin@example.test');
      const app = createApp({ db });
      // The real referee session: the PIN route sets the signed `referee_session` cookie.
      const signin = await app.request('/api/referee/signin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: '1234' }),
      });
      const refereeCookie = signin.headers.get('set-cookie')?.split(';')[0] ?? '';
      expect(refereeCookie).toMatch(/^referee_session=/);
      const adminCookie = await signInAdmin(db, 'admin@example.test');
      expect(adminCookie).not.toBe('');

      const before = await getOrCreateTournament(db);
      const updatesBefore = (await db.select().from(auditEntries)).filter((a) => a.what === 'tournament.update').length;
      expect((await app.request('/api/admin/tournament')).status).toBe(401);
      expect((await app.request('/api/admin/tournament', { headers: { Cookie: refereeCookie } })).status).toBe(401);
      expect((await app.request('/api/admin/tournament', patch({ venue: 'Trnava' }, 'rid-anon-patch'))).status).toBe(401);
      expect((await app.request('/api/admin/tournament', patch({ venue: 'Trnava' }, 'rid-ref-patch', refereeCookie))).status).toBe(401);
      // The refused requests changed nothing.
      const after = await getOrCreateTournament(db);
      expect({ name: after.name, venue: after.venue, date: after.date }).toEqual({ name: before.name, venue: before.venue, date: before.date });
      expect((await db.select().from(auditEntries)).filter((a) => a.what === 'tournament.update')).toHaveLength(updatesBefore);

      expect((await app.request('/api/admin/tournament', { headers: { Cookie: adminCookie } })).status).toBe(200);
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
      const first = await signInAdmin(db, 'admin-one@example.test');
      const second = await signInAdmin(db, 'admin-two@example.test');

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
      await db.update(tournaments).set({ status: 'Running' }).where(eq(tournaments.id, theTournamentId));
      const app = createApp({ db });
      const first = await signInAdmin(db, 'admin-three@example.test');
      const second = await signInAdmin(db, 'admin-four@example.test');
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
