import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { createAuth } from '../../auth/auth.js';
import { user } from '../../auth/schema.js';
import { tournaments } from '../../tournament/schema.js';
import { players } from '../../registration/schema.js';
import { divisions } from '../schema.js';

type Db = Awaited<ReturnType<typeof createTestDatabase>>['db'];

async function signIn(db: Db, email: string, role: 'platform_admin' | 'organiser'): Promise<string> {
  const auth = createAuth(db);
  await auth.api.signUpEmail({ body: { email, password: 'Password123!', name: 'Test User' }, asResponse: false });
  await db.update(user).set({ role, emailVerified: true }).where(eq(user.email, email));
  const res = await auth.api.signInEmail({ body: { email, password: 'Password123!' }, asResponse: true });
  return res.headers.get('set-cookie') || '';
}

describe('DIV-006 AC2: divisions router is mounted under the admin API', () => {
  it('DIV-006 AC2: every divisions endpoint answers 401 without an admin session and works with one', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await db.insert(tournaments).values({ id: 'current', name: 'Slovenský pohár', date: '2026-12-29', venue: 'Bratislava', refereePinHash: 'dummy-hash' });
      await db.insert(divisions).values({ id: 'div-a', tournamentId: 'current', name: 'div-a', groupSize: 4 });
      const playerId = randomUUID();
      await db.insert(players).values({ tournamentId: 'current', id: playerId, name: 'Ján Novák', age: 25, sex: 'male', divisionId: 'div-a', status: 'active', source: 'admin', personalTokenHash: 'h1' });

      const app = createApp({ db });
      const refereeCookie = await signIn(db, 'referee@example.test', 'organiser');
      const adminCookie = await signIn(db, 'admin@example.test', 'platform_admin');
      expect(refereeCookie).not.toBe('');

      // Every route of the divisions router.
      const calls: Array<{ method: string; path: string; body?: unknown }> = [
        { method: 'GET', path: '/api/admin/divisions' },
        { method: 'POST', path: '/api/admin/divisions', body: {} },
        { method: 'PATCH', path: '/api/admin/divisions/div-a', body: {} },
        { method: 'DELETE', path: '/api/admin/divisions/div-a' },
        { method: 'POST', path: '/api/admin/divisions/merge', body: {} },
        { method: 'POST', path: '/api/admin/divisions/move-players', body: {} },
        { method: 'POST', path: '/api/admin/divisions/split', body: {} },
        { method: 'GET', path: '/api/admin/divisions/suggestion' },
        { method: 'POST', path: '/api/admin/divisions/suggestion/accept', body: {} },
        { method: 'GET', path: '/api/admin/divisions/div-a/group-sizes' },
        { method: 'POST', path: '/api/admin/divisions/div-a/draw', body: {} },
        { method: 'POST', path: '/api/admin/divisions/div-a/lock', body: {} },
        { method: 'POST', path: '/api/admin/divisions/div-a/start', body: {} },
        { method: 'PATCH', path: '/api/admin/divisions/div-a/stage', body: { stage: 'started' } },
        { method: 'POST', path: '/api/admin/divisions/swap', body: {} },
        { method: 'POST', path: '/api/admin/divisions/move', body: {} },
        { method: 'POST', path: '/api/admin/divisions/div-a/place-player', body: { playerId, groupNumber: 1 } },
        { method: 'POST', path: '/api/admin/divisions/div-a/pin-player', body: { playerId, pinned: true } },
        { method: 'POST', path: '/api/admin/divisions/div-a/pin-group', body: { groupId: 'x', pinned: true } },
      ];
      const placeIndex = calls.findIndex((c) => c.path.endsWith('/place-player'));
      const pinIndex = calls.findIndex((c) => c.path.endsWith('/pin-player'));
      const pinGroupIndex = calls.findIndex((c) => c.path.endsWith('/pin-group'));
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
      // The public (unmounted) path must not answer either.
      expect((await app.request('/api/divisions')).status).toBe(404);

      expect((await send(calls[0], adminCookie, 'rid-a0')).status).toBe(200);
      expect((await send(calls[placeIndex], adminCookie, 'rid-a1')).status).toBe(200);
      const { auditEntries } = await import('../../audit/schema.js');
      expect((await db.select().from(auditEntries)).find((a) => a.what === 'division.place_player')?.who).toBe('admin@example.test');
      expect((await send(calls[pinIndex], adminCookie, 'rid-a2')).status).toBe(200);
      // Unknown group: the endpoint is reached and refuses with a code, not 401.
      expect((await send(calls[pinGroupIndex], adminCookie, 'rid-a3')).status).toBe(404);
    } finally {
      await cleanup();
    }
  });
});
