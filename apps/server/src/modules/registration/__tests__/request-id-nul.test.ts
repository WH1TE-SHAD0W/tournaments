import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { getOrCreateTournament } from '../../tournament/service.js';
import { createTournamentRoutes } from '../../tournament/routes.js';
import { players } from '../schema.js';

describe('PLT-001 AC2: a request id with a NUL byte is refused before the database sees it', () => {
  it('PLT-001 AC2: POST /api/register with requestId=%00 answers 400 and writes nothing', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const mockAdminAuth = async (_c: unknown, next: () => Promise<Response | void>) => next();
      const admin = new Hono().route('/api/tournament', createTournamentRoutes(db, mockAdminAuth));
      const opened = await admin.request('/api/tournament', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-open-nul' },
        body: JSON.stringify({ registrationAction: 'open' }),
      });
      const { registrationKey } = (await opened.json()) as { registrationKey?: string };

      const app = createApp({ db });
      const res = await app.request('/api/register?requestId=%00', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '198.51.100.77' },
        body: JSON.stringify({
          name: 'Kováčová Zuzana',
          age: 20,
          sex: 'F',
          t: registrationKey,
          cfTurnstileToken: 'test-valid-turnstile-token',
        }),
      });
      expect(res.status).toBe(400);
      expect(await db.select().from(players)).toHaveLength(0);
    } finally {
      await cleanup();
    }
  });
});
