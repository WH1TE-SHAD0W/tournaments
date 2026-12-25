import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { eq } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import { getOrCreateTournament, updateTournamentDetails } from '../../tournament/service.js';
import { createTournamentRoutes } from '../../tournament/routes.js';
import { idempotencyRequests } from '../../idempotency/schema.js';
import { answerLostAfterCommit, serverBackTenMinutesLater } from '../../idempotency/__tests__/lost-answer.js';
import { createPublicRegistrationRoutes, createRegistrationRoutes } from '../routes.js';
import { players } from '../schema.js';

const json = (id: string, body: unknown) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'x-request-id': id },
  body: JSON.stringify(body),
});

describe('PLT-001 AC2 (#758): registration and adding a player store their reply in their own transaction', () => {
  it('PLT-001 AC2: a public registration whose answer is lost after the commit is not registered again by a repeat ten minutes later', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      await new Hono()
        .route('/api/tournament', createTournamentRoutes(db))
        .request('/api/tournament', { ...json('req-758-open', { registrationAction: 'open' }), method: 'PATCH' });

      const app = registerErrorHandlers(new Hono().route('/api/register', createPublicRegistrationRoutes(answerLostAfterCommit(db))));
      const body = { name: 'Peter Malý', age: 30, sex: 'M', cfTurnstileToken: 'test-valid-turnstile-token' };

      const first = await app.request('/api/register', json('req-758-reg', body));
      expect(first.status).toBe(201);
      const firstBody = (await first.json()) as { player: { id: string; isDuplicate?: unknown }; personalToken: string };
      expect(firstBody.player).not.toHaveProperty('isDuplicate');

      // The reply committed with the player: final, not a claim the prune would remove.
      const [row] = await db.select().from(idempotencyRequests).where(eq(idempotencyRequests.requestId, 'req-758-reg'));
      expect(row.status).toBe(201);
      await serverBackTenMinutesLater(db);

      const repeat = await app.request('/api/register', json('req-758-reg', body));
      expect(repeat.status).toBe(201);
      expect(repeat.headers.get('X-Idempotent-Replay')).toBe('true');
      expect(await repeat.json()).toEqual(firstBody);
      expect(await db.select().from(players)).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC2: a player added by the admin whose answer is lost after the commit is not added again by a repeat ten minutes later', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const app = registerErrorHandlers(new Hono().route('/api/admin/players', createRegistrationRoutes(answerLostAfterCommit(db))));
      const body = { name: 'Eva Kráľová', age: 28, sex: 'F' };

      const first = await app.request('/api/admin/players', json('req-758-add', body));
      expect(first.status).toBe(201);
      const firstBody = await first.json();

      const [row] = await db.select().from(idempotencyRequests).where(eq(idempotencyRequests.requestId, 'req-758-add'));
      expect(row.status).toBe(201);
      await serverBackTenMinutesLater(db);

      const repeat = await app.request('/api/admin/players', json('req-758-add', body));
      expect(repeat.status).toBe(201);
      expect(repeat.headers.get('X-Idempotent-Replay')).toBe('true');
      // PRV-005 item 10 (#1632): the first answer without the personal link, which is stored nowhere.
      expect(await repeat.json()).toEqual({ ...(firstBody as object), personalToken: null });
      expect(await db.select().from(players)).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC2: a refused add (registration full) stores nothing in the transaction and keeps its 409 answer', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const app = registerErrorHandlers(new Hono().route('/api/admin/players', createRegistrationRoutes(db)));
      await updateTournamentDetails(db, { settings: JSON.stringify({ playerCap: 0 }) });

      const refused = await app.request('/api/admin/players', json('req-758-full', { name: 'Ján Novák', age: 30, sex: 'M' }));
      expect(refused.status).toBe(409);
      const repeat = await app.request('/api/admin/players', json('req-758-full', { name: 'Ján Novák', age: 30, sex: 'M' }));
      expect(repeat.status).toBe(409);
      expect(repeat.headers.get('X-Idempotent-Replay')).toBe('true');
      expect(await db.select().from(players)).toHaveLength(0);
    } finally {
      await cleanup();
    }
  });
});
