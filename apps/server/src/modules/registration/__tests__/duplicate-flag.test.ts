import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { getOrCreateTournament } from '../../tournament/service.js';
import { Hono } from 'hono';
import { createTournamentRoutes } from '../../tournament/routes.js';
import { eq } from 'drizzle-orm';
import { createAuth } from '../../auth/auth.js';
import { user } from '../../auth/schema.js';
import { players } from '../schema.js';
import { addPlayerByHand, findPossibleDuplicates } from '../service.js';

describe('REG-004 AC1: possible duplicates are accepted but flagged', () => {
  it('REG-004 AC1: same name ignoring case and diacritics and same age is flagged, others are not', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const first = await addPlayerByHand(db, { name: 'Ján Novák', age: 30, sex: 'M' });
      expect(first.player.isDuplicate).toBe(false);

      const dup = await addPlayerByHand(db, { name: '  jan   NOVAK ', age: 30, sex: 'M' });
      expect(dup.player.isDuplicate).toBe(true);

      const otherAge = await addPlayerByHand(db, { name: 'Ján Novák', age: 31, sex: 'M' });
      expect(otherAge.player.isDuplicate).toBe(false);

      const otherName = await addPlayerByHand(db, { name: 'Jana Nováková', age: 30, sex: 'F' });
      expect(otherName.player.isDuplicate).toBe(false);

      // SQL wildcard characters are compared literally
      const wild = await addPlayerByHand(db, { name: 'J_n Novák', age: 30, sex: 'M' });
      expect(wild.player.isDuplicate).toBe(false);

      const ids = await findPossibleDuplicates(db, { name: 'JAN NOVAK', age: 30 });
      expect(ids).toHaveLength(2);
      expect(await db.select().from(players)).toHaveLength(5);

      // the SECOND registration is the one flagged, not the first
      const [firstRow] = await db.select().from(players).where(eq(players.id, first.player.id));
      expect(firstRow.isDuplicate).toBe(false);
      expect(ids).toContain(first.player.id);
      expect(ids).toContain(dup.player.id);
    } finally {
      await cleanup();
    }
  });

  it('REG-004 AC1: the public registration response does not reveal the flag', async () => {
    const oldDbUrl = process.env.DATABASE_URL;
    const { db, connectionString, cleanup } = await createTestDatabase();
    try {
      if (connectionString) process.env.DATABASE_URL = connectionString;
      await getOrCreateTournament(db);
      const app = createApp({ db });
      const mockAdminAuth = async (_c: unknown, next: () => Promise<Response | void>) => next();
      const admin = new Hono().route('/api/tournament', createTournamentRoutes(db, mockAdminAuth));
      const open = await admin.request('/api/tournament', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-open-dup' },
        body: JSON.stringify({ registrationAction: 'open' }),
      });
      const key = ((await open.json()) as { registrationKey?: string }).registrationKey;

      const register = async (id: string, name: string) =>
        app.request('/api/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-request-id': id, 'cf-connecting-ip': '198.51.100.7' },
          body: JSON.stringify({ name, age: 22, sex: 'F', t: key, cfTurnstileToken: 'test-valid-turnstile-token' }),
        });

      expect((await register('req-dup-1', 'Žofia Hrušková')).status).toBe(201);
      const res = await register('req-dup-2', 'zofia hruskova');
      expect(res.status).toBe(201);
      const text = await res.text();
      expect(text).not.toMatch(/duplicate/i);

      const rows = await db.select().from(players);
      expect(rows.filter((p) => p.isDuplicate)).toHaveLength(1);
    } finally {
      if (oldDbUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = oldDbUrl;
      await cleanup();
    }
  });

  it('REG-004 AC1: a withdrawn, pending or waitlisted match is still flagged', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      for (const [i, status] of (['withdrawn', 'pending', 'waitlist'] as const).entries()) {
        const age = 20 + i;
        const orig = await addPlayerByHand(db, { name: 'Peter Horváth', age, sex: 'M' });
        await db.update(players).set({ status }).where(eq(players.id, orig.player.id));
        const again = await addPlayerByHand(db, { name: 'peter horvath', age, sex: 'M' });
        expect(again.player.isDuplicate).toBe(true);
        const [row] = await db.select().from(players).where(eq(players.id, orig.player.id));
        expect(row.isDuplicate).toBe(false);
      }
    } finally {
      await cleanup();
    }
  });

  it('REG-004 AC1: four concurrent identical registrations flag exactly three (only the first stays unflagged)', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const results = await Promise.all(
        Array.from({ length: 4 }, () => addPlayerByHand(db, { name: 'Mária Kováčová', age: 40, sex: 'F' })),
      );
      expect(results.filter((r) => !r.player.isDuplicate)).toHaveLength(1);
      expect(results.filter((r) => r.player.isDuplicate)).toHaveLength(3);
    } finally {
      await cleanup();
    }
  });

  it('REG-004 AC1: an idempotent replay of a flagged public registration returns the same body without the flag or a new row', async () => {
    const oldDbUrl = process.env.DATABASE_URL;
    const { db, connectionString, cleanup } = await createTestDatabase();
    try {
      if (connectionString) process.env.DATABASE_URL = connectionString;
      await getOrCreateTournament(db);
      const app = createApp({ db });
      const mockAdminAuth = async (_c: unknown, next: () => Promise<Response | void>) => next();
      const admin = new Hono().route('/api/tournament', createTournamentRoutes(db, mockAdminAuth));
      const open = await admin.request('/api/tournament', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-open-replay' },
        body: JSON.stringify({ registrationAction: 'open' }),
      });
      const key = ((await open.json()) as { registrationKey?: string }).registrationKey;
      const register = (id: string) =>
        app.request('/api/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-request-id': id, 'cf-connecting-ip': '198.51.100.9' },
          body: JSON.stringify({ name: 'Ľubomír Štefánik', age: 33, sex: 'M', t: key, cfTurnstileToken: 'test-valid-turnstile-token' }),
        });
      await register('req-rp-1');
      const flagged = await register('req-rp-2');
      const body1 = await flagged.text();
      const replay = await register('req-rp-2');
      expect(replay.status).toBe(201);
      expect(await replay.text()).toBe(body1);
      expect(body1).not.toMatch(/duplicate/i);
      const rows = await db.select().from(players);
      expect(rows).toHaveLength(2);
      expect(rows.filter((p) => p.isDuplicate)).toHaveLength(1);
    } finally {
      if (oldDbUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = oldDbUrl;
      await cleanup();
    }
  });

  it('REG-004 AC1: admin add over HTTP keeps the flag in its response', async () => {
    const oldDbUrl = process.env.DATABASE_URL;
    const { db, connectionString, cleanup } = await createTestDatabase();
    try {
      process.env.DATABASE_URL = connectionString;
      const auth = createAuth(db);
      await auth.api.signUpEmail({
        body: { email: 'admin@example.test', password: 'Password123!', name: 'Admin User' },
        asResponse: false,
      });
      await db.update(user).set({ role: 'admin', emailVerified: true }).where(eq(user.email, 'admin@example.test'));
      const signIn = await auth.api.signInEmail({
        body: { email: 'admin@example.test', password: 'Password123!' },
        asResponse: true,
      });
      const cookie = signIn.headers.get('set-cookie') || '';
      const app = createApp({ db });
      const add = (id: string) =>
        app.request('/api/admin/players', {
          method: 'POST',
          headers: { Cookie: cookie, 'Content-Type': 'application/json', 'X-Request-Id': id },
          body: JSON.stringify({ name: 'Zuzana Horváthová', age: 28, sex: 'F' }),
        });
      const r1 = await add('req-adm-1');
      const r2 = await add('req-adm-2');
      expect(r1.status).toBe(201);
      expect(r2.status).toBe(201);
      expect(((await r1.json()) as { player: { isDuplicate: boolean } }).player.isDuplicate).toBe(false);
      expect(((await r2.json()) as { player: { isDuplicate: boolean } }).player.isDuplicate).toBe(true);
    } finally {
      if (oldDbUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = oldDbUrl;
      await cleanup();
    }
  });
});
