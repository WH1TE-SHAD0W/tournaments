import { eq } from 'drizzle-orm';
import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../lib/test-db.js';
import { createApp } from '../../app.js';
import { createAuth } from '../auth/auth.js';
import { user } from '../auth/schema.js';
import { tournaments } from '../tournament/schema.js';
import { auditEntries } from '../audit/schema.js';
import { tables } from './schema.js';

type Db = Awaited<ReturnType<typeof createTestDatabase>>['db'];

async function signIn(db: Db, email: string, role: 'platform_admin' | 'organiser'): Promise<string> {
  const auth = createAuth(db);
  await auth.api.signUpEmail({ body: { email, password: 'Password123!', name: 'Test User' }, asResponse: false });
  await db.update(user).set({ role, emailVerified: true }).where(eq(user.email, email));
  const res = await auth.api.signInEmail({ body: { email, password: 'Password123!' }, asResponse: true });
  return res.headers.get('set-cookie') || '';
}

describe('TAB-001 & TAB-004: tables router is mounted under the admin API', () => {
  it('TAB-004 AC1: every tables endpoint answers 401 to a visitor and a referee, and an admin session reaches them', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await db.insert(tournaments).values({ id: 'current', name: 'Slovenský pohár', date: '2026-12-29', venue: 'Bratislava', refereePinHash: 'dummy-hash' });
      await db.insert(tables).values({ id: 'tbl-1', tournamentId: 'current', label: 'Stôl 1' });
      const app = createApp({ db });
      const refereeCookie = await signIn(db, 'referee@example.test', 'organiser');
      const adminCookie = await signIn(db, 'admin@example.test', 'platform_admin');
      expect(refereeCookie).not.toBe('');

      const calls: Array<{ method: string; path: string; body?: unknown }> = [
        { method: 'GET', path: '/api/admin/tables' },
        { method: 'POST', path: '/api/admin/tables', body: { label: 'Stôl 2' } },
        { method: 'PATCH', path: '/api/admin/tables/tbl-1', body: { label: 'Stôl A' } },
        { method: 'DELETE', path: '/api/admin/tables/tbl-1' },
        { method: 'POST', path: '/api/admin/tables/queue-changes', body: {} },
      ];
      const send = (c: (typeof calls)[number], cookie: string | undefined, rid: string) =>
        app.request(c.path, {
          method: c.method,
          headers: { 'Content-Type': 'application/json', 'x-request-id': rid, ...(cookie ? { Cookie: cookie } : {}) },
          body: c.body ? JSON.stringify(c.body) : undefined,
        });

      for (const [i, c] of calls.entries()) {
        expect((await send(c, undefined, `rid-anon-${i}`)).status).toBe(401);
        expect((await send(c, refereeCookie, `rid-ref-${i}`)).status).toBe(401);
      }
      // Nothing was changed by the refused calls, and the unmounted public path does not answer.
      expect((await db.select().from(tables)).map((t) => t.label)).toEqual(['Stôl 1']);
      expect((await app.request('/api/tables')).status).toBe(404);

      expect((await send(calls[0], adminCookie, 'rid-a0')).status).toBe(200);
      expect((await send(calls[1], adminCookie, 'rid-a1')).status).toBe(201);
      // The queue endpoint is reached and refuses the empty body with a code, not 401.
      expect((await send(calls[4], adminCookie, 'rid-a2')).status).toBe(400);
      const audit = (await db.select().from(auditEntries)).find((a) => a.what === 'table.create');
      expect(audit?.who).toBe('admin@example.test');
    } finally {
      await cleanup();
    }
  }, 60000);
});
