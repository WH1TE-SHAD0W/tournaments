import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createRefereeAuthRoutes } from '../auth.js';
import { updateTournamentDetails, hashPin } from '../../tournament/service.js';
import { registerErrorHandlers } from '../../../lib/errors.js';

describe('Referee Sign-in (SCO-001, PLT-001)', () => {
  it('SCO-001 AC1 & PLT-001 AC1, AC2, AC4: correct PIN sets a signed cookie valid for 12 hours with pinVersion', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const pinHash = await hashPin('1234');
      await updateTournamentDetails(db, { refereePinHash: pinHash, pinVersion: 1 }, 'admin@tournaments.sk');

      const app = new Hono().route('/api/referee', createRefereeAuthRoutes(db));
      registerErrorHandlers(app);

      const res = await app.request('/api/referee/signin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: '1234' }),
      });

      expect(res.status).toBe(200);
      const setCookie = res.headers.get('set-cookie');
      expect(setCookie).toBeDefined();
      expect(setCookie).toContain('referee_session=');
      expect(setCookie).toContain('HttpOnly');
      expect(setCookie).toContain('Secure');
      expect(setCookie).toContain('SameSite=Lax');
      expect(setCookie).toContain('Max-Age=43200'); // 12 hours in seconds

      const data = await res.json();
      expect(data).toEqual({ success: true, pinVersion: 1 });
    } finally {
      await cleanup();
    }
  });

  it('SCO-001 AC1: validation error returns 400 with failing field', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const app = new Hono().route('/api/referee', createRefereeAuthRoutes(db));
      registerErrorHandlers(app);

      const res = await app.request('/api/referee/signin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: '' }),
      });

      expect(res.status).toBe(400);
      const data = (await res.json()) as { code?: string; field?: string };
      expect(data.code).toBe('VALIDATION_ERROR');
      expect(data.field).toBe('pin');
    } finally {
      await cleanup();
    }
  });

  it('SCO-001 AC1: incorrect PIN returns 401 Unauthorized', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const pinHash = await hashPin('1234');
      await updateTournamentDetails(db, { refereePinHash: pinHash, pinVersion: 1 }, 'admin@tournaments.sk');

      const app = new Hono().route('/api/referee', createRefereeAuthRoutes(db));
      registerErrorHandlers(app);

      const res = await app.request('/api/referee/signin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: '9999' }),
      });

      expect(res.status).toBe(401);
    } finally {
      await cleanup();
    }
  });

  it('SCO-001 AC3: locks out device with 429 and Retry-After after 5 wrong PIN attempts, and blocks correct PIN thereafter', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const pinHash = await hashPin('1234');
      await updateTournamentDetails(db, { refereePinHash: pinHash, pinVersion: 1 }, 'admin@tournaments.sk');

      const app = new Hono().route('/api/referee', createRefereeAuthRoutes(db));
      registerErrorHandlers(app);

      const headers = { 'Content-Type': 'application/json', 'X-Forwarded-For': '192.168.1.100', 'X-Device-Id': 'test-device-one' };

      // Make 5 wrong attempts
      for (let i = 0; i < 5; i++) {
        const res = await app.request('/api/referee/signin', {
          method: 'POST',
          headers,
          body: JSON.stringify({ pin: '0000' }),
        });
        expect(res.status).toBe(401);
      }

      // 6th attempt with correct PIN should also be rate limited (429) due to lockout pre-check
      const resCorrect = await app.request('/api/referee/signin', {
        method: 'POST',
        headers,
        body: JSON.stringify({ pin: '1234' }),
      });

      expect(resCorrect.status).toBe(429);
      const retryAfter = resCorrect.headers.get('retry-after');
      expect(retryAfter).toBeDefined();
      const retrySec = parseInt(retryAfter || '0', 10);
      expect(retrySec).toBeGreaterThan(0);
      expect(retrySec).toBeLessThanOrEqual(600);

      const data = (await resCorrect.json()) as { code?: string; retryAfter?: number };
      expect(data.code).toBe('RATE_LIMITED');
      expect(data.retryAfter).toBe(retrySec);
    } finally {
      await cleanup();
    }
  });

  it('SCO-001 AC1: tampered cookie is rejected with 401 and clears cookie', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const pinHash = await hashPin('1234');
      await updateTournamentDetails(db, { refereePinHash: pinHash, pinVersion: 1 }, 'admin@tournaments.sk');

      const app = new Hono()
        .route('/api/referee', createRefereeAuthRoutes(db));
      registerErrorHandlers(app);

      // Sign in validly
      const signinRes = await app.request('/api/referee/signin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: '1234' }),
      });
      const cookie = signinRes.headers.get('set-cookie')!;
      const cookieVal = cookie.split(';')[0].split('=')[1];

      // Tamper signature part
      const tamperedCookieVal = cookieVal.replace(/\.[a-f0-9]+$/, '.badsignature');

      const res = await app.request('/api/referee/session', {
        headers: { cookie: `referee_session=${tamperedCookieVal}` },
      });

      expect(res.status).toBe(401);
      const setCookie = res.headers.get('set-cookie');
      expect(setCookie).toBeDefined();
      expect(setCookie).toContain('Max-Age=0');
    } finally {
      await cleanup();
    }
  });

  it('SCO-001 AC2: GET /api/referee/session succeeds with valid cookie and fails with 401 after PIN change', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const pinHash = await hashPin('1234');
      await updateTournamentDetails(db, { refereePinHash: pinHash, pinVersion: 1 }, 'admin@tournaments.sk');

      const app = new Hono()
        .route('/api/referee', createRefereeAuthRoutes(db));
      registerErrorHandlers(app);

      // 1. Sign in with version 1
      const signinRes = await app.request('/api/referee/signin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: '1234' }),
      });
      const cookie = signinRes.headers.get('set-cookie');

      // 2. Verify /api/referee/session succeeds with cookie
      const checkBefore = await app.request('/api/referee/session', {
        headers: { cookie: cookie! },
      });
      expect(checkBefore.status).toBe(200);
      const sessionData = (await checkBefore.json()) as { success?: boolean };
      expect(sessionData.success).toBe(true);

      // 3. Admin changes PIN (increments pin version)
      await updateTournamentDetails(db, { refereePin: '5678' }, 'admin@tournaments.sk');

      // 4. Verify /api/referee/session now returns 401 due to pin version mismatch and clears cookie
      const checkAfter = await app.request('/api/referee/session', {
        headers: { cookie: cookie! },
      });
      expect(checkAfter.status).toBe(401);
      const clearCookieHeader = checkAfter.headers.get('set-cookie');
      expect(clearCookieHeader).toBeDefined();
      expect(clearCookieHeader).toContain('Max-Age=0');
    } finally {
      await cleanup();
    }
  });
});
