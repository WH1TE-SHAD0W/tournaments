import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../../app.js';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createAuth } from '../../auth/auth.js';
import { user } from '../../auth/schema.js';
import { getOrCreateTournament } from '../../tournament/service.js';
import { players } from '../schema.js';
import { registerPlayer } from '../service.js';

/** ADM-003 item 10 (#1714): the registration time is for the admin list only. Synthetic names (docs/05-slovak.md). */
describe('ADM-003 AC10: the registration time', () => {
  it('ADM-003 AC10, PRV-001: the admin list carries createdAt; no public answer does', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const tid = (await getOrCreateTournament(db)).id;
      const app = createApp({ db });
      const auth = createAuth(db);
      const credentials = { email: 'admin@example.test', password: `pw-${randomUUID()}` };
      await auth.api.signUpEmail({ body: { ...credentials, name: 'Test User' }, asResponse: false });
      await db.update(user).set({ role: 'platform_admin', emailVerified: true }).where(eq(user.email, credentials.email));
      const cookie = (await auth.api.signInEmail({ body: credentials, asResponse: true })).headers.get('set-cookie') || '';

      const { player, personalToken } = await registerPlayer(db, { name: 'Katarína Mlynárová', age: 22, sex: 'F' });
      await db.update(players).set({ createdAt: new Date('2026-11-03T06:07:08.009Z') }).where(eq(players.id, player.id));

      const admin = await app.request(`/api/admin/t/${tid}/players`, { headers: { Cookie: cookie } });
      expect(admin.status).toBe(200);
      expect(((await admin.json()) as { players: { createdAt: string }[] }).players[0]!.createdAt).toBe('2026-11-03T06:07:08.009Z');

      const base = `/api/public/t/${tid}`;
      for (const path of [`${base}/tournament`, `${base}/progress`, `${base}/tables`, `${base}/player?token=${personalToken}`, '/api/public/tournaments']) {
        const res = await app.request(path);
        expect(res.status, path).toBe(200);
        expect(await res.text(), path).not.toMatch(/2026-11-03|registeredAt|"createdAt"[^}]*06:07/);
      }
    } finally {
      await cleanup();
    }
  });
});
