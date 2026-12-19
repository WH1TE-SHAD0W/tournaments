import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { createTestDatabase } from '../../lib/test-db.js';
import { createIdempotencyMiddleware, createReplayMiddleware } from './service.js';

// #1190: a stored 204 (or 304) was replayed with `c.json(body, status)`, which gives a bodiless
// status a body: the Response constructor throws and the repeat answered 500.
describe('PLT-001 AC2: a replayed bodiless reply keeps no body (#1190)', () => {
  it('PLT-001 AC2: the idempotency middleware replays a stored 204 as a 204 with no body', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      let runs = 0;
      const app = new Hono().use('/mutation/*', createIdempotencyMiddleware(db)).post('/mutation/clear', (c) => {
        runs += 1;
        return c.body(null, 204);
      });
      const send = () => app.request('/mutation/clear', { method: 'POST', headers: { 'x-request-id': 'req-204-a' } });

      const first = await send();
      expect(first.status).toBe(204);

      const repeat = await send();
      expect(repeat.status).toBe(204);
      expect(repeat.headers.get('X-Idempotent-Replay')).toBe('true');
      expect(repeat.body).toBeNull();
      expect(await repeat.text()).toBe('');
      expect(runs).toBe(1);
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC2: the replay-first middleware answers a stored 204 as a 204 with no body', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      let runs = 0;
      const app = new Hono()
        .use('/mutation/*', createReplayMiddleware(db), createIdempotencyMiddleware(db))
        .post('/mutation/clear', (c) => {
          runs += 1;
          return c.body(null, 204);
        });
      const send = () => app.request('/mutation/clear', { method: 'POST', headers: { 'x-request-id': 'req-204-b' } });

      expect((await send()).status).toBe(204);
      const repeat = await send();
      expect(repeat.status).toBe(204);
      expect(repeat.headers.get('X-Idempotent-Replay')).toBe('true');
      expect(repeat.body).toBeNull();
      expect(runs).toBe(1);
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC2: a stored 304 is replayed as a 304 with no body', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const app = new Hono().use('/mutation/*', createIdempotencyMiddleware(db)).post('/mutation/same', (c) => c.body(null, 304));
      const send = () => app.request('/mutation/same', { method: 'POST', headers: { 'x-request-id': 'req-304' } });

      expect((await send()).status).toBe(304);
      const repeat = await send();
      expect(repeat.status).toBe(304);
      expect(repeat.headers.get('X-Idempotent-Replay')).toBe('true');
      expect(repeat.body).toBeNull();
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC2: the replay-first middleware answers a stored 304 as a 304 with no body', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const app = new Hono()
        .use('/mutation/*', createReplayMiddleware(db), createIdempotencyMiddleware(db))
        .post('/mutation/same', (c) => c.body(null, 304));
      const send = () => app.request('/mutation/same', { method: 'POST', headers: { 'x-request-id': 'req-304-b' } });

      expect((await send()).status).toBe(304);
      const repeat = await send();
      expect(repeat.status).toBe(304);
      expect(repeat.headers.get('X-Idempotent-Replay')).toBe('true');
      expect(repeat.body).toBeNull();
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC2: a replayed 200 still carries its JSON body', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const app = new Hono().use('/mutation/*', createIdempotencyMiddleware(db)).post('/mutation/ok', (c) => c.json({ ok: true }));
      const send = () => app.request('/mutation/ok', { method: 'POST', headers: { 'x-request-id': 'req-200' } });

      await send();
      const repeat = await send();
      expect(repeat.status).toBe(200);
      expect(repeat.headers.get('X-Idempotent-Replay')).toBe('true');
      expect(await repeat.json()).toEqual({ ok: true });
    } finally {
      await cleanup();
    }
  });
});
