import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import type { Db } from '../../../lib/db.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import { createTestDatabase } from '../../../lib/test-db.js';
import { hashPin, updateTournamentDetails } from '../../tournament/service.js';
import { createRefereeAuthRoutes } from '../auth.js';

const PIN = '123456';
const ADDRESS = '192.168.50.20';

describe('Referee PIN limit per device, not per address (SCO-001 AC3, PLT-004 AC1)', () => {
  let db: Db;
  let cleanup: () => Promise<void>;
  let app: Hono;

  beforeAll(async () => {
    ({ db, cleanup } = await createTestDatabase());
    await updateTournamentDetails(db, { refereePinHash: await hashPin(PIN), pinVersion: 1 }, 'admin@tournaments.sk');
    app = new Hono().route('/api/referee', createRefereeAuthRoutes(db));
    registerErrorHandlers(app);
  });

  afterAll(async () => {
    await cleanup();
  });

  const signIn = (pin: string, headers: Record<string, string> = {}) =>
    app.request('/api/referee/signin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ADDRESS, ...headers },
      body: JSON.stringify({ pin }),
    });

  const deviceCookie = (res: Response) =>
    res.headers
      .getSetCookie()
      .find((c) => c.startsWith('rally-dev-referee-'))
      ?.split(';')[0];

  it('SCO-001 AC3: an honest first-time phone with no id and no cookie is held to 5 wrong PINs, through the cookie it gets at its first wrong answer', async () => {
    const first = await signIn('000000');
    expect(first.status).toBe(401);
    const cookie = deviceCookie(first);
    expect(cookie).toBeDefined();
    for (let i = 0; i < 4; i += 1) {
      expect((await signIn('000000', { cookie: cookie ?? '' })).status).toBe(401);
    }
    const locked = await signIn(PIN, { cookie: cookie ?? '' });
    expect(locked.status).toBe(429);
    const seconds = Number(locked.headers.get('retry-after'));
    expect(seconds).toBeGreaterThan(0);
    expect(seconds).toBeLessThanOrEqual(600);
    expect(((await locked.json()) as { code: string }).code).toBe('RATE_LIMITED');
  });

  it('SCO-001 AC3: a phone that sends its own device id is held to 5 wrong PINs by that id alone', async () => {
    for (let i = 0; i < 5; i += 1) {
      expect((await signIn('000000', { 'X-Device-Id': 'phone-id-a' })).status).toBe(401);
    }
    expect((await signIn(PIN, { 'X-Device-Id': 'phone-id-a' })).status).toBe(429);
  });

  it('SCO-001 AC3: the right PIN still works from another phone on the same address while one phone is locked', async () => {
    for (let i = 0; i < 6; i += 1) {
      await signIn('000000', { 'X-Device-Id': 'phone-id-b' });
    }
    expect((await signIn(PIN, { 'X-Device-Id': 'phone-id-b' })).status).toBe(429);
    const other = await signIn(PIN, { 'X-Device-Id': 'phone-id-c' });
    expect(other.status).toBe(200);
    expect(deviceCookie(other)).toBeDefined();
    const noId = await signIn(PIN);
    expect(noId.status).toBe(200);
  });

  it('SCO-001 AC3: ten referees signing in for the first time from one address are never locked', async () => {
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => signIn(PIN, { 'X-Device-Id': `first-time-${i}` })));
    expect(results.map((r) => r.status)).toEqual(Array(10).fill(200));
  });

  it('PLT-004 AC1: ten referees without any device cookie sign in at the same moment with the right PIN: all succeed, none waits', async () => {
    const started = Date.now();
    const results = await Promise.all(Array.from({ length: 10 }, () => signIn(PIN)));
    expect(results.map((r) => r.status)).toEqual(Array(10).fill(200));
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it('PLT-004 AC1: ten referees who each mistype once and then enter the right PIN are all let in, quickly', async () => {
    const started = Date.now();
    const outcomes = await Promise.all(
      Array.from({ length: 10 }, async () => {
        const wrong = await signIn('000000');
        const cookie = deviceCookie(wrong);
        const right = await signIn(PIN, { cookie: cookie ?? '' });
        return [wrong.status, right.status];
      }),
    );
    expect(outcomes).toEqual(Array(10).fill([401, 200]));
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it('SCO-001 AC3: after the PIN is changed, a locked device gets fresh tries for the new PIN version', async () => {
    const headers = { 'X-Device-Id': 'phone-version' };
    for (let i = 0; i < 5; i += 1) {
      await signIn('000000', headers);
    }
    expect((await signIn(PIN, headers)).status).toBe(429);
    await updateTournamentDetails(db, { refereePinHash: await hashPin(PIN), pinVersion: 2 }, 'admin@tournaments.sk');
    expect((await signIn(PIN, headers)).status).toBe(200);
  });

  it('PLT-004 AC1: guesses beyond 100 from one address without a cookie are queued, never refused, and the right PIN from a phone with the cookie still gets in at once', async () => {
    const address = { 'X-Forwarded-For': '10.99.0.1' };
    for (let i = 0; i < 100; i += 1) {
      expect((await signIn('000000', address)).status).toBe(401);
    }
    const started = Date.now();
    const queued = signIn('000000', address);
    const honest = await signIn(PIN, { ...address, 'X-Device-Id': 'honest-phone', cookie: deviceCookie(await signIn(PIN, { 'X-Forwarded-For': '10.99.0.9' })) ?? '' });
    expect(honest.status).toBe(200);
    expect(Date.now() - started).toBeLessThan(1000);
    expect((await queued).status).toBe(401);
    expect(Date.now() - started).toBeGreaterThanOrEqual(1400); // the 101st try was held 1.5 to 2 s
  }, 120_000);

  it('SCO-001 AC3: over the address limit, a cookie from a wrong PIN still waits in the queue, and a cookie from a correct PIN does not', async () => {
    // The same route with a short wait (the option the limiter takes), so the test does not sleep for seconds.
    const quick = new Hono().route('/api/referee', createRefereeAuthRoutes(db, { slowDownMs: 2000 }));
    const from = (address: string, pin: string, cookie?: string) =>
      quick.request('/api/referee/signin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': address, ...(cookie ? { cookie } : {}) },
        body: JSON.stringify({ pin }),
      });
    const address = '10.98.0.1';
    const wrongCookie = deviceCookie(await from(address, '000000'));
    expect(wrongCookie).toMatch(/\.u\./);
    const rightCookie = deviceCookie(await from('10.98.0.9', PIN));
    expect(rightCookie).toMatch(/\.p\./);
    for (let i = 0; i < 99; i += 1) {
      await from(address, '000000'); // the address is at 100 tries now
    }

    let started = Date.now();
    expect((await from(address, '000000', wrongCookie ?? '')).status).toBe(401);
    expect(Date.now() - started).toBeGreaterThanOrEqual(1900); // waited in the queue

    started = Date.now();
    expect((await from(address, PIN, rightCookie ?? '')).status).toBe(200);
    expect(Date.now() - started).toBeLessThan(1500); // skipped the queue
  });
});
