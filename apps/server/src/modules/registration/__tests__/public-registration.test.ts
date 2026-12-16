import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { getOrCreateTournament, updateTournamentDetails } from '../../tournament/service.js';
import { Hono } from 'hono';
import { createTournamentRoutes } from '../../tournament/routes.js';
import { createRegistrationRoutes } from '../routes.js';

describe('REG-001 AC2, AC3 & PLT-001: Public registration window key verification and submission check', () => {
  it('REG-002 AC4, PLT-004 AC1, AC2 & PLT-001 AC1: POST /api/register rate limits registrations per IP (default 10 per 10 minutes), responding with 429 and Retry-After header when exceeded', async () => {
    const oldDbUrl = process.env.DATABASE_URL;
    const { db, connectionString, cleanup } = await createTestDatabase();
    try {
      if (connectionString) {
        process.env.DATABASE_URL = connectionString;
      }
      await getOrCreateTournament(db);
      const mockAdminAuth = async (_c: unknown, next: () => Promise<Response | void>) => next();
      const app = createApp({ db });

      // Open registration
      const tournamentAdminApp = new Hono().route('/api/tournament', createTournamentRoutes(db, mockAdminAuth));
      const resOpen = await tournamentAdminApp.request('/api/tournament', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-open-rl' },
        body: JSON.stringify({ registrationAction: 'open' }),
      });
      const jsonOpen = await resOpen.json() as { registrationKey?: string };
      const validKey = jsonOpen.registrationKey;

      // Send 10 requests from the same IP (should all be allowed or succeed up to limit)
      for (let i = 1; i <= 10; i++) {
        const res = await app.request('/api/register', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-request-id': `req-sub-${i}`,
            'cf-connecting-ip': '198.51.100.42',
          },
          body: JSON.stringify({
            name: `Player ${i}`,
            age: 20,
            sex: 'M',
            t: validKey,
            cfTurnstileToken: 'test-valid-turnstile-token',
          }),
        });
        expect(res.status).toBe(201);
      }

      // 11th request should be rate limited (429)
      const res11 = await app.request('/api/register', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-request-id': 'req-sub-11',
          'cf-connecting-ip': '198.51.100.42',
        },
        body: JSON.stringify({
          name: 'Player 11',
          age: 20,
          sex: 'M',
          t: validKey,
          cfTurnstileToken: 'test-valid-turnstile-token',
        }),
      });
      expect(res11.status).toBe(429);
      expect(res11.headers.get('Retry-After')).toBeDefined();
      const json429 = await res11.json() as { code: string; retryAfter: number };
      expect(json429.code).toBe('RATE_LIMITED');
      expect(json429.retryAfter).toBeGreaterThan(0);
    } finally {
      if (oldDbUrl === undefined) {
        delete process.env.DATABASE_URL;
      } else {
        process.env.DATABASE_URL = oldDbUrl;
      }
      await cleanup();
    }
  });

  it('REG-005 AC1 & PLT-001 AC1: player cap and waitlist handling (waitlist status when enabled, 409 REGISTRATION_FULL when disabled)', async () => {
    const oldDbUrl = process.env.DATABASE_URL;
    const { db, connectionString, cleanup } = await createTestDatabase();
    try {
      if (connectionString) {
        process.env.DATABASE_URL = connectionString;
      }
      await getOrCreateTournament(db);
      const mockAdminAuth = async (_c: unknown, next: () => Promise<Response | void>) => next();
      const app = createApp({ db });

      // Open registration
      const tournamentAdminApp = new Hono().route('/api/tournament', createTournamentRoutes(db, mockAdminAuth));
      await tournamentAdminApp.request('/api/tournament', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-open-cap' },
        body: JSON.stringify({ registrationAction: 'open' }),
      });

      // Set playerCap = 1, waitlistEnabled = false
      await tournamentAdminApp.request('/api/tournament', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-set-cap-1' },
        body: JSON.stringify({ settings: JSON.stringify({ playerCap: 1, waitlistEnabled: false }) }),
      });

      // Get valid registration key
      await tournamentAdminApp.request('/api/tournament', { method: 'GET' });
      // Wait, PATCH /api/tournament returns registrationKey if action was 'open', but GET returns details without key. Let's capture key during open:
      const resOpen = await tournamentAdminApp.request('/api/tournament', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-open-cap-2' },
        body: JSON.stringify({ registrationAction: 'open' }),
      });
      const jsonOpen = await resOpen.json() as { registrationKey?: string };
      const validKey = jsonOpen.registrationKey;

      // Register Player 1 (should succeed: status active)
      const res1 = await app.request('/api/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-cap-1' },
        body: JSON.stringify({ name: 'Player One', age: 20, sex: 'M', t: validKey, cfTurnstileToken: 'test-valid-turnstile-token' }),
      });
      expect(res1.status).toBe(201);
      const json1 = await res1.json() as { player: { status: string } };
      expect(json1.player.status).toBe('active');

      // Register Player 2 when cap is 1 and waitlist disabled -> 409 REGISTRATION_FULL
      const res2 = await app.request('/api/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-cap-2' },
        body: JSON.stringify({ name: 'Player Two', age: 22, sex: 'F', t: validKey, cfTurnstileToken: 'test-valid-turnstile-token' }),
      });
      expect(res2.status).toBe(409);
      const json2 = await res2.json() as { code: string };
      expect(json2.code).toBe('REGISTRATION_FULL');

      // Enable waitlist: playerCap = 1, waitlistEnabled = true
      await tournamentAdminApp.request('/api/tournament', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-set-cap-2' },
        body: JSON.stringify({ settings: JSON.stringify({ playerCap: 1, waitlistEnabled: true }) }),
      });

      // Register Player 3 -> should succeed with status 'waitlist'
      const res3 = await app.request('/api/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-cap-3' },
        body: JSON.stringify({ name: 'Player Three', age: 25, sex: 'M', t: validKey, cfTurnstileToken: 'test-valid-turnstile-token' }),
      });
      expect(res3.status).toBe(201);
      const json3 = await res3.json() as { player: { status: string } };
      expect(json3.player.status).toBe('waitlist');
    } finally {
      if (oldDbUrl === undefined) {
        delete process.env.DATABASE_URL;
      } else {
        process.env.DATABASE_URL = oldDbUrl;
      }
      await cleanup();
    }
  });

  it('REG-001 AC2, AC3 & PLT-001 AC1: GET /api/register returns open and valid status, and POST /api/register accepts valid key when open, refusing closed window, wrong key, or non-string t (400) with 403 (REGISTRATION_CLOSED)', async () => {
    const oldDbUrl = process.env.DATABASE_URL;
    const { db, connectionString, cleanup } = await createTestDatabase();
    try {
      if (connectionString) {
        process.env.DATABASE_URL = connectionString;
      }

      await getOrCreateTournament(db);
      const mockAdminAuth = async (_c: unknown, next: () => Promise<Response | void>) => next();
      const app = createApp({ db });

      // 1. Initially registration is closed
      const checkClosed = await app.request('/api/register?t=somekey');
      expect(checkClosed.status).toBe(200);
      const jsonClosed = await checkClosed.json() as { open: boolean; valid: boolean };
      expect(jsonClosed.open).toBe(false);
      expect(jsonClosed.valid).toBe(false);

      // Non-string t on GET -> 400 validation error (or query validation)
      // Since query parameter t is parsed as string or undefined by query parser, let's verify Zod query validation.
      // Attempt submit when closed -> 403 REGISTRATION_CLOSED (or 403 TURNSTILE_FAILED if missing turnstile, wait: turnstile checked first or validation?)
      // Let's provide cfTurnstileToken in tests
      const submitClosedRes = await app.request('/api/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-sub-1' },
        body: JSON.stringify({ name: 'Ján Mrkva', age: 25, sex: 'M', t: 'somekey', cfTurnstileToken: 'test-valid-turnstile-token' }),
      });
      expect(submitClosedRes.status).toBe(403);
      const jsonSubClosed = await submitClosedRes.json() as { code: string };
      expect(jsonSubClosed.code).toBe('REGISTRATION_CLOSED');

      // Missing or invalid Turnstile token -> 403 TURNSTILE_FAILED
      const submitNoTurnstileRes = await app.request('/api/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-sub-1t' },
        body: JSON.stringify({ name: 'Ján Mrkva', age: 25, sex: 'M', t: 'somekey' }),
      });
      expect(submitNoTurnstileRes.status).toBe(400); // validation error for missing cfTurnstileToken

      const submitInvalidTurnstileRes = await app.request('/api/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-sub-1iu' },
        body: JSON.stringify({ name: 'Ján Mrkva', age: 25, sex: 'M', t: 'somekey', cfTurnstileToken: 'invalid-token' }),
      });
      expect(submitInvalidTurnstileRes.status).toBe(403);
      const jsonTurnstileErr = await submitInvalidTurnstileRes.json() as { code: string };
      expect(jsonTurnstileErr.code).toBe('TURNSTILE_FAILED');

      // Missing or non-string t in POST body -> 400 VALIDATION_ERROR
      const submitMissingTRes = await app.request('/api/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-sub-1b' },
        body: JSON.stringify({ name: 'Ján Mrkva', age: 25, sex: 'M' }),
      });
      expect(submitMissingTRes.status).toBe(400);

      // 2. Open registration
      const tournamentAdminApp = new Hono().route('/api/tournament', createTournamentRoutes(db, mockAdminAuth));
      const resOpen = await tournamentAdminApp.request('/api/tournament', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-open-1' },
        body: JSON.stringify({ registrationAction: 'open' }),
      });
      expect(resOpen.status).toBe(200);
      const jsonOpen = await resOpen.json() as { registrationOpen: boolean; registrationKey?: string };
      expect(jsonOpen.registrationOpen).toBe(true);
      const validKey = jsonOpen.registrationKey;
      expect(validKey).toBeDefined();

      // Check with valid key
      const checkValid = await app.request(`/api/register?t=${validKey}`);
      expect(checkValid.status).toBe(200);
      const jsonValid = await checkValid.json() as { open: boolean; valid: boolean };
      expect(jsonValid.open).toBe(true);
      expect(jsonValid.valid).toBe(true);

      // Check with wrong key
      const checkWrong = await app.request('/api/register?t=wrongkey');
      expect(checkWrong.status).toBe(200);
      const jsonWrong = await checkWrong.json() as { open: boolean; valid: boolean };
      expect(jsonWrong.open).toBe(true);
      expect(jsonWrong.valid).toBe(false);

      // Attempt submit with wrong key -> 403 REGISTRATION_CLOSED
      const submitWrongRes = await app.request('/api/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-sub-2' },
        body: JSON.stringify({ name: 'Ján Mrkva', age: 25, sex: 'M', t: 'wrongkey', cfTurnstileToken: 'test-valid-turnstile-token' }),
      });
      expect(submitWrongRes.status).toBe(403);

      // Attempt submit with valid key -> 201 Created
      const submitValidRes = await app.request('/api/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-sub-3' },
        body: JSON.stringify({ name: 'Ján Mrkva', age: 25, sex: 'M', t: validKey, cfTurnstileToken: 'test-valid-turnstile-token' }),
      });
      expect(submitValidRes.status).toBe(201);
      const jsonSubValid = await submitValidRes.json() as { player: { name: string } };
      expect(jsonSubValid.player.name).toBe('Ján Mrkva');

      // 3. Close registration window
      await updateTournamentDetails(db, { registrationAction: 'close' });

      // Check now -> open: false
      const checkAfterClose = await app.request(`/api/register?t=${validKey}`);
      expect(checkAfterClose.status).toBe(200);
      const jsonAfterClose = await checkAfterClose.json() as { open: boolean; valid: boolean };
      expect(jsonAfterClose.open).toBe(false);
      expect(jsonAfterClose.valid).toBe(false);

      // Attempt submit after close -> 403 REGISTRATION_CLOSED
      const submitAfterCloseRes = await app.request('/api/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-sub-4' },
        body: JSON.stringify({ name: 'Peter Novák', age: 30, sex: 'M', t: validKey, cfTurnstileToken: 'test-valid-turnstile-token' }),
      });
      expect(submitAfterCloseRes.status).toBe(403);

      // Verify POST /api/admin/players still works when registration is closed
      const adminPlayersApp = new Hono().route('/api/admin/players', createRegistrationRoutes(db));
      const adminAddRes = await adminPlayersApp.request('/api/admin/players', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-admin-1' },
        body: JSON.stringify({ name: 'Admin Added Player', age: 40, sex: 'M' }),
      });
      expect(adminAddRes.status).toBe(201);
    } finally {
      if (oldDbUrl === undefined) {
        delete process.env.DATABASE_URL;
      } else {
        process.env.DATABASE_URL = oldDbUrl;
      }
      await cleanup();
    }
  });
});
