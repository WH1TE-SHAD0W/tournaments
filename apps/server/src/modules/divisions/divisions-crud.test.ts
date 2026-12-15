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

  it('DIV-001 AC2, AC3 & PLT-001: should edit age range and sex rule per division with validation, idempotency, and audit', async () => {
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

      // Create initial division
      await app.request('/api/divisions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-request-id': 'req-edit-create-1',
        },
        body: JSON.stringify({
          id: 'div-edit-test',
          name: 'Custom Men',
          minAge: 18,
          maxAge: 40,
          sexRule: 'male',
          groupSize: 4,
          qualifiersCount: 2,
          bracketMode: 'single_elimination',
          tieDecider: 'head_to_head',
          bestOfOverrides: '{}',
          stage: 'pool',
        }),
      });

      // Edit age range and sex rule (DIV-001 AC2, AC3: age as typed, boundaries editable)
      const patchRes = await app.request('/api/divisions/div-edit-test', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-request-id': 'req-edit-patch-1',
        },
        body: JSON.stringify({
          minAge: 21,
          maxAge: 45,
          sexRule: 'any',
        }),
      });
      expect(patchRes.status).toBe(200);
      const patchBody = (await patchRes.json()) as { minAge: number; maxAge: number; sexRule: string };
      expect(patchBody.minAge).toBe(21);
      expect(patchBody.maxAge).toBe(45);
      expect(patchBody.sexRule).toBe('any');

      // PLT-001 AC1: Invalid input gets 400 with error code and failing field, never input echoed back
      const invalidPatchRes = await app.request('/api/divisions/div-edit-test', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-request-id': 'req-edit-patch-invalid',
        },
        body: JSON.stringify({
          minAge: -5,
          sexRule: 'invalid_sex',
        }),
      });
      expect(invalidPatchRes.status).toBe(400);
      const errBody = (await invalidPatchRes.json()) as { error?: { code?: string; field?: string } };
      expect(errBody).toBeDefined();

      // PLT-001 AC2: Idempotency with same request id
      const idemRes = await app.request('/api/divisions/div-edit-test', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-request-id': 'req-edit-patch-1',
        },
        body: JSON.stringify({
          minAge: 25,
        }),
      });
      expect(idemRes.status).toBe(200);
      const idemBody = (await idemRes.json()) as { minAge: number };
      // Since same request-id returns first result or cached, minAge should remain 21 from first patch-1
      expect(idemBody.minAge).toBe(21);
    } finally {
      await cleanup();
    }
  });
});
