import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { eq } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import { tournaments } from '../../tournament/schema.js';
import { players } from '../../registration/schema.js';
import { createRegistrationRoutes } from '../../registration/routes.js';
import { auditEntries } from '../../audit/schema.js';
import { createDivisionsRoutes } from '../routes.js';
import { createDivisionsService } from '../service.js';

describe('DIV-002 AC2-3 & PLT-001: Accept or edit the suggested division split', () => {
  it('DIV-002 AC2 & PLT-001 AC2, AC4: suggestion assigns nothing until accepted; accepting assigns pool players with divisionManual=false, writes audit entry, and replays idempotently', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const tournamentId = 'current';
      await db.insert(tournaments).values({
        id: tournamentId,
        name: 'Slovenský pohár 2026',
        date: '2026-12-29',
        venue: 'Bratislava',
        status: 'Draft',
        refereePinHash: 'dummyhash',
      });

      const service = createDivisionsService();
      await service.createDefaultDivisions(db, tournamentId);

      const p1Id = randomUUID();
      const p2Id = randomUUID();
      await db.insert(players).values([
        {
          id: p1Id,
          name: 'Ján Kováč',
          age: 24,
          sex: 'M',
          status: 'active',
          source: 'qr',
          divisionId: null,
          personalTokenHash: 'tok-accept-1',
        },
        {
          id: p2Id,
          name: 'Mária Horváthová',
          age: 28,
          sex: 'F',
          status: 'active',
          source: 'qr',
          divisionId: null,
          personalTokenHash: 'tok-accept-2',
        },
      ]);

      const mockAdminAuth = async (_c: unknown, next: () => Promise<Response | void>) => next();
      const app = registerErrorHandlers(
        new Hono().route('/api/divisions', createDivisionsRoutes(db, mockAdminAuth)),
      );

      // Suggestion assigns nothing in DB (DIV-002 AC2)
      const sugRes = await app.request('/api/divisions/suggestion');
      expect(sugRes.status).toBe(200);
      const sugBody = (await sugRes.json()) as {
        assignments: Array<{ playerId: string; divisionId: string }>;
      };
      expect(sugBody.assignments).toHaveLength(2);

      const beforeAcceptPlayers = await db.select().from(players);
      expect(beforeAcceptPlayers.every((p) => p.divisionId === null)).toBe(true);

      // Accept the suggested split
      const acceptRes = await app.request('/api/divisions/suggestion/accept', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-request-id': 'req-accept-split-1',
        },
        body: JSON.stringify({}),
      });
      expect(acceptRes.status).toBe(200);
      const acceptBody = (await acceptRes.json()) as {
        assignedCount: number;
        manualCount: number;
        skippedManual: string[];
        assignments: Array<{ playerId: string; divisionId: string | null; manual: boolean }>;
      };
      expect(acceptBody.assignedCount).toBe(2);
      expect(acceptBody.manualCount).toBe(0);
      expect(acceptBody.skippedManual).toEqual([]);

      const [p1After] = await db.select().from(players).where(eq(players.id, p1Id));
      const [p2After] = await db.select().from(players).where(eq(players.id, p2Id));
      expect(p1After.divisionId).toBe(`${tournamentId}-men-18-35`);
      expect(p1After.divisionManual).toBe(false);
      expect(p2After.divisionId).toBe(`${tournamentId}-women`);
      expect(p2After.divisionManual).toBe(false);

      // PLT-001 AC4: Audit entry recorded without PII
      const audits = await db.select().from(auditEntries);
      const acceptAudit = audits.find((a) => a.what === 'division.accept_split');
      expect(acceptAudit).toBeDefined();
      expect(JSON.stringify(acceptAudit?.after)).not.toContain('Ján Kováč');

      // PLT-001 AC2: Idempotent replay
      const replayRes = await app.request('/api/divisions/suggestion/accept', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-request-id': 'req-accept-split-1',
        },
        body: JSON.stringify({}),
      });
      expect(replayRes.status).toBe(200);
      expect(replayRes.headers.get('x-idempotent-replay')).toBe('true');
      const replayBody = (await replayRes.json()) as typeof acceptBody;
      expect(replayBody.assignedCount).toBe(2);
    } finally {
      await cleanup();
    }
  });

  it('DIV-002 AC2, AC3: editing or ignoring suggestions stores edited overrides as manual and a later suggestion never overwrites manual moves', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const tournamentId = 'current';
      await db.insert(tournaments).values({
        id: tournamentId,
        name: 'Slovenský pohár 2026',
        date: '2026-12-29',
        venue: 'Bratislava',
        status: 'Draft',
        refereePinHash: 'dummyhash',
      });

      const service = createDivisionsService();
      await service.createDefaultDivisions(db, tournamentId);

      // Add a custom open division
      const customDivId = randomUUID();
      await service.createDivision(db, {
        id: customDivId,
        tournamentId,
        name: 'Open',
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

      const pAutoId = randomUUID();
      const pEditedId = randomUUID();
      const pIgnoredId = randomUUID();
      const pManualMovedId = randomUUID();
      const pEditedViaPlayerApiId = randomUUID();

      await db.insert(players).values([
        {
          id: pAutoId,
          name: 'Peter Auto',
          age: 22,
          sex: 'M',
          status: 'active',
          source: 'qr',
          divisionId: null,
          personalTokenHash: 'tok-m-1',
        },
        {
          id: pEditedId,
          name: 'Tomáš Upravený',
          age: 25,
          sex: 'M',
          status: 'active',
          source: 'qr',
          divisionId: null,
          personalTokenHash: 'tok-m-2',
        },
        {
          id: pIgnoredId,
          name: 'Lukáš Ignorovaný',
          age: 27,
          sex: 'M',
          status: 'active',
          source: 'qr',
          divisionId: null,
          personalTokenHash: 'tok-m-3',
        },
        {
          id: pManualMovedId,
          name: 'Marek Presunutý',
          age: 30,
          sex: 'M',
          status: 'active',
          source: 'admin',
          divisionId: null,
          personalTokenHash: 'tok-m-4',
        },
        {
          id: pEditedViaPlayerApiId,
          name: 'Zuzana Upravená',
          age: 29,
          sex: 'F',
          status: 'active',
          source: 'admin',
          divisionId: null,
          personalTokenHash: 'tok-m-5',
        },
      ]);

      const mockAdminAuth = async (_c: unknown, next: () => Promise<Response | void>) => next();
      const app = registerErrorHandlers(
        new Hono()
          .route('/api/divisions', createDivisionsRoutes(db, mockAdminAuth))
          .route('/api/admin/players', createRegistrationRoutes(db)),
      );

      // Manual move via POST /api/divisions/move-players -> stored as divisionManual=true
      const moveRes = await app.request('/api/divisions/move-players', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-manual-move-1' },
        body: JSON.stringify({
          playerId: pManualMovedId,
          targetDivisionId: customDivId,
        }),
      });
      expect(moveRes.status).toBe(200);
      const [movedDb] = await db.select().from(players).where(eq(players.id, pManualMovedId));
      expect(movedDb.divisionId).toBe(customDivId);
      expect(movedDb.divisionManual).toBe(true);

      // Default divisions have text ids (`current-women`), so a player edit must accept them too
      const defaultDivEditRes = await app.request(`/api/admin/players/${pEditedViaPlayerApiId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-player-default-div' },
        body: JSON.stringify({ divisionId: `${tournamentId}-women` }),
      });
      expect(defaultDivEditRes.status).toBe(200);
      const [defaultDivDb] = await db
        .select()
        .from(players)
        .where(eq(players.id, pEditedViaPlayerApiId));
      expect(defaultDivDb.divisionId).toBe(`${tournamentId}-women`);
      expect(defaultDivDb.divisionManual).toBe(true);

      // Manual edit via PATCH /api/admin/players/:id -> stored as divisionManual=true
      const playerEditRes = await app.request(`/api/admin/players/${pEditedViaPlayerApiId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-player-div-edit' },
        body: JSON.stringify({ divisionId: customDivId }),
      });
      expect(playerEditRes.status).toBe(200);
      const [editedViaApiDb] = await db
        .select()
        .from(players)
        .where(eq(players.id, pEditedViaPlayerApiId));
      expect(editedViaApiDb.divisionId).toBe(customDivId);
      expect(editedViaApiDb.divisionManual).toBe(true);

      // Accept edited split: pAuto accepted as suggested (men-18-35), pEdited overridden to customDivId, pIgnored omitted
      const acceptEditedRes = await app.request('/api/divisions/suggestion/accept', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-accept-edited' },
        body: JSON.stringify({
          assignments: [
            { playerId: pAutoId, divisionId: `${tournamentId}-men-18-35` },
            { playerId: pEditedId, divisionId: customDivId },
          ],
        }),
      });
      expect(acceptEditedRes.status).toBe(200);
      const acceptEditedBody = (await acceptEditedRes.json()) as {
        assignedCount: number;
        manualCount: number;
      };
      expect(acceptEditedBody.assignedCount).toBe(2);
      expect(acceptEditedBody.manualCount).toBe(1);

      const [autoDb] = await db.select().from(players).where(eq(players.id, pAutoId));
      const [editedDb] = await db.select().from(players).where(eq(players.id, pEditedId));
      const [ignoredDb] = await db.select().from(players).where(eq(players.id, pIgnoredId));
      expect(autoDb.divisionId).toBe(`${tournamentId}-men-18-35`);
      expect(autoDb.divisionManual).toBe(false);
      expect(editedDb.divisionId).toBe(customDivId);
      expect(editedDb.divisionManual).toBe(true);
      expect(ignoredDb.divisionId).toBeNull();
      expect(ignoredDb.divisionManual).toBe(false);

      // Change men-18-35 maxAge to 24 so pAuto still matches men-18-35 or re-assign to new rule;
      // actually narrow men-18-35 to minAge 26..35 so pAuto (age 22) falls through to Open (customDivId) on re-suggestion!
      await service.updateDivision(db, `${tournamentId}-men-18-35`, { minAge: 26, maxAge: 35 });

      // DIV-002 AC3: Re-run suggestion with includeAssigned=true -> excludes all divisionManual=true players
      const resugRes = await app.request('/api/divisions/suggestion?includeAssigned=true');
      expect(resugRes.status).toBe(200);
      const resugBody = (await resugRes.json()) as {
        assignments: Array<{ playerId: string; divisionId: string }>;
      };
      const suggestedPlayerIds = resugBody.assignments.map((a) => a.playerId);
      expect(suggestedPlayerIds).toContain(pAutoId);
      expect(suggestedPlayerIds).toContain(pIgnoredId);
      expect(suggestedPlayerIds).not.toContain(pEditedId);
      expect(suggestedPlayerIds).not.toContain(pManualMovedId);
      expect(suggestedPlayerIds).not.toContain(pEditedViaPlayerApiId);

      // Even if accept explicitly attempts to reassign a manual player, divisionManual=true is strictly excluded and never overwritten
      const reacceptRes = await app.request('/api/divisions/suggestion/accept', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-reaccept-split' },
        body: JSON.stringify({
          includeAssigned: true,
          assignments: [
            { playerId: pAutoId, divisionId: customDivId },
            { playerId: pManualMovedId, divisionId: `${tournamentId}-men-18-35` },
            { playerId: pEditedId, divisionId: `${tournamentId}-men-18-35` },
          ],
        }),
      });
      expect(reacceptRes.status).toBe(200);
      const reacceptBody = (await reacceptRes.json()) as {
        assignedCount: number;
        skippedManual: string[];
      };
      expect(reacceptBody.assignedCount).toBe(1);
      expect(reacceptBody.skippedManual).toContain(pManualMovedId);
      expect(reacceptBody.skippedManual).toContain(pEditedId);

      const [autoReassigned] = await db.select().from(players).where(eq(players.id, pAutoId));
      const [manualUnchanged] = await db
        .select()
        .from(players)
        .where(eq(players.id, pManualMovedId));
      const [editedUnchanged] = await db.select().from(players).where(eq(players.id, pEditedId));
      expect(autoReassigned.divisionId).toBe(customDivId);
      expect(autoReassigned.divisionManual).toBe(false);
      expect(manualUnchanged.divisionId).toBe(customDivId);
      expect(manualUnchanged.divisionManual).toBe(true);
      expect(editedUnchanged.divisionId).toBe(customDivId);
      expect(editedUnchanged.divisionManual).toBe(true);

      // Returning a manually moved player to the pool (divisionId: null) clears divisionManual=false
      const returnPoolRes = await app.request(`/api/admin/players/${pEditedViaPlayerApiId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-return-pool' },
        body: JSON.stringify({ divisionId: null }),
      });
      expect(returnPoolRes.status).toBe(200);
      const [returnedPoolDb] = await db
        .select()
        .from(players)
        .where(eq(players.id, pEditedViaPlayerApiId));
      expect(returnedPoolDb.divisionId).toBeNull();
      expect(returnedPoolDb.divisionManual).toBe(false);
    } finally {
      await cleanup();
    }
  });

  it('DIV-002 & PLT-001 AC1: rejects invalid payloads, duplicate players, non-active players, and unknown IDs', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const tournamentId = 'current';
      await db.insert(tournaments).values({
        id: tournamentId,
        name: 'Slovenský pohár 2026',
        date: '2026-12-29',
        venue: 'Bratislava',
        status: 'Draft',
        refereePinHash: 'dummyhash',
      });

      const service = createDivisionsService();
      await service.createDefaultDivisions(db, tournamentId);

      const activeId = randomUUID();
      const withdrawnId = randomUUID();
      await db.insert(players).values([
        {
          id: activeId,
          name: 'Adam Aktívny',
          age: 20,
          sex: 'M',
          status: 'active',
          source: 'admin',
          personalTokenHash: 'tok-v-1',
        },
        {
          id: withdrawnId,
          name: 'Filip Odhlásený',
          age: 20,
          sex: 'M',
          status: 'withdrawn',
          source: 'admin',
          personalTokenHash: 'tok-v-2',
        },
      ]);

      const mockAdminAuth = async (_c: unknown, next: () => Promise<Response | void>) => next();
      const app = registerErrorHandlers(
        new Hono().route('/api/divisions', createDivisionsRoutes(db, mockAdminAuth)),
      );

      // Invalid UUID in assignments -> 400 VALIDATION_ERROR without echoing input
      const badUuidRes = await app.request('/api/divisions/suggestion/accept', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-val-1' },
        body: JSON.stringify({
          assignments: [{ playerId: 'bad-player-uuid', divisionId: `${tournamentId}-kids` }],
        }),
      });
      expect(badUuidRes.status).toBe(400);
      const badUuidText = await badUuidRes.text();
      expect(badUuidText).not.toContain('bad-player-uuid');
      expect(JSON.parse(badUuidText)).toMatchObject({ code: 'VALIDATION_ERROR' });

      // Duplicate playerId -> 400 VALIDATION_ERROR
      const dupRes = await app.request('/api/divisions/suggestion/accept', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-val-2' },
        body: JSON.stringify({
          assignments: [
            { playerId: activeId, divisionId: `${tournamentId}-men-18-35` },
            { playerId: activeId, divisionId: `${tournamentId}-kids` },
          ],
        }),
      });
      expect(dupRes.status).toBe(400);
      expect(await dupRes.json()).toMatchObject({
        code: 'VALIDATION_ERROR',
        field: 'assignments',
      });

      // Withdrawn player -> 400 VALIDATION_ERROR
      const withdrawnRes = await app.request('/api/divisions/suggestion/accept', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-val-3' },
        body: JSON.stringify({
          assignments: [{ playerId: withdrawnId, divisionId: `${tournamentId}-men-18-35` }],
        }),
      });
      expect(withdrawnRes.status).toBe(400);
      expect(await withdrawnRes.json()).toMatchObject({
        code: 'VALIDATION_ERROR',
        field: 'assignments',
      });

      // Unknown player -> 404 NOT_FOUND
      const unknownPlayerRes = await app.request('/api/divisions/suggestion/accept', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-val-4' },
        body: JSON.stringify({
          assignments: [{ playerId: randomUUID(), divisionId: `${tournamentId}-men-18-35` }],
        }),
      });
      expect(unknownPlayerRes.status).toBe(404);

      // Unknown division -> 404 NOT_FOUND
      const unknownDivRes = await app.request('/api/divisions/suggestion/accept', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-val-5' },
        body: JSON.stringify({
          assignments: [{ playerId: activeId, divisionId: 'nonexistent-div' }],
        }),
      });
      expect(unknownDivRes.status).toBe(404);
    } finally {
      await cleanup();
    }
  });
});
