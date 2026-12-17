import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../lib/test-db.js';
import { createIdempotencyMiddleware, createIdempotencyService } from './service.js';
import { idempotencyRequests } from './schema.js';
import { Hono } from 'hono';

describe('PLT-001 AC2: Idempotency middleware and service', () => {
  it('PLT-001 AC2: should refuse requests with missing request id with 400', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const app = new Hono().use('/mutation/*', createIdempotencyMiddleware(db)).post('/mutation/test', (c) => c.json({ ok: true }));

      const res = await app.request('/mutation/test', { method: 'POST' });
      expect(res.status).toBe(400);
      const body = (await res.json()) as { code?: string };
      expect(body.code).toBe('VALIDATION_ERROR');
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC2: should refuse NUL request ids before writing a claim', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const app = new Hono().use('/mutation/*', createIdempotencyMiddleware(db)).post('/mutation/test', (c) => c.json({ ok: true }));

      const res = await app.request('/mutation/test?requestId=req%00id', { method: 'POST' });
      expect(res.status).toBe(400);
      expect(await db.select().from(idempotencyRequests)).toHaveLength(0);
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC2: should execute mutation on first request id and replay on repetition without re-running side effects', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      let counter = 0;
      const service = createIdempotencyService(db);

      const runMutation = async () => {
        counter++;
        return { status: 200, body: { counter, message: 'updated' } };
      };

      const reqId = 'req-idempotent-999';
      const route = '/api/players';

      // First call
      const first = await service.checkAndStore(reqId, route, runMutation);
      expect(first.replayed).toBe(false);
      expect(first.status).toBe(200);
      expect((first.body as { counter: number }).counter).toBe(1);
      expect(counter).toBe(1);

      // Repeated call with same request id
      const second = await service.checkAndStore(reqId, route, runMutation);
      expect(second.replayed).toBe(true);
      expect(second.status).toBe(200);
      expect((second.body as { counter: number }).counter).toBe(1);
      expect(counter).toBe(1); // Counter did not increment!
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC2: middleware should replay stored response when X-Request-Id is repeated', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      let sideEffectCount = 0;
      const app = new Hono().use('/mutation/*', createIdempotencyMiddleware(db)).post('/mutation/action', (c) => {
        sideEffectCount++;
        return c.json({ sideEffectCount });
      });

      const reqId = 'req-mw-123';

      // First request
      const res1 = await app.request('/mutation/action', {
        method: 'POST',
        headers: { 'x-request-id': reqId },
      });
      expect(res1.status).toBe(200);
      const body1 = (await res1.json()) as { sideEffectCount: number };
      expect(body1.sideEffectCount).toBe(1);

      // Second request with same X-Request-Id
      const res2 = await app.request('/mutation/action', {
        method: 'POST',
        headers: { 'x-request-id': reqId },
      });
      expect(res2.status).toBe(200);
      expect(res2.headers.get('X-Idempotent-Replay')).toBe('true');
      const body2 = (await res2.json()) as { sideEffectCount: number };
      expect(body2.sideEffectCount).toBe(1); // Replayed first response!
    } finally {
      await cleanup();
    }
  });
});
