import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { createTestDatabase } from '../../lib/test-db.js';
import { createApp } from '../../app.js';
import { getOrCreateTournament } from '../tournament/service.js';
import { createTournamentRoutes } from '../tournament/routes.js';
import { tournaments } from '../tournament/schema.js';
import { idempotencyRequests } from './schema.js';
import { createIdempotencyMiddleware, createIdempotencyService, pruneIdempotency } from './service.js';
import { decryptReply, ENCRYPTED_PREFIX, encryptReply } from './crypto.js';

const SECRET_A = 'test-secret-not-real-aaaaaaaaaaaaaaaaaaaa';
const SECRET_B = 'test-secret-not-real-bbbbbbbbbbbbbbbbbbbb';

let savedSecret: string | undefined;
beforeEach(() => {
  savedSecret = process.env.BETTER_AUTH_SECRET;
  process.env.BETTER_AUTH_SECRET = SECRET_A;
});
afterEach(() => {
  if (savedSecret === undefined) delete process.env.BETTER_AUTH_SECRET;
  else process.env.BETTER_AUTH_SECRET = savedSecret;
});

async function rawTable(db: Awaited<ReturnType<typeof createTestDatabase>>['db']): Promise<string> {
  return JSON.stringify(await db.select().from(idempotencyRequests));
}

describe('PLT-001 AC2: stored replies are encrypted, answer one route, and expire', () => {
  it('PLT-001 AC2 & PRV-005: after a registration no column holds the token, name, email or phone, and a repeat returns the same reply', async () => {
    const t = await createTestDatabase();
    const oldDbUrl = process.env.DATABASE_URL;
    try {
      process.env.DATABASE_URL = t.connectionString;
      await getOrCreateTournament(t.db);
      await t.db.update(tournaments).set({ settings: JSON.stringify({ phoneEnabled: true, emailEnabled: true }) });
      const open = new Hono().route('/api/tournament', createTournamentRoutes(t.db, async (_c, next) => next()));
      const opened = (await (
        await open.request('/api/tournament', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-open-705' },
          body: JSON.stringify({ registrationAction: 'open' }),
        })
      ).json()) as { registrationKey: string };

      const app = createApp({ db: t.db });
      const send = () =>
        app.request('/api/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-705-register' },
          body: JSON.stringify({
            name: 'Zuzana Horváthová',
            age: 28,
            sex: 'F',
            email: 'zuzana.horvathova@example.test',
            phone: '+421 900 123 456',
            t: opened.registrationKey,
            cfTurnstileToken: 'test-valid-turnstile-token',
          }),
        });
      const first = await send();
      expect(first.status, JSON.stringify(await first.clone().json())).toBe(201);
      const firstBody = (await first.json()) as { personalToken: string };
      expect(firstBody.personalToken).toMatch(/^[0-9a-f]{32}$/);

      const raw = await rawTable(t.db);
      for (const secret of [firstBody.personalToken, 'Zuzana', 'Horváth', 'zuzana.horvathova', '900 123 456']) {
        expect(raw).not.toContain(secret);
      }
      const [row] = await t.db.select().from(idempotencyRequests).where(eq(idempotencyRequests.requestId, 'req-705-register'));
      expect(row.responseBody.startsWith(ENCRYPTED_PREFIX)).toBe(true);

      const repeat = await send();
      expect(repeat.status).toBe(201);
      expect(repeat.headers.get('X-Idempotent-Replay')).toBe('true');
      expect(await repeat.json()).toEqual(firstBody);
    } finally {
      if (oldDbUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = oldDbUrl;
      await t.cleanup();
    }
  }, 60_000);

  it('PLT-001 AC2: a reply stored by checkAndStore is encrypted too and replays', async () => {
    const t = await createTestDatabase();
    try {
      const service = createIdempotencyService(t.db);
      let runs = 0;
      const run = async () => ({ status: 200, body: { runs: ++runs, link: 'test-token-not-real' } });
      const first = await service.checkAndStore('req-svc-705', '/x', run);
      const again = await service.checkAndStore('req-svc-705', '/x', run);
      expect(first.replayed).toBe(false);
      expect(again).toMatchObject({ replayed: true, body: { runs: 1 } });
      expect(await rawTable(t.db)).not.toContain('test-token-not-real');
    } finally {
      await t.cleanup();
    }
  });

  it('PLT-001 AC2: a reply is answered only on the route that stored it, and the mutation is not run again', async () => {
    const t = await createTestDatabase();
    try {
      let runs = 0;
      const app = new Hono()
        .use('*', createIdempotencyMiddleware(t.db))
        .post('/a', (c) => c.json({ runs: ++runs }))
        .post('/b', (c) => c.json({ runs: ++runs }));
      const headers = { 'x-request-id': 'req-route-705' };
      expect((await app.request('/a', { method: 'POST', headers })).status).toBe(200);
      const other = await app.request('/b', { method: 'POST', headers });
      expect(other.status).toBe(409);
      expect(await other.json()).toEqual({ code: 'CONFLICT' });
      expect(runs).toBe(1);
    } finally {
      await t.cleanup();
    }
  });

  it('PLT-001 AC2: after the server secret changes a repeat gets 409 CONFLICT and the mutation is not run again; a reply cannot be moved to another request id', async () => {
    const t = await createTestDatabase();
    try {
      let runs = 0;
      const app = new Hono().use('*', createIdempotencyMiddleware(t.db)).post('/a', (c) => c.json({ runs: ++runs }));
      const send = (id: string) => app.request('/a', { method: 'POST', headers: { 'x-request-id': id } });
      expect((await send('req-secret-705')).status).toBe(200);

      // The same ciphertext under another request id cannot be opened (request id is authenticated data).
      const [row] = await t.db.select().from(idempotencyRequests).where(eq(idempotencyRequests.requestId, 'req-secret-705'));
      expect(decryptReply('req-other-705', row.responseBody)).toBeNull();
      expect(decryptReply('req-secret-705', row.responseBody)).not.toBeNull();

      process.env.BETTER_AUTH_SECRET = SECRET_B;
      const repeat = await send('req-secret-705');
      expect(repeat.status).toBe(409);
      expect(await repeat.json()).toEqual({ code: 'CONFLICT' });
      expect(runs).toBe(1);
    } finally {
      await t.cleanup();
    }
  });

  it('PLT-001 AC2: a row written before encryption is still replayed and is encrypted in place', async () => {
    const t = await createTestDatabase();
    try {
      await t.db.insert(idempotencyRequests).values({
        requestId: 'req-legacy-705',
        route: '/a',
        status: 200,
        responseBody: '{"personalToken":"test-token-not-real"}',
      });
      let runs = 0;
      const app = new Hono().use('*', createIdempotencyMiddleware(t.db)).post('/a', (c) => c.json({ runs: ++runs }));
      const res = await app.request('/a', { method: 'POST', headers: { 'x-request-id': 'req-legacy-705' } });
      expect(await res.json()).toEqual({ personalToken: 'test-token-not-real' });
      expect(runs).toBe(0);
      expect(await rawTable(t.db)).not.toContain('test-token-not-real');
    } finally {
      await t.cleanup();
    }
  });

  it('PLT-001 AC2: a repeat that arrives while the first request still runs waits and gets the first answer', async () => {
    const t = await createTestDatabase();
    try {
      let runs = 0;
      let release!: () => void;
      let started!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      const running = new Promise<void>((r) => (started = r));
      const app = new Hono().use('*', createIdempotencyMiddleware(t.db)).post('/slow', async (c) => {
        runs += 1;
        started();
        await gate;
        return c.json({ runs });
      });
      const send = () => app.request('/slow', { method: 'POST', headers: { 'x-request-id': 'req-race-705' } });
      const first = send();
      await running;
      // The first request has claimed the id; nothing is stored yet.
      const second = send();
      await new Promise((r) => setTimeout(r, 300)); // the repeat is waiting, not running
      expect(runs).toBe(1);
      release();
      const [a, b] = await Promise.all([first, second]);
      expect(await a.json()).toEqual({ runs: 1 });
      expect(await b.json()).toEqual({ runs: 1 });
      expect(b.headers.get('X-Idempotent-Replay')).toBe('true');
      expect(runs).toBe(1);
    } finally {
      await t.cleanup();
    }
  });

  it('PLT-001 AC2: a failed (5xx) first request releases the id so that a retry runs', async () => {
    const t = await createTestDatabase();
    try {
      let runs = 0;
      const app = new Hono().use('*', createIdempotencyMiddleware(t.db)).post('/a', (c) => {
        runs += 1;
        return runs === 1 ? c.json({ code: 'INTERNAL_ERROR' }, 500) : c.json({ runs });
      });
      const send = () => app.request('/a', { method: 'POST', headers: { 'x-request-id': 'req-fail-705' } });
      expect((await send()).status).toBe(500);
      const retry = await send();
      expect(retry.status).toBe(200);
      expect(runs).toBe(2);
    } finally {
      await t.cleanup();
    }
  });

  it('PLT-001 AC2: entries older than 48 hours are removed, fresh ones and running ones stay', async () => {
    const t = await createTestDatabase();
    try {
      const now = new Date('2026-12-20T12:00:00Z');
      const ago = (ms: number) => new Date(now.getTime() - ms);
      const H = 60 * 60 * 1000;
      const base = { route: '/a', status: 200, responseBody: encryptReply('x', '{}') };
      await t.db.insert(idempotencyRequests).values([
        { ...base, requestId: 'old', createdAt: ago(49 * H) },
        { ...base, requestId: 'fresh', createdAt: ago(47 * H) },
        { ...base, requestId: 'running', status: 0, responseBody: '', createdAt: ago(2 * 60 * 1000) },
        { ...base, requestId: 'stuck', status: 0, responseBody: '', createdAt: ago(11 * 60 * 1000) },
        { ...base, requestId: 'old-running-looking', status: 0, responseBody: '', createdAt: ago(60 * H) },
      ]);
      await pruneIdempotency(t.db, now);
      const left = (await t.db.select().from(idempotencyRequests)).map((r) => r.requestId).sort();
      expect(left).toEqual(['fresh', 'running']);
    } finally {
      await t.cleanup();
    }
  });
});
