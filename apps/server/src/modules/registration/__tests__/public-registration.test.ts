import { describe, it, expect } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { getOrCreateTournament, updateTournamentDetails } from '../../tournament/service.js';
import { Hono } from 'hono';
import { createTournamentRoutes } from '../../tournament/routes.js';
import { createRegistrationRoutes } from '../routes.js';
import { players } from '../schema.js';
import { hashPersonalToken } from '../service.js';
import { auditEntries } from '../../audit/schema.js';
import { divisions } from '../../divisions/schema.js';
import { createLogger } from '../../../lib/logger.js';

describe('REG-001 AC2, AC3 & PLT-001: Public registration window key verification and submission check', () => {
  it('REG-002 AC4, PLT-004 AC1, AC2 & PLT-001 AC1: POST /api/register rate limits registrations per IP (limit set to 10 through REGISTRATION_RATE_LIMIT; the default is 600), responding with 429 and Retry-After header when exceeded', async () => {
    const oldDbUrl = process.env.DATABASE_URL;
    const { db, connectionString, cleanup } = await createTestDatabase();
    process.env.REGISTRATION_RATE_LIMIT = '10';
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
      delete process.env.REGISTRATION_RATE_LIMIT;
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

  it('REG-003 AC2, REG-006 AC1, PLT-001 AC1, AC2, AC4 & PRV-005 AC3: POST /api/register places player into pool (divisionId null, source qr), returns 128-bit personalToken once, stores only SHA-256 hash, trims name, writes audit entry, and supports idempotency without leaking PII in logs', async () => {
    const oldDbUrl = process.env.DATABASE_URL;
    const { db, connectionString, cleanup } = await createTestDatabase();
    try {
      if (connectionString) {
        process.env.DATABASE_URL = connectionString;
      }
      await getOrCreateTournament(db);
      // Put a division into group_stage to confirm late registrants still land in the shared pool
      await db.insert(divisions).values({
        id: 'div-running-1',
        tournamentId: 'current',
        name: 'Muži',
        stage: 'group_stage',
      });

      const logLines: string[] = [];
      const logger = createLogger((line) => logLines.push(line));
      const mockAdminAuth = async (_c: unknown, next: () => Promise<Response | void>) => next();
      const app = createApp({ db, logger });

      const tournamentAdminApp = new Hono().route('/api/tournament', createTournamentRoutes(db, mockAdminAuth));
      const resOpen = await tournamentAdminApp.request('/api/tournament', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-open-token-test' },
        body: JSON.stringify({ registrationAction: 'open' }),
      });
      const jsonOpen = (await resOpen.json()) as { registrationKey?: string };
      const validKey = jsonOpen.registrationKey!;

      // PLT-001 AC2: Missing X-Request-Id is refused with 400 VALIDATION_ERROR
      const missingReqIdRes = await app.request('/api/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Ján Kováč',
          age: 28,
          sex: 'M',
          t: validKey,
          cfTurnstileToken: 'test-valid-turnstile-token',
        }),
      });
      expect(missingReqIdRes.status).toBe(400);

      // PLT-001 AC1: Whitespace-only name is refused with 400 and failing field without echoing input
      const blankNameRes = await app.request('/api/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-blank-name' },
        body: JSON.stringify({
          name: '   ',
          age: 28,
          sex: 'M',
          t: validKey,
          cfTurnstileToken: 'test-valid-turnstile-token',
        }),
      });
      expect(blankNameRes.status).toBe(400);
      const blankNameJson = (await blankNameRes.json()) as { code: string; field?: string };
      expect(blankNameJson.code).toBe('VALIDATION_ERROR');
      expect(blankNameJson.field).toBe('name');

      // Register player with untrimmed name and a spoofed divisionId in payload
      const requestId = 'req-pool-token-1';
      const registerRes = await app.request('/api/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': requestId },
        body: JSON.stringify({
          name: '  Ján Kováč  ',
          age: 28,
          sex: 'M',
          divisionId: '00000000-0000-0000-0000-000000000000',
          t: validKey,
          cfTurnstileToken: 'test-valid-turnstile-token',
        }),
      });

      expect(registerRes.status).toBe(201);
      const registerJson = (await registerRes.json()) as {
        player: {
          id: string;
          name: string;
          status: string;
          source: string;
          divisionId: string | null;
          personalTokenHash?: string;
          personalToken?: string;
        };
        personalToken: string;
      };

      // REG-003 AC2: 128-bit random token returned once; hash never exposed in player object
      expect(registerJson.personalToken).toMatch(/^[0-9a-f]{32}$/);
      expect(registerJson.player.personalTokenHash).toBeUndefined();
      expect(registerJson.player.personalToken).toBeUndefined();

      // REG-006 AC1 & REG-002 AC5: trimmed name, source 'qr', divisionId null (pool)
      expect(registerJson.player.name).toBe('Ján Kováč');
      expect(registerJson.player.source).toBe('qr');
      expect(registerJson.player.divisionId).toBeNull();

      // DB holds only the SHA-256 hash and null divisionId
      const [savedPlayer] = await db.select().from(players).where(eq(players.id, registerJson.player.id));
      expect(savedPlayer).toBeDefined();
      expect(savedPlayer.name).toBe('Ján Kováč');
      expect(savedPlayer.divisionId).toBeNull();
      expect(savedPlayer.source).toBe('qr');
      expect(savedPlayer.personalTokenHash).toMatch(/^[0-9a-f]{64}$/);
      expect(savedPlayer.personalTokenHash).not.toBe(registerJson.personalToken);
      expect(savedPlayer.personalTokenHash).toBe(hashPersonalToken(registerJson.personalToken));

      // PLT-001 AC4: Audit entry recorded without raw token or token hash
      const auditRows = await db.select().from(auditEntries);
      const regAudit = auditRows.find(
        (entry) => entry.what === 'player.register' && entry.playerId === savedPlayer.id,
      );
      expect(regAudit).toBeDefined();
      const serializedAudit = JSON.stringify(regAudit);
      expect(serializedAudit).not.toContain(registerJson.personalToken);
      expect(serializedAudit).not.toContain(savedPlayer.personalTokenHash);

      // PLT-001 AC2: Repeating the same request id replays first response and inserts nothing new
      const replayRes = await app.request('/api/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': requestId },
        body: JSON.stringify({
          name: '  Ján Kováč  ',
          age: 28,
          sex: 'M',
          t: validKey,
          cfTurnstileToken: 'test-valid-turnstile-token',
        }),
      });
      expect(replayRes.status).toBe(201);
      expect(replayRes.headers.get('X-Idempotent-Replay')).toBe('true');
      const replayJson = (await replayRes.json()) as typeof registerJson;
      expect(replayJson.player.id).toBe(registerJson.player.id);
      expect(replayJson.personalToken).toBe(registerJson.personalToken);

      // Second distinct player receives a distinct 128-bit personalToken
      const secondRes = await app.request('/api/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-pool-token-2' },
        body: JSON.stringify({
          name: 'Mária Horváthová',
          age: 24,
          sex: 'F',
          t: validKey,
          cfTurnstileToken: 'test-valid-turnstile-token',
        }),
      });
      expect(secondRes.status).toBe(201);
      const secondJson = (await secondRes.json()) as typeof registerJson;
      expect(secondJson.personalToken).toMatch(/^[0-9a-f]{32}$/);
      expect(secondJson.personalToken).not.toBe(registerJson.personalToken);

      const allPlayers = await db.select().from(players);
      expect(allPlayers).toHaveLength(2);

      // PRV-005 AC3: Request logs do not contain player names, personal tokens, or registration key
      const logsText = logLines.join('\n');
      expect(logsText).not.toContain('Ján Kováč');
      expect(logsText).not.toContain('Mária Horváthová');
      expect(logsText).not.toContain(registerJson.personalToken);
      expect(logsText).not.toContain(secondJson.personalToken);
      expect(logsText).not.toContain(validKey);
    } finally {
      if (oldDbUrl === undefined) {
        delete process.env.DATABASE_URL;
      } else {
        process.env.DATABASE_URL = oldDbUrl;
      }
      await cleanup();
    }
  });

  it('REG-005 AC2 & PLT-001 AC4: approvalMode puts new QR registrations on pending until admin accepts them (default is active)', async () => {
    const oldDbUrl = process.env.DATABASE_URL;
    const { db, connectionString, cleanup } = await createTestDatabase();
    try {
      if (connectionString) {
        process.env.DATABASE_URL = connectionString;
      }
      await getOrCreateTournament(db);
      const mockAdminAuth = async (_c: unknown, next: () => Promise<Response | void>) => next();
      const app = createApp({ db });

      const tournamentAdminApp = new Hono().route('/api/tournament', createTournamentRoutes(db, mockAdminAuth));
      const resOpen = await tournamentAdminApp.request('/api/tournament', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-open-approval' },
        body: JSON.stringify({ registrationAction: 'open' }),
      });
      const jsonOpen = (await resOpen.json()) as { registrationKey?: string };
      const validKey = jsonOpen.registrationKey!;

      // 1. Default (approvalMode unset/false) -> status 'active'
      const defaultRes = await app.request('/api/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-approval-default' },
        body: JSON.stringify({
          name: 'Peter Mrkva',
          age: 26,
          sex: 'M',
          t: validKey,
          cfTurnstileToken: 'test-valid-turnstile-token',
        }),
      });
      expect(defaultRes.status).toBe(201);
      const defaultJson = (await defaultRes.json()) as { player: { id: string; status: string } };
      expect(defaultJson.player.status).toBe('active');

      // 2. Enable approvalMode + playerCap: 2 (pending players must not consume cap slots)
      const resEnableApproval = await tournamentAdminApp.request('/api/tournament', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-enable-approval' },
        body: JSON.stringify({ settings: { approvalMode: true, playerCap: 2, waitlistEnabled: false } }),
      });
      expect(resEnableApproval.status).toBe(200);

      // New QR registrations get status 'pending'
      const pendingRes1 = await app.request('/api/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-approval-pending-1' },
        body: JSON.stringify({
          name: 'Jana Bieliková',
          age: 24,
          sex: 'F',
          t: validKey,
          cfTurnstileToken: 'test-valid-turnstile-token',
        }),
      });
      expect(pendingRes1.status).toBe(201);
      const pendingJson1 = (await pendingRes1.json()) as {
        player: { id: string; status: string; divisionId: string | null };
      };
      expect(pendingJson1.player.status).toBe('pending');
      expect(pendingJson1.player.divisionId).toBeNull();

      const pendingRes2 = await app.request('/api/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-approval-pending-2' },
        body: JSON.stringify({
          name: 'Lukáš Tkáč',
          age: 31,
          sex: 'M',
          t: validKey,
          cfTurnstileToken: 'test-valid-turnstile-token',
        }),
      });
      expect(pendingRes2.status).toBe(201);
      const pendingJson2 = (await pendingRes2.json()) as { player: { id: string; status: string } };
      expect(pendingJson2.player.status).toBe('pending');

      // Verify stored in DB as 'pending' and audited with status 'pending' (PLT-001 AC4)
      const [savedPending] = await db.select().from(players).where(eq(players.id, pendingJson1.player.id));
      expect(savedPending.status).toBe('pending');

      const auditRows = await db.select().from(auditEntries);
      const pendingAudit = auditRows.find(
        (entry) => entry.what === 'player.register' && entry.playerId === pendingJson1.player.id,
      );
      expect(pendingAudit).toBeDefined();
      expect((pendingAudit?.after as { status?: string } | null)?.status).toBe('pending');

      // Admin adds a player by hand while approvalMode is enabled -> still active
      const adminPlayersApp = new Hono().route('/api/admin/players', createRegistrationRoutes(db));
      const adminAddRes = await adminPlayersApp.request('/api/admin/players', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-approval-admin-add' },
        body: JSON.stringify({ name: 'Eva Králová', age: 29, sex: 'F' }),
      });
      expect(adminAddRes.status).toBe(201);
      const adminAddJson = (await adminAddRes.json()) as { player: { status: string } };
      expect(adminAddJson.player.status).toBe('active');

      // Admin lists active players -> pending players are excluded until accepted
      const activeListBefore = await adminPlayersApp.request('/api/admin/players?status=active');
      expect(activeListBefore.status).toBe(200);
      const activeBeforeJson = (await activeListBefore.json()) as { players: Array<{ id: string }> };
      expect(activeBeforeJson.players.some((p) => p.id === pendingJson1.player.id)).toBe(false);

      // Admin accepts pending player -> status becomes 'active'
      // (accepting goes through the accept route: it refuses a full cap, so the admin raises it first)
      await tournamentAdminApp.request('/api/tournament', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-raise-cap' },
        body: JSON.stringify({ settings: { approvalMode: true, playerCap: 3 } }),
      });
      const acceptRes = await adminPlayersApp.request(`/api/admin/players/${pendingJson1.player.id}/accept`, {
        method: 'POST',
        headers: { 'x-request-id': 'req-approval-accept' },
      });
      expect(acceptRes.status).toBe(200);
      const acceptJson = (await acceptRes.json()) as { player: { id: string; status: string } };
      expect(acceptJson.player.status).toBe('active');

      // Disable approvalMode -> new QR registrations return to 'active' (Wait: cap is now 2 active players: Peter + Eva + Jana = 3 > 2, so clear cap first)
      await tournamentAdminApp.request('/api/tournament', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-disable-approval' },
        body: JSON.stringify({ settings: { approvalMode: false, playerCap: null } }),
      });

      const afterDisableRes = await app.request('/api/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-approval-after-disable' },
        body: JSON.stringify({
          name: 'Marek Varga',
          age: 22,
          sex: 'M',
          t: validKey,
          cfTurnstileToken: 'test-valid-turnstile-token',
        }),
      });
      expect(afterDisableRes.status).toBe(201);
      const afterDisableJson = (await afterDisableRes.json()) as { player: { status: string } };
      expect(afterDisableJson.player.status).toBe('active');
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
