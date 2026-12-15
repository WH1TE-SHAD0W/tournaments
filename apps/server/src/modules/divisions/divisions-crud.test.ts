import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../lib/test-db.js';
import { tournaments } from '../tournament/schema.js';
import { createDivisionsService } from './service.js';
import { createDivisionsRoutes } from './routes.js';
import { Hono } from 'hono';

describe('DIV-003: Divisions CRUD and locking', () => {
  it('DIV-003 AC1: should create, rename, and delete division while in pool stage', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const tournamentId = 'current';
      await db.insert(tournaments).values({
        id: tournamentId,
        name: 'Slovak Open 2026',
        date: '2026-12-29',
        venue: 'Bratislava',
        status: 'Draft',
        refereePinHash: 'dummyhash',
      });

      const service = createDivisionsService();

      // Create division
      const created = await service.createDivision(db, {
        id: 'div-men',
        tournamentId,
        name: 'Men Singles',
        minAge: 0,
        maxAge: 120,
        sexRule: 'any',
        groupSize: 4,
        qualifiersCount: 2,
        bracketMode: 'single_elimination',
        tieDecider: 'head_to_head',
        bestOfOverrides: '{}',
        stage: 'pool',
      });
      expect(created.name).toBe('Men Singles');

      // Rename division
      const updated = await service.updateDivision(db, 'div-men', {
        name: 'Men Singles Updated',
      });
      expect(updated.name).toBe('Men Singles Updated');

      // Delete division
      await service.deleteDivision(db, 'div-men');
      const list = await service.listDivisions(db, tournamentId);
      expect(list).toHaveLength(0);
    } finally {
      await cleanup();
    }
  });

  it('DIV-003 AC1/AC2: should prevent update or deletion when division is locked/started', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const tournamentId = 'current';
      await db.insert(tournaments).values({
        id: tournamentId,
        name: 'Slovak Open 2026',
        date: '2026-12-29',
        venue: 'Bratislava',
        status: 'Running',
        refereePinHash: 'dummyhash',
      });

      const service = createDivisionsService();

      await service.createDivision(db, {
        id: 'div-locked',
        tournamentId,
        name: 'Locked Division',
        minAge: 0,
        maxAge: 120,
        sexRule: 'any',
        groupSize: 4,
        qualifiersCount: 2,
        bracketMode: 'single_elimination',
        tieDecider: 'head_to_head',
        bestOfOverrides: '{}',
        stage: 'started',
      });

      // Update should fail (conflict/match locked)
      await expect(
        service.updateDivision(db, 'div-locked', { name: 'Attempt Rename' })
      ).rejects.toThrow();

      // Delete should fail
      await expect(
        service.deleteDivision(db, 'div-locked')
      ).rejects.toThrow();
    } finally {
      await cleanup();
    }
  });

  it('DIV-003 & PLT-001: divisions routes CRUD API endpoints work correctly', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const tournamentId = 'current';
      await db.insert(tournaments).values({
        id: tournamentId,
        name: 'Slovak Open 2026',
        date: '2026-12-29',
        venue: 'Bratislava',
        status: 'Draft',
        refereePinHash: 'dummyhash',
      });

      const mockAdminAuth = async (_c: unknown, next: () => Promise<Response | void>) => next();
      const app = new Hono().route('/api/divisions', createDivisionsRoutes(db, mockAdminAuth));

      // POST create division
      const createRes = await app.request('/api/divisions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-request-id': 'req-div-create-1',
        },
        body: JSON.stringify({
          id: 'div-api-1',
          name: 'API Division',
          minAge: 0,
          maxAge: 120,
          sexRule: 'any',
          groupSize: 4,
          qualifiersCount: 2,
          bracketMode: 'single_elimination',
          tieDecider: 'head_to_head',
          bestOfOverrides: '{}',
          stage: 'pool',
        }),
      });
      expect(createRes.status).toBe(201);

      // GET list divisions
      const getRes = await app.request('/api/divisions');
      expect(getRes.status).toBe(200);
      const getBody = (await getRes.json()) as Array<{ name: string }>;
      expect(getBody).toHaveLength(1);
      expect(getBody[0].name).toBe('API Division');

      // PATCH update division
      const patchRes = await app.request('/api/divisions/div-api-1', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-request-id': 'req-div-patch-1',
        },
        body: JSON.stringify({
          name: 'API Division Renamed',
        }),
      });
      expect(patchRes.status).toBe(200);

      // DELETE division
      const deleteRes = await app.request('/api/divisions/div-api-1', {
        method: 'DELETE',
        headers: {
          'x-request-id': 'req-div-delete-1',
        },
      });
      expect(deleteRes.status).toBe(200);
    } finally {
      await cleanup();
    }
  });
});
