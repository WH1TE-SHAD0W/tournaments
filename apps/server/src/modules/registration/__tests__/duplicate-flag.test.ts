import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { getOrCreateTournament } from '../../tournament/service.js';
import { Hono } from 'hono';
import { createTournamentRoutes } from '../../tournament/routes.js';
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
});
