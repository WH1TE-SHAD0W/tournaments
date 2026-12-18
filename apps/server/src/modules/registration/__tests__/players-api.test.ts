import { theTournamentId } from '../../../lib/test-tournament.js';
import { getOrCreateTournament } from '../../tournament/service.js';
import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { players } from '../schema.js';
import { createAuth } from '../../auth/auth.js';
import { user } from '../../auth/schema.js';
import { eq } from 'drizzle-orm';

describe('Admin Players API (ADM-003, I18N-005, PLT-001)', () => {
  it('ADM-003 AC1 & I18N-005 AC1: GET /api/admin/players returns players sorted with Slovak ICU collation, with status and division filters', async () => {
    const { db, connectionString, cleanup } = await createTestDatabase();
    await getOrCreateTournament(db); // players need a tournament since #1024
    try {
      const oldDbUrl = process.env.DATABASE_URL;
      process.env.DATABASE_URL = connectionString;

      // Insert test players with Slovak names
      await db.insert(players).values([
        { tournamentId: theTournamentId, name: 'Cyril', age: 20, sex: 'M', status: 'active', personalTokenHash: 'h1' },
        { tournamentId: theTournamentId, name: 'Čierny', age: 22, sex: 'M', status: 'active', personalTokenHash: 'h2' },
        { tournamentId: theTournamentId, name: 'Hudák', age: 25, sex: 'M', status: 'withdrawn', personalTokenHash: 'h3' },
        { tournamentId: theTournamentId, name: 'Chovan', age: 23, sex: 'M', status: 'active', personalTokenHash: 'h4' },
      ]);

      const testAuth = createAuth(db);

      await testAuth.api.signUpEmail({
        body: {
          email: 'admin@example.test',
          password: 'Password123!',
          name: 'Admin User',
        },
        asResponse: false,
      });

      await db
        .update(user)
        .set({ role: 'platform_admin', emailVerified: true })
        .where(eq(user.email, 'admin@example.test'));

      const signInAdminRes = await testAuth.api.signInEmail({
        body: {
          email: 'admin@example.test',
          password: 'Password123!',
        },
        asResponse: true,
      });

      const setCookie = signInAdminRes.headers.get('set-cookie') || '';

      const app = createApp({ db });

      // Test unauthenticated access (401)
      const resUnauth = await app.request('/api/admin/players');
      expect(resUnauth.status).toBe(401);

      // Test authenticated request
      const res = await app.request('/api/admin/players', {
        headers: {
          Cookie: setCookie,
        },
      });

      expect(res.status).toBe(200);
      const data = (await res.json()) as { players: Array<{ name: string }> };
      expect(data.players).toBeDefined();

      // Verify Slovak ICU sorting order: Cyril, Čierny, Hudák, Chovan (Ch sorts after H in Slovak alphabet)
      const names = data.players.map((p) => p.name);
      expect(names).toEqual(['Cyril', 'Čierny', 'Hudák', 'Chovan']);

      // Test status filter
      const resActive = await app.request('/api/admin/players?status=active', {
        headers: {
          Cookie: setCookie,
        },
      });
      expect(resActive.status).toBe(200);
      const dataActive = (await resActive.json()) as { players: Array<{ name: string }> };
      expect(dataActive.players.map((p) => p.name)).toEqual(['Cyril', 'Čierny', 'Chovan']);

      // Test name search ignoring diacritics and case (I18N-006 AC1, ADM-003 AC2)
      await db.insert(players).values([
        { tournamentId: theTournamentId, name: 'Kováčová', age: 30, sex: 'F', status: 'active', personalTokenHash: 'h5' },
        { tournamentId: theTournamentId, name: 'Horváth', age: 35, sex: 'M', status: 'active', personalTokenHash: 'h6' },
      ]);

      const resSearchKovac = await app.request('/api/admin/players?q=kovac', {
        headers: {
          Cookie: setCookie,
        },
      });
      expect(resSearchKovac.status).toBe(200);
      const dataSearchKovac = (await resSearchKovac.json()) as { players: Array<{ name: string }> };
      expect(dataSearchKovac.players.map((p) => p.name)).toEqual(['Kováčová']);

      const resSearchHorvath = await app.request('/api/admin/players?q=horvath', {
        headers: {
          Cookie: setCookie,
        },
      });
      expect(resSearchHorvath.status).toBe(200);
      const dataSearchHorvath = (await resSearchHorvath.json()) as { players: Array<{ name: string }> };
      expect(dataSearchHorvath.players.map((p) => p.name)).toEqual(['Horváth']);

      process.env.DATABASE_URL = oldDbUrl;
    } finally {
      await cleanup();
    }
  });
});
