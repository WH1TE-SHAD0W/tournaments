import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../lib/test-db.js';
import { idempotencyRequests } from '../../modules/idempotency/schema.js';
import { eq, lt } from 'drizzle-orm';

describe('PLT-001 AC2: Idempotency requests table and constraints', () => {
  it('PLT-001 AC2: should insert request id, route, status, response body, and created at', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const requestId = 'req-test-123';
      const route = '/api/test-mutation';
      const status = 200;
      const responseBody = JSON.stringify({ success: true });

      await db.insert(idempotencyRequests).values({
        requestId,
        route,
        status,
        responseBody,
      });

      const rows = await db.select().from(idempotencyRequests).where(eq(idempotencyRequests.requestId, requestId));
      expect(rows).toHaveLength(1);
      expect(rows[0].requestId).toBe(requestId);
      expect(rows[0].route).toBe(route);
      expect(rows[0].status).toBe(status);
      expect(rows[0].responseBody).toBe(responseBody);
      expect(rows[0].createdAt).toBeDefined();
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC2: should enforce primary key constraint on duplicate request id', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const requestId = 'req-duplicate-123';
      await db.insert(idempotencyRequests).values({
        requestId,
        route: '/api/test',
        status: 200,
        responseBody: '{"ok":true}',
      });

      await expect(
        db.insert(idempotencyRequests).values({
          requestId,
          route: '/api/test',
          status: 200,
          responseBody: '{"ok":true}',
        })
      ).rejects.toThrow();
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC2: should support pruning old rows after event', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const oldDate = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000); // 7 days ago
      await db.insert(idempotencyRequests).values({
        requestId: 'old-req-1',
        route: '/api/test',
        status: 200,
        responseBody: '{}',
        createdAt: oldDate,
      });

      await db.insert(idempotencyRequests).values({
        requestId: 'new-req-1',
        route: '/api/test',
        status: 200,
        responseBody: '{}',
      });

      // Prune requests older than 1 day
      const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
      await db.delete(idempotencyRequests).where(lt(idempotencyRequests.createdAt, oneDayAgo));

      const remaining = await db.select().from(idempotencyRequests);
      expect(remaining).toHaveLength(1);
      expect(remaining[0].requestId).toBe('new-req-1');
    } finally {
      await cleanup();
    }
  });
});
