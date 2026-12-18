import { describe, it, expect } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { createAuth } from '../../auth/auth.js';
import { user } from '../../auth/schema.js';
import { getOrCreateTournament } from '../../tournament/service.js';
import { players } from '../schema.js';
import { addPlayerByHand } from '../service.js';

type Pair = { reason: string; a: { id: string; name: string }; b: { id: string; name: string } };

describe('REG-004 AC2: the admin sees flagged pairs', () => {
  it('REG-004 AC2: lists each pair once, computed from current data, ordered by Slovak collation, with no secrets; 401 without a session', async () => {
    const oldDbUrl = process.env.DATABASE_URL;
    const { db, connectionString, cleanup } = await createTestDatabase();
    try {
      process.env.DATABASE_URL = connectionString;
      await getOrCreateTournament(db);
      const auth = createAuth(db);
      await auth.api.signUpEmail({
        body: { email: 'admin@example.test', password: 'Password123!', name: 'Admin User' },
        asResponse: false,
      });
      await db.update(user).set({ role: 'platform_admin', emailVerified: true }).where(eq(user.email, 'admin@example.test'));
      const signIn = await auth.api.signInEmail({
        body: { email: 'admin@example.test', password: 'Password123!' },
        asResponse: true,
      });
      const cookie = signIn.headers.get('set-cookie') || '';
      expect(cookie).not.toBe('');
      const app = createApp({ db });

      expect((await app.request('/api/admin/players/duplicates')).status).toBe(401);

      // Three identical players -> three pairs; a Slovak-collation-first pair; a non-duplicate.
      const t1 = await addPlayerByHand(db, { name: 'Čaba Horváth', age: 30, sex: 'M' });
      const t2 = await addPlayerByHand(db, { name: 'caba horvath', age: 30, sex: 'M' });
      const t3 = await addPlayerByHand(db, { name: ' Čaba  Horváth ', age: 30, sex: 'M' });
      const c1 = await addPlayerByHand(db, { name: 'Cyril Kováč', age: 41, sex: 'M' });
      const c2 = await addPlayerByHand(db, { name: 'Cyril Kovac', age: 41, sex: 'M' });
      await addPlayerByHand(db, { name: 'Cyril Kováč', age: 42, sex: 'M' });

      const res = await app.request('/api/admin/players/duplicates', { headers: { Cookie: cookie } });
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(text).not.toMatch(/token|hash|phone|email/i);
      const { pairs } = JSON.parse(text) as { pairs: Pair[] };

      expect(pairs).toHaveLength(4);
      expect(pairs.every((p) => p.reason === 'same_name_and_age')).toBe(true);
      // Slovak collation: "Cyril" sorts before "Čaba"
      // Ordered by the name of the earlier registration under Slovak collation:
      // "caba horvath" < "Cyril Kováč" < "Čaba Horváth" (č sorts after c), then by registration order.
      expect(pairs.map((p) => [p.a.id, p.b.id])).toEqual([
        [t2.player.id, t3.player.id],
        [c1.player.id, c2.player.id],
        [t1.player.id, t2.player.id],
        [t1.player.id, t3.player.id],
      ]);

      // Stale flags do not matter: editing an age removes the pair, the stored flag stays as it was.
      await db.update(players).set({ age: 55 }).where(eq(players.id, c2.player.id));
      const res2 = await app.request('/api/admin/players/duplicates', { headers: { Cookie: cookie } });
      const after = ((await res2.json()) as { pairs: Pair[] }).pairs;
      expect(after).toHaveLength(3);
      const [row] = await db.select().from(players).where(eq(players.id, c2.player.id));
      expect(row.isDuplicate).toBe(true);

      // a flag set by hand without a matching partner is not listed
      await db.update(players).set({ isDuplicate: true }).where(eq(players.id, c1.player.id));
      const res3 = await app.request('/api/admin/players/duplicates', { headers: { Cookie: cookie } });
      expect(((await res3.json()) as { pairs: Pair[] }).pairs).toHaveLength(3);
    } finally {
      if (oldDbUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = oldDbUrl;
      await cleanup();
    }
  });
});
