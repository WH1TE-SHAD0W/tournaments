import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createRateLimitService, createRateLimitMiddleware } from '../service.js';
import { Hono } from 'hono';

describe('PLT-004 Rate limits (service & middleware)', () => {
  it('PLT-004 AC1 & AC2: should count rate limits in Postgres and answer 429 with retry after when limit is exceeded', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const service = createRateLimitService();
      const key = 'test-ip-1';
      const max = 2;
      const windowMs = 60000;

      // Request 1: allowed
      const r1 = await service.hit(db, key, max, windowMs);
      expect(r1.allowed).toBe(true);
      expect(r1.count).toBe(1);

      // Request 2: allowed
      const r2 = await service.hit(db, key, max, windowMs);
      expect(r2.allowed).toBe(true);
      expect(r2.count).toBe(2);

      // Request 3: exceeded (limit 2)
      const r3 = await service.hit(db, key, max, windowMs);
      expect(r3.allowed).toBe(false);
      expect(r3.count).toBe(3);
      expect(r3.retryAfterSeconds).toBeGreaterThan(0);
    } finally {
      await cleanup();
    }
  });

  it('PLT-004 AC2: rate limit middleware should return 429 and Retry-After header when rate limited', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const app = new Hono()
        .use('/register', createRateLimitMiddleware(db, { max: 1, windowMs: 60000 }))
        .post('/register', (c) => c.json({ ok: true }));

      // First request succeeds
      const res1 = await app.request('/register', {
        method: 'POST',
        headers: { 'cf-connecting-ip': '203.0.113.195' },
      });
      expect(res1.status).toBe(200);
      expect(res1.headers.get('X-RateLimit-Remaining')).toBe('0');

      // Second request rate limited (429)
      const res2 = await app.request('/register', {
        method: 'POST',
        headers: { 'cf-connecting-ip': '203.0.113.195' },
      });
      expect(res2.status).toBe(429);
      expect(res2.headers.get('Retry-After')).toBeDefined();
      const body = (await res2.json()) as { code: string; retryAfter: number };
      expect(body.code).toBe('RATE_LIMITED');
      expect(body.retryAfter).toBeGreaterThan(0);
    } finally {
      await cleanup();
    }
  });
});
