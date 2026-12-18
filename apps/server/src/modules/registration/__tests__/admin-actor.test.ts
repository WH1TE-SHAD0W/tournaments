import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { createAuth } from '../../auth/auth.js';
import { user } from '../../auth/schema.js';
import { tournaments } from '../../tournament/schema.js';
import { players } from '../schema.js';
import { auditEntries } from '../../audit/schema.js';

type Db = Awaited<ReturnType<typeof createTestDatabase>>['db'];

async function signIn(db: Db, email: string): Promise<string> {
  const auth = createAuth(db);
  await auth.api.signUpEmail({ body: { email, password: 'Password123!', name: 'Test Admin' }, asResponse: false });
  await db.update(user).set({ role: 'platform_admin', emailVerified: true }).where(eq(user.email, email));
  const res = await auth.api.signInEmail({ body: { email, password: 'Password123!' }, asResponse: true });
  return res.headers.get('set-cookie') || '';
}

describe('REG-007 AC3: admin routes write the signed-in admin as the audit actor', () => {
  it('REG-007 AC3: add, edit, accept, merge, import and withdraw name the signed-in admin, not the shared fallback address', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await db.insert(tournaments).values({ id: 'current', name: 'Slovenský pohár', date: '2026-12-29', venue: 'Bratislava', refereePinHash: 'test-hash-not-real' });
      const editId = randomUUID();
      const withdrawId = randomUUID();
      const pendingId = randomUUID();
      const keepId = randomUUID();
      const removeId = randomUUID();
      await db.insert(players).values([
        { tournamentId: 'current', id: editId, name: 'Jozef Horváth', age: 40, sex: 'M', status: 'active', source: 'admin', personalTokenHash: 'test-token-not-real' },
        { tournamentId: 'current', id: withdrawId, name: 'Mária Kováčová', age: 34, sex: 'F', status: 'active', source: 'admin', personalTokenHash: 'test-token-not-real' },
        { tournamentId: 'current', id: pendingId, name: 'Peter Novák', age: 29, sex: 'M', status: 'pending', source: 'qr', personalTokenHash: 'test-token-not-real' },
        { tournamentId: 'current', id: keepId, name: 'Lucia Szabová', age: 22, sex: 'F', status: 'active', source: 'admin', personalTokenHash: 'test-token-not-real' },
        { tournamentId: 'current', id: removeId, name: 'Lucia Szabová', age: 22, sex: 'F', status: 'active', source: 'qr', personalTokenHash: 'test-token-not-real' },
      ]);

      const app = createApp({ db });
      const email = 'admin-actor@example.test';
      const cookie = await signIn(db, email);
      expect(cookie).not.toBe('');
      const call = (method: string, path: string, body?: unknown) =>
        app.request(path, {
          method,
          headers: { 'Content-Type': 'application/json', 'x-request-id': randomUUID(), Cookie: cookie },
          body: body === undefined ? undefined : JSON.stringify(body),
        });

      expect((await call('POST', '/api/admin/players', { name: 'Martin Tóth', age: 30, sex: 'M' })).status).toBe(201);
      expect((await call('PATCH', `/api/admin/players/${editId}`, { age: 41 })).status).toBe(200);
      expect((await call('POST', `/api/admin/players/${pendingId}/accept`)).status).toBe(200);
      expect((await call('POST', '/api/admin/players/merge', { keepId, removeId })).status).toBe(200);
      expect((await call('POST', '/api/admin/players/import/execute', { content: 'Zuzana Balážová,27,F' })).status).toBe(201);
      expect((await call('POST', `/api/admin/players/${withdrawId}/withdraw`)).status).toBe(200);

      const entries = await db.select().from(auditEntries);
      const what = new Set(entries.map((e) => e.what));
      for (const action of ['player.add_admin', 'player.edit', 'player.accept', 'player.merge', 'player.import', 'player.withdraw']) {
        expect(what).toContain(action);
      }
      for (const entry of entries) {
        expect(entry.who).toBe(email);
      }
    } finally {
      await cleanup();
    }
  });
});
