import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import type { Db } from './db.js';
import { Gate, createDeviceLimiter } from './device-limit.js';
import { createTestDatabase } from './test-db.js';

describe('Gate', () => {
  it('ADM-001 AC1: permits are handed out in order, a full queue is refused and a long wait gives up', async () => {
    const gate = new Gate(1, 1);
    expect(await gate.acquire(100)).toBe(true);
    const first = gate.acquire(1000);
    expect(await gate.acquire(1000)).toBe(false); // the queue holds one
    gate.release();
    expect(await first).toBe(true);
    expect(await gate.acquire(50)).toBe(false); // timed out, and its place is given back
    expect(gate.waiting).toBe(0);
    gate.release();
    expect(await gate.acquire(10)).toBe(true);
  });
});

describe('Device limiter queue for tries without a device cookie (ADM-001 AC1, SCO-001 AC3)', () => {
  let db: Db;
  let cleanup: () => Promise<void>;

  beforeAll(async () => {
    ({ db, cleanup } = await createTestDatabase());
  });
  afterAll(async () => {
    await cleanup();
  });

  // A stand-in for a sign-in route: the "password" is right when the body says so.
  function build(extra: Partial<Parameters<typeof createDeviceLimiter>[0]> = {}) {
    const limiter = createDeviceLimiter({
      db,
      scope: 'test',
      secret: 'test-secret-not-real-0123456789abcdef',
      clientAddress: (c) => c.req.header('x-forwarded-for') ?? '10.0.0.1',
      max: 3,
      windowMs: 60_000,
      slowDownMs: 200,
      ...extra,
    });
    const app = new Hono();
    app.post('/in', async (c) => {
      const attempt = await limiter.begin(c, 'account');
      if (attempt.busy) {
        c.header('Retry-After', String(attempt.busy.retryAfterSeconds));
        return c.json({ code: 'SERVER_BUSY' }, 503);
      }
      if (attempt.refused) {
        return c.json({ code: 'RATE_LIMITED' }, 429);
      }
      try {
        const body = (await c.req.json()) as { ok: boolean };
        return await attempt.finish(body.ok ? c.json({ ok: true }) : c.json({ code: 'UNAUTHORIZED' }, 401));
      } finally {
        attempt.release();
      }
    });
    return app;
  }

  const call = (app: Hono, ok: boolean, ip: string, cookie?: string) =>
    app.request('/in', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': ip, ...(cookie ? { cookie } : {}) },
      body: JSON.stringify({ ok }),
    });

  const cookieOf = (res: Response) => res.headers.getSetCookie()[0]?.split(';')[0];

  it('ADM-001 AC1: tries from one address that has no cookie are answered one at a time, each held for the delay, and are never refused', async () => {
    const app = build({ checkGate: new Gate(2, 10) });
    for (let i = 0; i < 3; i += 1) {
      expect((await call(app, false, '10.1.0.1')).status).toBe(401);
    }
    const started = Date.now();
    const answers = await Promise.all(Array.from({ length: 4 }, () => call(app, false, '10.1.0.1')));
    expect(answers.map((r) => r.status)).toEqual([401, 401, 401, 401]);
    expect(Date.now() - started).toBeGreaterThanOrEqual(4 * 200 - 50); // one at a time for this address
  });

  it('ADM-001 AC1: a queue that is full or too slow answers 503 SERVER_BUSY with Retry-After, and the next try may work', async () => {
    const app = build({ checkGate: new Gate(2, 10), maxQueuePerAddress: 2, maxWaitMs: 5000 });
    for (let i = 0; i < 3; i += 1) {
      await call(app, false, '10.2.0.1');
    }
    const answers = await Promise.all(Array.from({ length: 6 }, () => call(app, false, '10.2.0.1')));
    const codes = answers.map((r) => r.status).sort();
    expect(codes.filter((s) => s === 503).length).toBeGreaterThanOrEqual(3);
    expect(codes.filter((s) => s === 401).length).toBeGreaterThanOrEqual(1);
    const busy = answers.find((r) => r.status === 503);
    expect(Number(busy?.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(await busy?.json()).toEqual({ code: 'SERVER_BUSY' });
    // Not a lock: once the queue is empty the correct password works.
    expect((await call(app, true, '10.2.0.1')).status).toBe(200);
  });

  it('ADM-001 AC1: a longest wait turns a slow queue into 503', async () => {
    const app = build({ checkGate: new Gate(2, 10), maxWaitMs: 250, slowDownMs: 400 });
    for (let i = 0; i < 3; i += 1) {
      await call(app, false, '10.3.0.1');
    }
    const answers = await Promise.all([call(app, false, '10.3.0.1'), call(app, false, '10.3.0.1')]);
    expect(answers.map((r) => r.status).sort()).toEqual([401, 503]);
  });

  it('ADM-001 AC1: at most 2 password checks run at once in the server, across addresses', async () => {
    const gate = new Gate(2, 20);
    const app = build({ checkGate: gate, slowDownMs: 300 });
    for (const ip of ['10.4.0.1', '10.4.0.2', '10.4.0.3', '10.4.0.4']) {
      for (let i = 0; i < 3; i += 1) {
        await call(app, false, ip);
      }
    }
    const started = Date.now();
    const answers = await Promise.all(['10.4.0.1', '10.4.0.2', '10.4.0.3', '10.4.0.4'].map((ip) => call(app, false, ip)));
    expect(answers.every((r) => r.status === 401)).toBe(true);
    expect(Date.now() - started).toBeGreaterThanOrEqual(2 * 300 - 50); // 4 checks, 2 at a time: two rounds
  });

  it('ADM-001 AC1: a browser with a valid device cookie goes past the queue while the address is queued', async () => {
    const app = build({ checkGate: new Gate(2, 10), slowDownMs: 500 });
    const ok = await call(app, true, '10.5.0.1');
    const cookie = cookieOf(ok);
    expect(cookie).toBeDefined();
    for (let i = 0; i < 3; i += 1) {
      await call(app, false, '10.5.0.1'); // no cookie: counted for the address
    }
    const queued = [call(app, false, '10.5.0.1'), call(app, false, '10.5.0.1')];
    const started = Date.now();
    const withCookie = await call(app, true, '10.5.0.1', cookie);
    expect(withCookie.status).toBe(200);
    expect(Date.now() - started).toBeLessThan(400);
    await Promise.all(queued);
  });

  it('ADM-001 AC1: the cookie is refused for that browser only once it is over its own limit, and a forged cookie is ignored', async () => {
    const app = build();
    const cookie = cookieOf(await call(app, true, '10.6.0.1')) ?? '';
    for (let i = 0; i < 3; i += 1) {
      expect((await call(app, false, '10.6.0.1', cookie)).status).toBe(401);
    }
    expect((await call(app, true, '10.6.0.1', cookie)).status).toBe(429);
    const forged = cookie.replace(/=.*$/, '=0123456789abcdef0123456789abcdef.forged');
    expect((await call(app, true, '10.6.0.1', forged)).status).toBe(200);
  });

  it('SCO-001 AC3: a cookie earned by a failed try still counts the device but does not skip the queue; only a correct secret earns that', async () => {
    const app = build({ checkGate: new Gate(2, 10), issueCookieOnFailure: true, slowDownMs: 400 });
    const unproven = cookieOf(await call(app, false, '10.7.0.1'));
    expect(unproven).toMatch(/\.u\./);
    const proven = cookieOf(await call(app, true, '10.7.0.3'));
    expect(proven).toMatch(/\.p\./);
    for (let i = 0; i < 3; i += 1) {
      await call(app, false, '10.7.0.1'); // the address passes its limit of 3
    }
    let started = Date.now();
    expect((await call(app, false, '10.7.0.1', unproven)).status).toBe(401);
    expect(Date.now() - started).toBeGreaterThanOrEqual(350); // waited in the queue

    started = Date.now();
    expect((await call(app, true, '10.7.0.1', proven)).status).toBe(200);
    expect(Date.now() - started).toBeLessThan(300); // skipped it
  });

  it('SCO-001 AC3: with an id header the address is always counted, so a changing id cannot hide a guesser', async () => {
    const limiter = createDeviceLimiter({
      db,
      scope: 'test-header',
      secret: 'test-secret-not-real-0123456789abcdef',
      clientAddress: () => '10.8.0.1',
      max: 3,
      addressMax: 3,
      windowMs: 60_000,
      slowDownMs: 100,
      deviceHeader: 'x-device-id',
      checkGate: new Gate(2, 10),
    });
    const app = new Hono();
    app.post('/in', async (c) => {
      const attempt = await limiter.begin(c, 'pin');
      try {
        return await attempt.finish(c.json({ code: 'UNAUTHORIZED' }, 401));
      } finally {
        attempt.release();
      }
    });
    const hit = (id: string) => app.request('/in', { method: 'POST', headers: { 'x-device-id': id } });
    for (let i = 0; i < 3; i += 1) {
      await hit(`rotating-${i}`);
    }
    const started = Date.now();
    expect((await hit('rotating-3')).status).toBe(401);
    expect(Date.now() - started).toBeGreaterThanOrEqual(90); // the 4th id from the address waited in the queue
  });
});
