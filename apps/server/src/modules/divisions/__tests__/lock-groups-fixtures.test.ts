import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createTestDatabase } from '../../../lib/test-db.js';
import { tournaments } from '../../tournament/schema.js';
import { players } from '../../registration/schema.js';
import { divisions } from '../schema.js';
import { matches } from '../../scoring/schema.js';
import { eq } from 'drizzle-orm';
import { auditEntries } from '../../audit/schema.js';
import { createDivisionsService } from '../service.js';
import { createDivisionsRoutes } from '../routes.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import { Hono } from 'hono';

describe('DIV-008 & PLT-001: Lock division groups and generate Berger fixtures', () => {
  it('DIV-008 AC1, AC3 & PLT-001: should lock groups, move division to group_stage, generate Berger fixtures, and audit', async () => {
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
      const app = new Hono();
      app.route('/api/divisions', createDivisionsRoutes(db));
      registerErrorHandlers(app);

      const divId = randomUUID();
      await service.createDivision(db, {
        id: divId,
        tournamentId,
        name: 'Lock Division',
        minAge: 0,
        maxAge: 120,
        sexRule: 'any',
        groupSize: 3,
        qualifiersCount: 2,
        bracketMode: 'byes',
        tieDecider: 'head_to_head',
        bestOfOverrides: '{}',
        stage: 'pool',
      });

      // Insert 3 players
      const p1 = randomUUID();
      const p2 = randomUUID();
      const p3 = randomUUID();

      await db.insert(players).values({ tournamentId: 'current', id: p1, name: 'Hráč 1', age: 20, sex: 'M', divisionId: divId, personalTokenHash: 'h1', arrivedAt: new Date() });
      await db.insert(players).values({ tournamentId: 'current', id: p2, name: 'Hráč 2', age: 22, sex: 'M', divisionId: divId, personalTokenHash: 'h2', arrivedAt: new Date() });
      await db.insert(players).values({ tournamentId: 'current', id: p3, name: 'Hráč 3', age: 25, sex: 'M', divisionId: divId, personalTokenHash: 'h3', arrivedAt: new Date() });

      // Run draw to create groups and memberships
      const drawRes = await app.request(`/api/divisions/${divId}/draw`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-draw' },
        body: JSON.stringify({ seed: 100 }),
      });
      expect(drawRes.status).toBe(200);

      // Lock groups and generate fixtures
      const lockRes = await app.request(`/api/divisions/${divId}/lock`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-lock' },
        body: JSON.stringify({}),
      });
      expect(lockRes.status).toBe(200);
      const lockBody = (await lockRes.json()) as {
        groups: Array<{ id: string; name: string; locked: boolean }>;
        matchesCount: number;
      };
      expect(lockBody.groups.every((g) => g.locked)).toBe(true);
      expect(lockBody.matchesCount).toBeGreaterThan(0);

      // Verify division stage is group_stage
      const [divCheck] = await db.select().from(divisions).where(eq(divisions.id, divId));
      expect(divCheck.stage).toBe('group_stage');

      // Verify matches created in DB
      const createdMatches = await db.select().from(matches).where(eq(matches.divisionId, divId));
      expect(createdMatches.length).toBe(lockBody.matchesCount);

      // Verify audit entries
      const audits = await db.select().from(auditEntries);
      expect(audits.some((a: { what: string }) => a.what === 'division.lock_groups')).toBe(true);
    } finally {
      await cleanup();
    }
  });
});
