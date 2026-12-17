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
  let smallAddressApp: Hono;

  beforeAll(async () => {
    ({ db, cleanup } = await createTestDatabase());
    await updateTournamentDetails(db, { refereePinHash: await hashPin(PIN), pinVersion: 1 }, 'admin@tournaments.sk');
    app = new Hono().route('/api/referee', createRefereeAuthRoutes(db));
    registerErrorHandlers(app);
    // The same routes with the address threshold at 3 and a short slow-down, to see the slow answers quickly.
    smallAddressApp = new Hono().route('/api/referee', createRefereeAuthRoutes(db, { addressMax: 3, slowDownMs: 400 }));
    registerErrorHandlers(smallAddressApp);
  });

  afterAll(async () => {
    await cleanup();
  });

  const signIn = (pin: string, headers: Record<string, string> = {}, target: Hono = app) =>
    target.request('/api/referee/signin', {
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

  it('PLT-004 AC1: whoever drops both the cookie and the id is never refused, only slowed, and the right PIN still works', async () => {
    const started = Date.now();
    const answers: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      answers.push((await signIn('000000', { 'X-Forwarded-For': '10.99.0.1' }, smallAddressApp)).status);
    }
    expect(answers).toEqual([401, 401, 401, 401, 401, 401]);
    expect(Date.now() - started).toBeGreaterThanOrEqual(1000); // the 4th to 6th answers waited 0.4 to 0.9 s each
    const correct = await signIn(PIN, { 'X-Forwarded-For': '10.99.0.1' }, smallAddressApp);
    expect(correct.status).toBe(200);
  });

  it('PLT-004 AC1: guesses from the shared address do not stop a phone that is not locked from signing in, also at the same time', async () => {
    const guesses = Array.from({ length: 6 }, () => signIn('000000', { 'X-Forwarded-For': '10.99.0.2' }, smallAddressApp));
    const real = signIn(PIN, { 'X-Forwarded-For': '10.99.0.2', 'X-Device-Id': 'honest-phone' }, smallAddressApp);
    expect((await real).status).toBe(200);
    expect((await Promise.all(guesses)).every((r) => r.status === 401 || r.status === 429)).toBe(true);
  });
});
