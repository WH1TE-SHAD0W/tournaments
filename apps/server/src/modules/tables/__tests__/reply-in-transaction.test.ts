import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { eq } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import { getOrCreateTournament } from '../../tournament/service.js';
import { idempotencyRequests } from '../../idempotency/schema.js';
import { answerLostAfterCommit, serverBackTenMinutesLater } from '../../idempotency/__tests__/lost-answer.js';
import { createTablesRoutes } from '../routes.js';
import { tables } from '../schema.js';

const post = (id: string, body: unknown) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'x-request-id': id },
  body: JSON.stringify(body),
});

describe('PLT-001 AC2 (#758): creating a table stores its reply in its own transaction', () => {
  it('PLT-001 AC2: a table whose answer is lost after the commit is not created again by a repeat ten minutes later', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const app = registerErrorHandlers(new Hono().route('/api/admin/tables', createTablesRoutes(answerLostAfterCommit(db))));

      const first = await app.request('/api/admin/tables', post('req-758-table', { label: 'Stôl 1' }));
      expect(first.status).toBe(201);
      const firstBody = await first.json();

      const [row] = await db.select().from(idempotencyRequests).where(eq(idempotencyRequests.requestId, 'req-758-table'));
      expect(row.status).toBe(201);
      await serverBackTenMinutesLater(db);

      const repeat = await app.request('/api/admin/tables', post('req-758-table', { label: 'Stôl 1' }));
      expect(repeat.status).toBe(201);
      expect(repeat.headers.get('X-Idempotent-Replay')).toBe('true');
      expect(await repeat.json()).toEqual(firstBody);
      expect(await db.select().from(tables)).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });
});
