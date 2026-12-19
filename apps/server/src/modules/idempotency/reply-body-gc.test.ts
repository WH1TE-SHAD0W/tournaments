import { describe, it, expect } from 'vitest';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { createTestDatabase } from '../../lib/test-db.js';
import { createIdempotencyMiddleware } from './service.js';
import { registerErrorHandlers } from '../../lib/errors.js';
import { createApp } from '../../app.js';
import { idempotencyRequests } from './schema.js';
import { eq } from 'drizzle-orm';

/**
 * #1174: "Body is unusable: Body has already been read" in the scoring route tests (SCO-007 AC2,
 * SCO-003 AC2), seen only now and then in CI. The middleware stored the reply by reading
 * `c.res.clone()`. Node's fetch registers a cloned Response for clean-up, and Hono moves the
 * original's body into a new Response when a middleware sets a header after the answer exists (the
 * referee routes' `Cache-Control: no-store`). Once the original object was garbage-collected, the
 * clean-up cancelled that shared body, so a caller that read its answer after a garbage collection
 * (a test sending a second request first) found it already used. The tests force the garbage
 * collection, so the old code fails every time instead of now and then.
 */

/** Node's `gc()`, without starting the test process with --expose-gc. */
function forceGc(): () => void {
  setFlagsFromString('--expose-gc');
  return runInNewContext('gc') as () => void;
}

describe('#1174 PLT-001 AC2: a stored reply stays readable by the caller', () => {
  it('PLT-001 AC2: the answer of a mounted router behind the middleware can be read after a garbage collection', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const gc = forceGc();
      // Like the referee match routes: a middleware sets a header after the answer exists, and Hono then
      // moves the answer's body into a new Response.
      const router = registerErrorHandlers(
        new Hono()
          .use('*', async (c, next) => {
            await next();
            c.header('Cache-Control', 'no-store');
          })
          .use('*', createIdempotencyMiddleware(db))
          .post('/finish', (c) => c.json({ finish: { winner: 'A', sets: [3, 1] } })),
      );
      const app = registerErrorHandlers(new Hono().route('/api/referee', router));

      const send = () =>
        app.request('/api/referee/finish', { method: 'POST', headers: { 'x-request-id': randomUUID() } });

      // Like SCO-007 AC2: two answers are taken before either body is read.
      const first = await send();
      const second = await send();
      for (let i = 0; i < 5; i++) {
        gc();
        await new Promise((resolve) => setTimeout(resolve, 10));
      }

      expect(first.status).toBe(200);
      expect(await first.json()).toEqual({ finish: { winner: 'A', sets: [3, 1] } });
      expect(await second.json()).toEqual({ finish: { winner: 'A', sets: [3, 1] } });
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC2: the reply keeps its status and headers, and a repeat of the request id replays the same body', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const router = registerErrorHandlers(
        new Hono()
          .use('*', createIdempotencyMiddleware(db))
          .post('/thing', (c) => {
            c.header('X-Thing', 'yes');
            return c.json({ created: true }, 201);
          }),
      );
      const app = registerErrorHandlers(new Hono().route('/api', router));
      const requestId = randomUUID();
      const send = () => app.request('/api/thing', { method: 'POST', headers: { 'x-request-id': requestId } });

      const first = await send();
      expect(first.status).toBe(201);
      expect(first.headers.get('X-Thing')).toBe('yes');
      expect(first.headers.get('content-type')).toContain('application/json');
      expect(await first.json()).toEqual({ created: true });

      const repeat = await send();
      expect(repeat.headers.get('X-Idempotent-Replay')).toBe('true');
      expect(await repeat.json()).toEqual({ created: true });
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC2: a 204 answer behind the middleware stays bodiless and its reply is stored, not left pending', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const router = registerErrorHandlers(
        new Hono().use('*', createIdempotencyMiddleware(db)).post('/gone', (c) => c.body(null, 204)),
      );
      const app = registerErrorHandlers(new Hono().route('/api', router));
      const requestId = randomUUID();
      const send = () => app.request('/api/gone', { method: 'POST', headers: { 'x-request-id': requestId } });

      const first = await send();
      expect(first.status).toBe(204);
      // (The replay of a stored 204 is not covered here: no route answers 204 today.)
      expect(first.body).toBeNull();
      const [row] = await db.select().from(idempotencyRequests).where(eq(idempotencyRequests.requestId, requestId));
      expect(row?.status).toBe(204);
    } finally {
      await cleanup();
    }
  });

  it('ADM-001 AC1: the auth answer without a session (null) can be read after a garbage collection', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const gc = forceGc();
      const origin = 'http://localhost:3000';
      const app = createApp({ db, staticDir: '/nonexistent-static-dir', authSettings: { appOrigin: origin } });
      const res = await app.request(`${origin}/api/auth/get-session`);
      for (let i = 0; i < 5; i++) {
        gc();
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(res.status).toBe(200);
      expect(await res.json()).toBeNull();
    } finally {
      await cleanup();
    }
  });
});
