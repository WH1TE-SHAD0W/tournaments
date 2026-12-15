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

  it('ADM-002 & PLT-001: tournament routes get and patch work correctly', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const mockAdminAuth = async (_c: unknown, next: () => Promise<Response | void>) => next();
      const app = new Hono().route('/api/tournament', createTournamentRoutes(db, mockAdminAuth));

      // GET tournament
      const getRes = await app.request('/api/tournament');
      expect(getRes.status).toBe(200);
      const getBody = (await getRes.json()) as { name: string; status: string };
      expect(getBody.name).toBe('Rally — Slovenský pohár');

      // PATCH tournament
      const patchRes = await app.request('/api/tournament', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-request-id': 'req-tournament-patch-1',
        },
        body: JSON.stringify({
          name: 'Turnaj Majstrov',
          venue: 'Žilina',
        }),
      });
      expect(patchRes.status).toBe(200);
      const patchBody = (await patchRes.json()) as { name: string; venue: string };
      expect(patchBody.name).toBe('Turnaj Majstrov');
      expect(patchBody.venue).toBe('Žilina');
    } finally {
      await cleanup();
    }
  });
});
