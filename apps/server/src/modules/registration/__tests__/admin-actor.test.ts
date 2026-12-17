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
  await db.update(user).set({ role: 'admin', emailVerified: true }).where(eq(user.email, email));
  const res = await auth.api.signInEmail({ body: { email, password: 'Password123!' }, asResponse: true });
  return res.headers.get('set-cookie') || '';
}

describe('REG-007 AC3: admin routes write the signed-in admin as the audit actor', () => {
  it('REG-007 AC3: withdraw and edit name the signed-in admin, not the shared fallback address', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await db.insert(tournaments).values({ id: 'current', name: 'Slovenský pohár', date: '2026-12-29', venue: 'Bratislava', refereePinHash: 'test-hash-not-real' });
      const playerId = randomUUID();
      await db.insert(players).values({ id: playerId, name: 'Jozef Horváth', age: 40, sex: 'M', status: 'active', source: 'admin', personalTokenHash: 'test-token-not-real' });

      const app = createApp({ db });
      const email = 'admin-actor@example.test';
      const cookie = await signIn(db, email);
      expect(cookie).not.toBe('');

      const edit = await app.request(`/api/admin/players/${playerId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'rid-actor-edit', Cookie: cookie },
        body: JSON.stringify({ age: 41 }),
      });
      expect(edit.status).toBe(200);

      const withdraw = await app.request(`/api/admin/players/${playerId}/withdraw`, {
        method: 'POST',
        headers: { 'x-request-id': 'rid-actor-withdraw', Cookie: cookie },
      });
      expect(withdraw.status).toBe(200);

      const entries = await db.select().from(auditEntries).where(eq(auditEntries.playerId, playerId));
      const what = entries.map((e) => e.what);
      expect(what).toContain('player.edit');
      expect(what).toContain('player.withdraw');
      for (const entry of entries) {
        expect(entry.who).toBe(email);
      }
    } finally {
      await cleanup();
    }
  });
});
