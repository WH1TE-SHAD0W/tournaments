import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { createTestDatabase } from '../../lib/test-db.js';
import { createApp } from '../../app.js';
import { getOrCreateTournament } from '../tournament/service.js';
import { createTournamentRoutes } from '../tournament/routes.js';
import { tournaments } from '../tournament/schema.js';
import { idempotencyRequests } from './schema.js';
import { createIdempotencyMiddleware, createIdempotencyService, openStoredReply, pruneIdempotency, startIdempotencyPruning } from './service.js';
import { createLogger } from '../../lib/logger.js';
import { registerErrorHandlers } from '../../lib/errors.js';
import { decryptReply, ENCRYPTED_PREFIX, encryptReply, replyAad } from './crypto.js';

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
      expect(decryptReply(replyAad('req-other-705', row.route, row.status), row.responseBody)).toBeNull();
      expect(decryptReply(replyAad('req-secret-705', '/other', row.status), row.responseBody)).toBeNull(); // route is authenticated
      expect(decryptReply(replyAad('req-secret-705', row.route, 201), row.responseBody)).toBeNull(); // status too
      expect(decryptReply(replyAad('req-secret-705', row.route, row.status), row.responseBody)).not.toBeNull();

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
      const base = { route: 'POST /a', status: 200, responseBody: encryptReply(replyAad('x', '/a', 200), '{}') };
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

  it('PLT-001 AC2: the same path with another method is another route and is not replayed', async () => {
    const t = await createTestDatabase();
    try {
      let runs = 0;
      const app = new Hono()
        .use('*', createIdempotencyMiddleware(t.db))
        .patch('/x', (c) => c.json({ runs: ++runs }))
        .delete('/x', (c) => c.json({ runs: ++runs }));
      const headers = { 'x-request-id': 'req-method-705' };
      expect((await app.request('/x', { method: 'PATCH', headers })).status).toBe(200);
      const other = await app.request('/x', { method: 'DELETE', headers });
      expect(other.status).toBe(409);
      expect(await other.json()).toEqual({ code: 'CONFLICT' });
      expect(runs).toBe(1);
    } finally {
      await t.cleanup();
    }
  });

  it('PLT-001 AC2: checkAndStore behind the middleware runs the mutation once and stores its reply through the transaction', async () => {
    const t = await createTestDatabase();
    try {
      let runs = 0;
      const app = new Hono().use('*', createIdempotencyMiddleware(t.db)).post('/tx', async (c) => {
        const service = c.get('idempotencyService' as never) as ReturnType<typeof createIdempotencyService>;
        const result = await t.db.transaction(async (tx) =>
          service.checkAndStore('req-commit-705', 'POST /tx', async () => ({ status: 201, body: { runs: ++runs } }), tx as never),
        );
        return c.json(result.body as object, result.status as 201);
      });
      const send = () => app.request('/tx', { method: 'POST', headers: { 'x-request-id': 'req-commit-705' } });
      const first = await send();
      expect(first.status).toBe(201);
      expect(await first.json()).toEqual({ runs: 1 });
      const repeat = await send();
      expect(repeat.status).toBe(201);
      expect(repeat.headers.get('X-Idempotent-Replay')).toBe('true');
      expect(await repeat.json()).toEqual({ runs: 1 });
      expect(runs).toBe(1);
    } finally {
      await t.cleanup();
    }
  });

  it('PLT-001 AC2: when the transaction behind the middleware rolls back, the claim is released and a retry runs the mutation again', async () => {
    const t = await createTestDatabase();
    try {
      let runs = 0;
      const app = new Hono().use('*', createIdempotencyMiddleware(t.db)).post('/tx', async (c) => {
        const service = c.get('idempotencyService' as never) as ReturnType<typeof createIdempotencyService>;
        try {
          const result = await t.db.transaction(async (tx) => {
            const r = await service.checkAndStore('req-rollback-705', 'POST /tx', async () => ({ status: 201, body: { runs: ++runs } }), tx as never);
            if (runs === 1) throw new Error('rolled back');
            return r;
          });
          return c.json(result.body as object, result.status as 201);
        } catch {
          return c.json({ code: 'INTERNAL_ERROR' }, 500);
        }
      });
      const send = () => app.request('/tx', { method: 'POST', headers: { 'x-request-id': 'req-rollback-705' } });
      expect((await send()).status).toBe(500);
      expect(await t.db.select().from(idempotencyRequests)).toHaveLength(0);
      const retry = await send();
      expect(retry.status).toBe(201);
      expect(runs).toBe(2);
    } finally {
      await t.cleanup();
    }
  });

  it('PLT-001 AC2: checkAndStore without the middleware: two repeats at the same time run the mutation once', async () => {
    const t = await createTestDatabase();
    try {
      const service = createIdempotencyService(t.db);
      let runs = 0;
      const run = async () => {
        runs += 1;
        await new Promise((r) => setTimeout(r, 150));
        return { status: 200, body: { runs } };
      };
      const [a, b, c] = await Promise.all([1, 2, 3].map(() => service.checkAndStore('req-conc-705', 'POST /c', run)));
      expect([a.body, b.body, c.body]).toEqual([{ runs: 1 }, { runs: 1 }, { runs: 1 }]);
      expect([a, b, c].filter((r) => r.replayed)).toHaveLength(2);
      expect(runs).toBe(1);
    } finally {
      await t.cleanup();
    }
  });

  it('PLT-001 AC2: a reply that cannot be saved after a 2xx keeps the claim, so a repeat is told "in progress" and the mutation does not run again', async () => {
    const t = await createTestDatabase();
    try {
      // Make saving fail: a trigger refuses the update that stores the reply.
      await t.db.execute(sql`CREATE FUNCTION refuse_reply_update() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'save refused'; END; $$ LANGUAGE plpgsql`);
      await t.db.execute(sql`CREATE TRIGGER refuse_reply BEFORE UPDATE ON idempotency_requests FOR EACH ROW EXECUTE FUNCTION refuse_reply_update()`);
      let runs = 0;
      const app = new Hono().use('*', createIdempotencyMiddleware(t.db, { waitMs: 300 })).post('/a', (c) => c.json({ runs: ++runs }));
      const send = () => app.request('/a', { method: 'POST', headers: { 'x-request-id': 'req-save-705' } });
      expect((await send()).status).toBe(200);
      const [row] = await t.db.select().from(idempotencyRequests).where(eq(idempotencyRequests.requestId, 'req-save-705'));
      expect(row.status).toBe(0); // the claim is still there
      const repeat = await send();
      expect(repeat.status).toBe(409);
      expect(await repeat.json()).toEqual({ code: 'REQUEST_IN_PROGRESS' });
      expect(repeat.headers.get('Retry-After')).toBe('1');
      expect(runs).toBe(1);
    } finally {
      await t.cleanup();
    }
  }, 30_000);

  it('PLT-001 AC2: when the first request fails with a 5xx and several wait, exactly one of them runs and the others get its answer', async () => {
    const t = await createTestDatabase();
    try {
      let runs = 0;
      const app = new Hono().use('*', createIdempotencyMiddleware(t.db)).post('/a', async (c) => {
        runs += 1;
        if (runs === 1) {
          await new Promise((r) => setTimeout(r, 300));
          return c.json({ code: 'INTERNAL_ERROR' }, 500);
        }
        return c.json({ runs });
      });
      const send = () => app.request('/a', { method: 'POST', headers: { 'x-request-id': 'req-5xx-705' } });
      const first = send();
      await new Promise((r) => setTimeout(r, 50));
      const waiting = [send(), send(), send()];
      expect((await first).status).toBe(500);
      const answers = await Promise.all(waiting);
      expect(answers.map((r) => r.status)).toEqual([200, 200, 200]);
      expect(await Promise.all(answers.map((r) => r.json()))).toEqual([{ runs: 2 }, { runs: 2 }, { runs: 2 }]);
      expect(runs).toBe(2);
    } finally {
      await t.cleanup();
    }
  }, 30_000);

  it('PLT-001 AC2: old replies are also removed without traffic, by the timer', async () => {
    const t = await createTestDatabase();
    try {
      const old = new Date(Date.now() - 49 * 60 * 60 * 1000);
      await t.db.insert(idempotencyRequests).values({ requestId: 'old-timer', route: 'POST /a', status: 200, responseBody: encryptReply(replyAad('old-timer', 'POST /a', 200), '{}'), createdAt: old });
      const timer = startIdempotencyPruning(t.db, { firstAfterMs: 20, everyMs: 60_000 });
      try {
        const end = Date.now() + 5000;
        while ((await t.db.select().from(idempotencyRequests)).length > 0 && Date.now() < end) {
          await new Promise((r) => setTimeout(r, 20));
        }
        expect(await t.db.select().from(idempotencyRequests)).toHaveLength(0);
      } finally {
        timer.stop();
      }
    } finally {
      await t.cleanup();
    }
  });

  it('PLT-001 AC2: behind the middleware checkAndStore refuses to run without the route\'s transaction', async () => {
    const t = await createTestDatabase();
    try {
      let runs = 0;
      const app = new Hono().use('*', createIdempotencyMiddleware(t.db)).post('/n', async (c) => {
        const service = c.get('idempotencyService' as never) as ReturnType<typeof createIdempotencyService>;
        try {
          await service.checkAndStore('req-notx-705', 'POST /n', async () => ({ status: 200, body: { runs: ++runs } }));
          return c.json({ ok: true });
        } catch {
          return c.json({ code: 'INTERNAL_ERROR' }, 500);
        }
      });
      const res = await app.request('/n', { method: 'POST', headers: { 'x-request-id': 'req-notx-705' } });
      expect(res.status).toBe(500);
      expect(runs).toBe(0); // the mutation did not run
      expect(await t.db.select().from(idempotencyRequests)).toHaveLength(0); // and the claim was released
    } finally {
      await t.cleanup();
    }
  });

  it('PLT-001 AC2: checkAndStore does not store a 5xx answer, so the id can be retried', async () => {
    const t = await createTestDatabase();
    try {
      const service = createIdempotencyService(t.db);
      let runs = 0;
      const run = async () => ({ status: ++runs === 1 ? 503 : 200, body: { runs } });
      expect((await service.checkAndStore('req-5xx-svc', 'POST /s', run)).status).toBe(503);
      expect(await t.db.select().from(idempotencyRequests)).toHaveLength(0);
      const again = await service.checkAndStore('req-5xx-svc', 'POST /s', run);
      expect(again).toMatchObject({ status: 200, replayed: false });
      expect(runs).toBe(2);
    } finally {
      await t.cleanup();
    }
  });

  it('PLT-001 AC2: REQUEST_IN_PROGRESS thrown by checkAndStore is a 409 with Retry-After', async () => {
    const t = await createTestDatabase();
    try {
      await t.db.insert(idempotencyRequests).values({ requestId: 'req-busy-705', route: 'POST /s', status: 0, responseBody: '' });
      const service = createIdempotencyService(t.db, { waitMs: 100 });
      const app = new Hono().post('/s', async (c) => {
        const r = await service.checkAndStore('req-busy-705', 'POST /s', async () => ({ status: 200, body: {} }));
        return c.json(r.body as object);
      });
      registerErrorHandlers(app);
      const res = await app.request('/s', { method: 'POST' });
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ code: 'REQUEST_IN_PROGRESS' });
      expect(res.headers.get('Retry-After')).toBe('1');
    } finally {
      await t.cleanup();
    }
  });

  it('PLT-001 AC2: a claim (status 0) is never opened as a reply', async () => {
    const t = await createTestDatabase();
    try {
      const row = { requestId: 'req-pending-705', route: 'POST /a', status: 0, responseBody: '', createdAt: new Date() };
      expect(await openStoredReply(t.db, row, 'POST /a')).toEqual({ kind: 'pending' });
    } finally {
      await t.cleanup();
    }
  });

  it('PLT-001 AC2: a failed prune logs the Postgres error code from the wrapped error, and nothing else', async () => {
    const t = await createTestDatabase();
    await t.db.execute(sql`ALTER TABLE idempotency_requests RENAME TO idempotency_moved`); // the prune now fails
    try {
      const lines: string[] = [];
      const timer = startIdempotencyPruning(t.db, { firstAfterMs: 10, everyMs: 60_000, logger: createLogger((l) => lines.push(l)) });
      const end = Date.now() + 5000;
      while (lines.length === 0 && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
      timer.stop();
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain('42P01');
      expect(lines[0]).not.toContain('idempotency_requests');
    } finally {
      await t.cleanup();
    }
  });
});
