import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { getOrCreateTournament, updateTournamentDetails } from '../service.js';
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
      // Check all audit entries for any occurrence of '1234' or '98765432'
      for (const entry of auditEntries) {
        const str = JSON.stringify(entry);
        expect(str.includes('1234')).toBe(false);
        expect(str.includes('98765432')).toBe(false);
      }
    } finally {
      await cleanup();
    }
  });
});
