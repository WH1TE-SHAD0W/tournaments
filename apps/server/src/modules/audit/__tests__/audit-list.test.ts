import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { createAuth } from '../../auth/auth.js';
import { user } from '../../auth/schema.js';
import { auditEntries } from '../schema.js';

type Db = Awaited<ReturnType<typeof createTestDatabase>>['db'];

async function signIn(db: Db, email: string, role: 'platform_admin' | 'organiser'): Promise<string> {
  const auth = createAuth(db);
  await auth.api.signUpEmail({ body: { email, password: 'Password123!', name: 'Test User' }, asResponse: false });
  await db.update(user).set({ role, emailVerified: true }).where(eq(user.email, email));
  const res = await auth.api.signInEmail({ body: { email, password: 'Password123!' }, asResponse: true });
  return res.headers.get('set-cookie') || '';
}

interface ListBody {
  entries: Array<{ id: string; what: string; matchId: string | null; playerId: string | null; createdAt: string }>;
  total: number;
  limit: number;
  offset: number;
}

describe('ADM-005 AC2: audit log list', () => {
  it('ADM-005 AC2: refuses a missing or non-admin session through the real app', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const app = createApp({ db });
      expect((await app.request('/api/admin/audit')).status).toBe(401);
      const cookie = await signIn(db, 'referee@example.test', 'organiser');
      expect(cookie).not.toBe('');
      const res = await app.request('/api/admin/audit', { headers: { Cookie: cookie } });
      expect(res.status).toBe(401);
    } finally {
      await cleanup();
    }
  });

  it('ADM-005 AC2: lists newest first, pages stably across equal timestamps, and filters by match, player and kind', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const app = createApp({ db });
      const cookie = await signIn(db, 'admin@example.test', 'platform_admin');
      const matchId = randomUUID();
      const playerId = randomUUID();
      const same = new Date('2026-12-29T10:00:00Z');
      await db.insert(auditEntries).values([
        { who: 'admin@example.test', what: 'old', createdAt: new Date('2026-12-29T09:00:00Z') },
        ...Array.from({ length: 5 }, () => ({ who: 'referee: Ján Novák', what: 'score_change', matchId, createdAt: same })),
        { who: 'admin@example.test', what: 'player.update', playerId, createdAt: new Date('2026-12-29T11:00:00Z') },
      ]);
      const get = async (qs: string) => {
        const res = await app.request(`/api/admin/audit${qs}`, { headers: { Cookie: cookie } });
        return { status: res.status, body: (await res.json()) as ListBody };
      };

      const all = await get('');
      expect(all.status).toBe(200);
      expect(all.body.total).toBe(7);
      expect(all.body.entries.map((e) => e.what)[0]).toBe('player.update');
      expect(all.body.entries.map((e) => e.what).at(-1)).toBe('old');

      const pages = [await get('?limit=3&offset=0'), await get('?limit=3&offset=3'), await get('?limit=3&offset=6')];
      const ids = pages.flatMap((p) => p.body.entries.map((e) => e.id));
      expect(ids).toEqual(all.body.entries.map((e) => e.id));
      expect(new Set(ids).size).toBe(7);

      const byMatch = await get(`?matchId=${matchId}`);
      expect(byMatch.body.total).toBe(5);
      expect(byMatch.body.entries.every((e) => e.matchId === matchId)).toBe(true);
      const byPlayer = await get(`?playerId=${playerId}`);
      expect(byPlayer.body.entries.map((e) => e.what)).toEqual(['player.update']);
      const byKind = await get('?kind=score_change');
      expect(byKind.body.total).toBe(5);
    } finally {
      await cleanup();
    }
  });

  it('ADM-005 AC2: rejects invalid query values with 400', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const app = createApp({ db });
      const cookie = await signIn(db, 'admin@example.test', 'platform_admin');
      for (const qs of ['?matchId=not-a-uuid', '?limit=0', '?limit=1000', '?offset=-1']) {
        const res = await app.request(`/api/admin/audit${qs}`, { headers: { Cookie: cookie } });
        expect(res.status).toBe(400);
      }
    } finally {
      await cleanup();
    }
  });
});
