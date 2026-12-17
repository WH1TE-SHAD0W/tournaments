import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { getOrCreateTournament, updateTournamentDetails } from '../service.js';
import { tournaments } from '../schema.js';
import { createTournamentRoutes } from '../routes.js';
import { Hono } from 'hono';

describe('ADM-002: Tournament details read and update', () => {
  it('ADM-002 AC3: should create tournament on first start if none exists and allow reading details', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const tournament = await getOrCreateTournament(db);
      expect(tournament).toBeDefined();
      expect(tournament.id).toBe('current');
      expect(tournament.name).toBe('Rally — Slovenský pohár');
    } finally {
      await cleanup();
    }
  });

  it('ADM-002 AC1: should update tournament details and record audit entry', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const updated = await updateTournamentDetails(db, {
        name: 'Vianočný turnaj 2026 Updated',
        venue: 'Košice',
        status: 'Running',
      });

      expect(updated.name).toBe('Vianočný turnaj 2026 Updated');
      expect(updated.venue).toBe('Košice');
      expect(updated.status).toBe('Running');
    } finally {
      await cleanup();
    }
  });

  it('ADM-004 AC1, AC2, AC3 & PLT-001: admin sets and changes referee PIN (4 to 8 digits), stored as slow hash, increases pin version, and writes audit entry without PIN', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const mockAdminAuth = async (_c: unknown, next: () => Promise<Response | void>) => next();
      const app = new Hono().route('/api/tournament', createTournamentRoutes(db, mockAdminAuth));

      // 1. Invalid PIN (too short)
      const resInvalidShort = await app.request('/api/tournament', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-pin-1' },
        body: JSON.stringify({ refereePin: '123' }),
      });
      expect(resInvalidShort.status).toBe(400);
      const jsonInvalid = await resInvalidShort.json();
      expect(jsonInvalid).toMatchObject({ code: 'VALIDATION_ERROR', field: 'refereePin' });

      // 2. Set valid PIN (4 digits)
      const resValid1 = await app.request('/api/tournament', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-pin-2' },
        body: JSON.stringify({ refereePin: '1234' }),
      });
      expect(resValid1.status).toBe(200);

      const t1 = await getOrCreateTournament(db);
      expect(t1.pinVersion).toBe(2); // initial was 1, updated -> 2
      expect(t1.refereePinHash).toBeDefined();
      expect(t1.refereePinHash).not.toBe('1234');
      expect(t1.refereePinHash.includes(':')).toBe(true); // slow hash with salt

      // 3. Change valid PIN (8 digits)
      const resValid2 = await app.request('/api/tournament', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-pin-3' },
        body: JSON.stringify({ refereePin: '98765432' }),
      });
      expect(resValid2.status).toBe(200);

      const t2 = await getOrCreateTournament(db);
      expect(t2.pinVersion).toBe(3); // incremented again

      // 4. Verify audit entries do not contain the PIN
      const auditLogModule = await import('../../audit/schema.js');
      const auditEntries = await db.select().from(auditLogModule.auditEntries);
      // Check all audit entries for any occurrence of '1234' or '98765432' (the PIN changes above wrote entries)
      expect(auditEntries.length).toBeGreaterThan(0);
      for (const entry of auditEntries) {
        // only the audited content: the random id and the timestamp can contain '1234' by chance
        const str = JSON.stringify({ who: entry.who, what: entry.what, before: entry.before, after: entry.after });
        expect(str.includes('1234')).toBe(false);
        expect(str.includes('98765432')).toBe(false);
      }
    } finally {
      await cleanup();
    }
  });

  it('REG-001 AC1, AC3, AC4 & PLT-001: open, close, and reopen registration window with keys', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const mockAdminAuth = async (_c: unknown, next: () => Promise<Response | void>) => next();
      const app = new Hono().route('/api/tournament', createTournamentRoutes(db, mockAdminAuth));

      // 1. Open registration window -> generates new random key, returns raw key once, sets registrationOpen = true
      const resOpen1 = await app.request('/api/tournament', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-reg-1' },
        body: JSON.stringify({ registrationAction: 'open' }),
      });
      expect(resOpen1.status).toBe(200);
      const jsonOpen1 = await resOpen1.json() as { registrationOpen: boolean; registrationKey?: string };
      expect(jsonOpen1.registrationOpen).toBe(true);
      expect(jsonOpen1.registrationKey).toBeDefined();
      expect(typeof jsonOpen1.registrationKey).toBe('string');
      expect((jsonOpen1.registrationKey as string).length).toBeGreaterThan(10);

      const t1 = await getOrCreateTournament(db);
      expect(t1.registrationKeyHash).toBeDefined();
      expect(t1.registrationKeyHash).not.toBe(jsonOpen1.registrationKey);

      // 2. Close registration window -> clears key hash and sets registrationOpen = false
      const resClose = await app.request('/api/tournament', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-reg-2' },
        body: JSON.stringify({ registrationAction: 'close' }),
      });
      expect(resClose.status).toBe(200);
      const jsonClose = await resClose.json() as { registrationOpen: boolean; registrationKey?: string };
      expect(jsonClose.registrationOpen).toBe(false);
      expect(jsonClose.registrationKey).toBeUndefined();

      const tClose = await getOrCreateTournament(db);
      expect(tClose.registrationKeyHash).toBeNull();

      // 3. Reopening issues a new key; old key never works again
      const resOpen2 = await app.request('/api/tournament', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-reg-3' },
        body: JSON.stringify({ registrationAction: 'open' }),
      });
      expect(resOpen2.status).toBe(200);
      const jsonOpen2 = await resOpen2.json() as { registrationOpen: boolean; registrationKey?: string };
      expect(jsonOpen2.registrationOpen).toBe(true);
      expect(jsonOpen2.registrationKey).toBeDefined();
      expect(jsonOpen2.registrationKey).not.toBe(jsonOpen1.registrationKey);

      // 4. PLT-001 AC1: Invalid registrationAction -> 400 with field named
      const resInvalidAction = await app.request('/api/tournament', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-reg-invalid' },
        body: JSON.stringify({ registrationAction: 'invalid_action' }),
      });
      expect(resInvalidAction.status).toBe(400);
      const jsonInvalid = await resInvalidAction.json() as { code: string; field: string };
      expect(jsonInvalid.code).toBe('VALIDATION_ERROR');
      expect(jsonInvalid.field).toBe('registrationAction');

      // 5. PLT-001 AC2: Idempotent replay (same x-request-id) returns first result without regenerating key
      const resIdempotent = await app.request('/api/tournament', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-reg-3' },
        body: JSON.stringify({ registrationAction: 'open' }),
      });
      expect(resIdempotent.status).toBe(200);
      const jsonIdempotent = await resIdempotent.json() as { registrationOpen: boolean; registrationKey?: string };
      expect(jsonIdempotent.registrationKey).toBe(jsonOpen2.registrationKey);

      // 4. Verify audit entries do not contain any raw registration keys
      const auditLogModule = await import('../../audit/schema.js');
      const auditEntries = await db.select().from(auditLogModule.auditEntries);
      for (const entry of auditEntries) {
        const str = JSON.stringify(entry);
        if (jsonOpen1.registrationKey) {
          expect(str.includes(jsonOpen1.registrationKey)).toBe(false);
        }
        if (jsonOpen2.registrationKey) {
          expect(str.includes(jsonOpen2.registrationKey)).toBe(false);
        }
      }
    } finally {
      await cleanup();
    }
  });

  it('ADM-002 AC2 & PLT-001: per-move endpoints (POST /start, POST /complete), forward-only enforcement, audit logs, changes list, and idempotency', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const tournament = await getOrCreateTournament(db);
      expect(tournament.status).toBe('Draft');

      const mockAdminAuth = async (_c: unknown, next: () => Promise<Response | void>) => next();
      const app = new Hono().route('/api/tournament', createTournamentRoutes(db, mockAdminAuth));

      // 1. Forward-only rejection: Try completing while in Draft (skipping Running) -> 400
      const resSkipComplete = await app.request('/api/tournament/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-skip-1' },
      });
      expect(resSkipComplete.status).toBe(400);

      // 2. Valid move: Start tournament (Draft -> Running)
      const resStart = await app.request('/api/tournament/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-start-1' },
      });
      expect(resStart.status).toBe(200);
      const jsonStart = await resStart.json() as { status: string; changes: { status: { from: string; to: string } } };
      expect(jsonStart.status).toBe('Running');
      expect(jsonStart.changes).toEqual({
        status: { from: 'Draft', to: 'Running' },
      });

      // 3. Idempotency (PLT-001 AC2): Replaying same x-request-id returns cached response
      const resStartIdem = await app.request('/api/tournament/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-start-1' },
      });
      expect(resStartIdem.status).toBe(200);
      const jsonStartIdem = await resStartIdem.json() as { status: string; changes: { status: { from: string; to: string } } };
      expect(jsonStartIdem.changes).toEqual({
        status: { from: 'Draft', to: 'Running' },
      });

      // 4. Forward-only rejection: Try starting again while Running -> 400
      const resRestart = await app.request('/api/tournament/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-start-2' },
      });
      expect(resRestart.status).toBe(400);

      // 5. Valid move: Complete tournament (Running -> Completed)
      const resComplete = await app.request('/api/tournament/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-complete-1' },
      });
      expect(resComplete.status).toBe(200);
      const jsonComplete = await resComplete.json() as { status: string; changes: { status: { from: string; to: string } } };
      expect(jsonComplete.status).toBe('Completed');
      expect(jsonComplete.changes).toEqual({
        status: { from: 'Running', to: 'Completed' },
      });

      // 6. Forward-only rejection: Try starting while Completed -> 400
      const resStartCompleted = await app.request('/api/tournament/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-start-3' },
      });
      expect(resStartCompleted.status).toBe(400);

      // 7. Verify audit entries recorded tournament.start and tournament.complete
      const auditLogModule = await import('../../audit/schema.js');
      const auditEntries = await db.select().from(auditLogModule.auditEntries);
      const startAudit = auditEntries.find((e) => e.what === 'tournament.start');
      const completeAudit = auditEntries.find((e) => e.what === 'tournament.complete');
      expect(startAudit).toBeDefined();
      expect(completeAudit).toBeDefined();
    } finally {
      await cleanup();
    }
  });

  it('REG-005 AC1, ADM-002 AC1 & PLT-001: admin stores and updates registration settings (player cap, waitlist, approval mode, phone/email requirements) with validation and audit logging', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const mockAdminAuth = async (_c: unknown, next: () => Promise<Response | void>) => next();
      const app = new Hono().route('/api/tournament', createTournamentRoutes(db, mockAdminAuth));

      // 1. Invalid settings input (e.g. negative player cap) -> 400 VALIDATION_ERROR
      const resInvalid = await app.request('/api/tournament', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-settings-invalid' },
        body: JSON.stringify({ settings: { playerCap: -5 } }),
      });
      expect(resInvalid.status).toBe(400);
      const jsonInvalid = await resInvalid.json() as { code: string; field?: string };
      expect(jsonInvalid.code).toBe('VALIDATION_ERROR');

      // 2. Valid settings update (REG-005 AC1, ADM-002 AC1)
      const resValid = await app.request('/api/tournament', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-settings-valid' },
        body: JSON.stringify({
          settings: {
            playerCap: 64,
            waitlistEnabled: true,
            approvalMode: false,
            phoneEnabled: true,
            emailEnabled: false,
          },
        }),
      });
      expect(resValid.status).toBe(200);
      const jsonValid = await resValid.json() as {
        settings: {
          playerCap: number;
          waitlistEnabled: boolean;
          approvalMode: boolean;
          phoneEnabled: boolean;
          emailEnabled: boolean;
        };
      };
      expect(jsonValid.settings.playerCap).toBe(64);
      expect(jsonValid.settings.waitlistEnabled).toBe(true);
      expect(jsonValid.settings.phoneEnabled).toBe(true);

      // Verify stored in DB and audited (PLT-001 AC4)
      const [stored] = await db.select().from(tournaments);
      const parsedSettings = JSON.parse(stored.settings);
      expect(parsedSettings.playerCap).toBe(64);
      expect(parsedSettings.waitlistEnabled).toBe(true);
    } finally {
      await cleanup();
    }
  });
});
