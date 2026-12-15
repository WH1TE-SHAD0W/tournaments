import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createRefereeAuthRoutes, createRefereeAuthMiddleware } from '../auth.js';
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

      const data = (await res.json()) as { code?: string; field?: string };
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

  it('SCO-001 AC1: tampered cookie is rejected with 401', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const pinHash = await hashPin('1234');
      await updateTournamentDetails(db, { refereePinHash: pinHash, pinVersion: 1 }, 'admin@tournaments.sk');

      const app = new Hono()
        .route('/api/referee', createRefereeAuthRoutes(db))
        .get('/api/referee/protected', createRefereeAuthMiddleware(db), (c) => c.json({ ok: true }));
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

      const res = await app.request('/api/referee/protected', {
        headers: { cookie: `referee_session=${tamperedCookieVal}` },
      });

      expect(res.status).toBe(401);
    } finally {
      await cleanup();
    }
  });

  it('SCO-001 AC2: changing PIN increases version and invalidates existing cookies', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const pinHash = await hashPin('1234');
      await updateTournamentDetails(db, { refereePinHash: pinHash, pinVersion: 1 }, 'admin@tournaments.sk');

      const app = new Hono()
        .route('/api/referee', createRefereeAuthRoutes(db))
        .get('/api/referee/protected', createRefereeAuthMiddleware(db), (c) => c.json({ ok: true }));
      registerErrorHandlers(app);

      // 1. Sign in with version 1
      const signinRes = await app.request('/api/referee/signin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: '1234' }),
      });
      const cookie = signinRes.headers.get('set-cookie');

      // 2. Verify protected route succeeds with cookie
      const checkBefore = await app.request('/api/referee/protected', {
        headers: { cookie: cookie! },
      });
      expect(checkBefore.status).toBe(200);

      // 3. Admin changes PIN (increments pin version)
      await updateTournamentDetails(db, { refereePin: '5678' }, 'admin@tournaments.sk');

      // 4. Verify protected route now returns 401 due to pin version mismatch
      const checkAfter = await app.request('/api/referee/protected', {
        headers: { cookie: cookie! },
      });
      expect(checkAfter.status).toBe(401);
    } finally {
      await cleanup();
    }
  });
});
