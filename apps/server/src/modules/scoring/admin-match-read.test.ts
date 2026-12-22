import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { createTestDatabase } from '../../lib/test-db.js';
import { createAuth } from '../auth/auth.js';
import { user } from '../auth/schema.js';
import { addPlayers, seedBase, type Db } from '../playoffs/helpers.test-util.js';
import { games, matches } from './schema.js';

/**
 * ADM-006 (#427): `GET /api/admin/t/:tournamentId/matches/:id` gives the admin's match editor one match: its version,
 * status, best-of, players (id, full name and nickname), winner side and stored sets. Admin only; no age, sex or contact.
 */
async function adminCookie(db: Db): Promise<string> {
  const auth = createAuth(db);
  const email = 'organizator.a@example.test';
  const password = randomUUID(); // made for this run, never a literal
  await auth.api.signUpEmail({ body: { email, password, name: 'Test User' }, asResponse: false });
  await db.update(user).set({ role: 'platform_admin', emailVerified: true, approvalStatus: 'approved' }).where(eq(user.email, email));
  const res = await auth.api.signInEmail({ body: { email, password }, asResponse: true });
  return res.headers.get('set-cookie') || '';
}

describe('ADM-006 AC1: the editor reads the match it sets the result of', () => {
  it('ADM-006 AC1: an admin reads a match with its version, players, winner side and sets; no private fields', async () => {
    const t = await createTestDatabase();
    try {
      await seedBase(t.db, { stage: 'playoffs' });
      const p = await addPlayers(t.db, ['a', 'b']);
      const id = randomUUID();
      await t.db.insert(matches).values({ id, divisionId: 'd1', round: 1, stage: 'playoff', playerAId: p.a, playerBId: p.b, status: 'completed', winnerId: p.b, bestOf: 5, version: 4 });
      const at = new Date('2026-12-29T12:00:00Z');
      await t.db.insert(games).values([
        { id: randomUUID(), matchId: id, index: 2, pointsA: 9, pointsB: 11, startedAt: at, endedAt: at },
        { id: randomUUID(), matchId: id, index: 1, pointsA: 11, pointsB: 13, startedAt: at, endedAt: at },
      ]);
      const app = createApp({ db: t.db });
      const cookie = await adminCookie(t.db);

      const res = await app.request(`/api/admin/t/current/matches/${id}`, { headers: { cookie } });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { match: Record<string, unknown> };
      expect(body.match).toEqual({
        id, version: 4, stage: 'playoff', status: 'completed', bestOf: 5,
        playerA: { id: p.a, name: expect.any(String), nickname: null }, playerB: { id: p.b, name: expect.any(String), nickname: null },
        winner: 'B', sets: [{ pointsA: 11, pointsB: 13 }, { pointsA: 9, pointsB: 11 }],
      });
      expect(JSON.stringify(body)).not.toMatch(/"(age|sex|phone|email)"/);

      expect((await app.request(`/api/admin/t/current/matches/${id}`)).status).toBe(401);
      expect((await app.request(`/api/admin/t/current/matches/${randomUUID()}`, { headers: { cookie } })).status).toBe(404);
    } finally {
      await t.cleanup();
    }
  });
});
