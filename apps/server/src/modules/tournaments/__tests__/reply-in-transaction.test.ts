import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { eq } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import type { ConsoleEnv } from '../../../lib/admin-middleware.js';
import { user } from '../../auth/schema.js';
import { divisions } from '../../divisions/schema.js';
import { tournaments } from '../../tournament/schema.js';
import { idempotencyRequests } from '../../idempotency/schema.js';
import { answerLostAfterCommit, serverBackTenMinutesLater } from '../../idempotency/__tests__/lost-answer.js';
import { createTournamentsConsoleRoutes } from '../routes.js';

describe('PLT-001 AC2 (#758): creating a tournament stores its reply in its own transaction', () => {
  it('PLT-001 AC2: a tournament whose answer is lost after the commit is not created again by a repeat ten minutes later', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const id = randomUUID();
      const address = `organiser.${id.slice(0, 8)}@example.test`;
      const now = new Date();
      await db.insert(user).values({ id, name: 'Organizátor', email: address, emailVerified: true, role: 'organiser', approvalStatus: 'approved', createdAt: now, updatedAt: now });
      const app = registerErrorHandlers(
        new Hono<ConsoleEnv>()
          .use('*', async (c, next) => {
            c.set('user', { id, email: address, name: 'Organizátor', role: 'organiser', approvalStatus: 'approved' });
            await next();
          })
          .route('/api/admin/tournaments', createTournamentsConsoleRoutes(answerLostAfterCommit(db))),
      );
      const request = () =>
        app.request('/api/admin/tournaments', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-758-tournament' },
          body: JSON.stringify({ name: 'Vianočný turnaj', date: '2026-12-29', venue: 'Košice' }),
        });

      const first = await request();
      expect(first.status).toBe(201);
      const firstBody = await first.json();

      const [row] = await db.select().from(idempotencyRequests).where(eq(idempotencyRequests.requestId, 'req-758-tournament'));
      expect(row.status).toBe(201);
      await serverBackTenMinutesLater(db);

      const repeat = await request();
      expect(repeat.status).toBe(201);
      expect(repeat.headers.get('X-Idempotent-Replay')).toBe('true');
      expect(await repeat.json()).toEqual(firstBody);
      const owned = await db.select().from(tournaments).where(eq(tournaments.ownerId, id));
      expect(owned).toHaveLength(1);
      const created = await db.select().from(divisions).where(eq(divisions.tournamentId, owned[0]!.id));
      expect(created.length).toBeGreaterThan(0);
      const perDivisionName = new Set(created.map((d) => d.name));
      expect(perDivisionName.size).toBe(created.length); // the default divisions once, not twice
    } finally {
      await cleanup();
    }
  });
});
