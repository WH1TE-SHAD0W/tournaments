import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createTestDatabase } from '../../lib/test-db.js';
import { addClassicDivisions } from '../../lib/classic-divisions.test-util.js';
import { tournaments } from '../tournament/schema.js';
import { players } from '../registration/schema.js';
import { getAdminPlayers } from '../registration/service.js';
import { divisions } from './schema.js';
import { groupMemberships, groups } from './group-schema.js';
import { eq } from 'drizzle-orm';
import { auditEntries } from '../audit/schema.js';
import { createDivisionsService } from './service.js';
import { createDivisionsRoutes } from './routes.js';
import { registerErrorHandlers } from '../../lib/errors.js';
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
        bracketMode: 'byes',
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

  it('DIV-003 AC1: a division in the pool that still has a player (a withdrawn one too) is not deleted (#1115)', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await db.insert(tournaments).values({ id: 'current', name: 'Slovak Open 2026', date: '2026-12-29', venue: 'Bratislava', status: 'Draft', refereePinHash: 'dummyhash' });
      const service = createDivisionsService();
      await service.createDivision(db, {
        id: 'div-kept',
        tournamentId: 'current',
        name: 'Deti',
        minAge: 0,
        maxAge: 17,
        sexRule: 'any',
        groupSize: 4,
        qualifiersCount: 2,
        bracketMode: 'byes',
        tieDecider: 'head_to_head',
        bestOfOverrides: '{}',
        stage: 'pool',
      });
      await db.insert(players).values({ tournamentId: 'current', id: randomUUID(), name: 'Ján Novák', age: 12, sex: 'male', divisionId: 'div-kept', status: 'withdrawn', source: 'admin', personalTokenHash: 'dummy-hash' });

      await expect(service.deleteDivision(db, 'div-kept')).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });
      expect(await service.listDivisions(db, 'current')).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });

  it('DIV-003 AC1/AC2: should prevent deletion when division is started, and allow its rename (#794)', async () => {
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
        bracketMode: 'byes',
        tieDecider: 'head_to_head',
        bestOfOverrides: '{}',
        stage: 'started',
      });

      // Rename works in stage started until the groups lock (DIV-003 AC1, #794)
      const renamed = await service.updateDivision(db, 'div-locked', { name: 'Attempt Rename' });
      expect(renamed.name).toBe('Attempt Rename');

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

      const app = registerErrorHandlers(new Hono().route('/api/divisions', createDivisionsRoutes(db)));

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
          bracketMode: 'byes',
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

      const app = registerErrorHandlers(new Hono().route('/api/divisions', createDivisionsRoutes(db)));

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
          bracketMode: 'byes',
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

      // Verify audit entry recorded (PLT-001 AC4 / ADM-005)
      const auditRows = await db.select().from(auditEntries);
      const updateAudit = auditRows.find((r) => r.what === 'division.update');
      expect(updateAudit).toBeDefined();
      expect(updateAudit?.before).toBeDefined();
      expect(updateAudit?.after).toBeDefined();

      // PLT-001 AC1: Simultaneous invalid age range gets 400 VALIDATION_ERROR with code and failing field
      const invalidPatchRes = await app.request('/api/divisions/div-edit-test', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-request-id': 'req-edit-patch-invalid',
        },
        body: JSON.stringify({
          minAge: 50,
          maxAge: 20,
        }),
      });
      expect(invalidPatchRes.status).toBe(400);
      const errBody = (await invalidPatchRes.json()) as { code: string; field?: string };
      expect(errBody.code).toBe('VALIDATION_ERROR');
      expect(errBody.field).toBeDefined();

      // PLT-001 AC1: Partial invalid age range (minAge > current maxAge of 45) gets 400 VALIDATION_ERROR
      const partialInvalidRes = await app.request('/api/divisions/div-edit-test', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-request-id': 'req-edit-patch-partial-invalid',
        },
        body: JSON.stringify({
          minAge: 50,
        }),
      });
      expect(partialInvalidRes.status).toBe(400);
      const partialErrBody = (await partialInvalidRes.json()) as { code: string; field?: string };
      expect(partialErrBody.code).toBe('VALIDATION_ERROR');
      expect(partialErrBody.field).toBe('minAge');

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
      expect(idemBody.minAge).toBe(21);
    } finally {
      await cleanup();
    }
  });

  it('DIV-002 AC1, AC4, AC5 & PLT-001: should return suggested pool split and flag divisions with < 3 players', async () => {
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

      // The five classic divisions (DIV-001 item 1 starts a tournament with one since #1317)
      await addClassicDivisions(db, tournamentId);

      // Create custom division with uuid id so players.divisionId references it properly
      await db.insert(divisions).values({
        id: '123e4567-e89b-12d3-a456-426614174000',
        tournamentId,
        name: 'Assigned Div',
        minAge: 18,
        maxAge: 35,
        sexRule: 'male',
      });

      // Add pool players and one assigned player (who should be excluded from suggestion)
      const insertedPlayers = await db.insert(players).values([
        { tournamentId: 'current', name: 'Ján Kid', age: 12, sex: 'male', status: 'active', source: 'admin', personalTokenHash: 'h1', divisionId: null },
        { tournamentId: 'current', name: 'Zuzana Kid', age: 14, sex: 'female', status: 'active', source: 'admin', personalTokenHash: 'h2', divisionId: null },
        { tournamentId: 'current', name: 'Peter Men', age: 25, sex: 'male', status: 'active', source: 'admin', personalTokenHash: 'h3', divisionId: null },
        { tournamentId: 'current', name: 'Assigned Man', age: 30, sex: 'male', status: 'active', source: 'admin', personalTokenHash: 'h4', divisionId: '123e4567-e89b-12d3-a456-426614174000' as string },
      ]).returning({ id: players.id, name: players.name });

      const app = registerErrorHandlers(new Hono().route('/api/divisions', createDivisionsRoutes(db)));

      const res = await app.request('/api/divisions/suggestion', {
        headers: {
          'x-request-id': 'req-sug-1',
        },
      });
      expect(res.status).toBe(200);
      const data = (await res.json()) as {
        assignments: Array<{ playerId: string; divisionId: string }>;
        counts: Array<{ divisionId: string; count: number }>;
        unplaced: string[];
        flagged: string[];
        fitsTwo: string[];
      };

      // Only 3 pool players should be suggested (Assigned Man excluded)
      expect(data.assignments).toHaveLength(3);
      const assignedPlayerIds = data.assignments.map((a) => a.playerId);
      const assignedManRecord = insertedPlayers.find((p) => p.name === 'Assigned Man')!;
      expect(assignedPlayerIds).not.toContain(assignedManRecord.id);

      // Assert counts per division
      expect(data.counts).toBeDefined();
      const kidsCount = data.counts.find((c) => c.divisionId === `${tournamentId}-kids`)?.count;
      expect(kidsCount).toBe(2);

      // DIV-002 AC5: Peter (25) fits both 18–35 divisions; equal width, so the one listed first by
      // name ("Assigned Div" before "Muži 18–35") gets him, and he is flagged as fitting two.
      const peter = insertedPlayers.find((p) => p.name === 'Peter Men')!;
      expect(data.assignments.find((a) => a.playerId === peter.id)?.divisionId).toBe('123e4567-e89b-12d3-a456-426614174000');
      expect(data.fitsTwo).toEqual([peter.id]);
      const menCount = data.counts.find((c) => c.divisionId === `${tournamentId}-men-18-35`)?.count;
      expect(menCount).toBe(0);

      // Assert unplaced
      expect(data.unplaced).toHaveLength(0);

      // Kids has 2 players (< 3) -> should be flagged
      expect(data.flagged).toContain(`${tournamentId}-kids`);
      // Men 18-35 has 1 player (< 3) -> should be flagged
      expect(data.flagged).toContain(`${tournamentId}-men-18-35`);
    } finally {
      await cleanup();
    }
  });

  it('DIV-003 AC1 & AC3: should merge and split divisions while in pool stage, audit changes, and prevent operations when locked', async () => {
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

      const divSourceId = randomUUID();
      const divTargetId = randomUUID();
      const divLockedId = randomUUID();

      const service = createDivisionsService();
      await service.createDivision(db, {
        id: divSourceId,
        tournamentId,
        name: 'Source 1',
        minAge: 18,
        maxAge: 35,
        sexRule: 'any',
        groupSize: 4,
        qualifiersCount: 2,
        bracketMode: 'byes',
        tieDecider: 'head_to_head',
        bestOfOverrides: '{}',
        stage: 'pool',
      });
      await service.createDivision(db, {
        id: divTargetId,
        tournamentId,
        name: 'Target Div',
        minAge: 18,
        maxAge: 50,
        sexRule: 'any',
        groupSize: 4,
        qualifiersCount: 2,
        bracketMode: 'byes',
        tieDecider: 'head_to_head',
        bestOfOverrides: '{}',
        stage: 'pool',
      });
      await service.createDivision(db, {
        id: divLockedId,
        tournamentId,
        name: 'Locked Div',
        minAge: 18,
        maxAge: 50,
        sexRule: 'any',
        groupSize: 4,
        qualifiersCount: 2,
        bracketMode: 'byes',
        tieDecider: 'head_to_head',
        bestOfOverrides: '{}',
        stage: 'group_stage',
      });

      const p1 = await db.insert(players).values({ tournamentId: 'current',
        name: 'Hráč Jedva',
        age: 20,
        sex: 'male',
        status: 'active',
        source: 'admin',
        personalTokenHash: 'h10',
        divisionId: divSourceId,
      }).returning({ id: players.id });

      const app = registerErrorHandlers(new Hono().route('/api/divisions', createDivisionsRoutes(db)));

      // Try merge with locked division -> 409
      const lockedMergeRes = await app.request('/api/divisions/merge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-m-1' },
        body: JSON.stringify({
          sourceDivisionIds: [divLockedId],
          targetDivisionId: divTargetId,
        }),
      });
      expect(lockedMergeRes.status).toBe(409);

      // Successful merge of divSourceId into divTargetId
      const mergeRes = await app.request('/api/divisions/merge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-m-2' },
        body: JSON.stringify({
          sourceDivisionIds: [divSourceId],
          targetDivisionId: divTargetId,
        }),
      });
      expect(mergeRes.status).toBe(200);
      const mergedBody = (await mergeRes.json()) as { id: string };
      expect(mergedBody.id).toBe(divTargetId);

      // Verify player moved to divTargetId
      const playersList = await getAdminPlayers(db);
      const movedPlayer = playersList.find((p) => p.id === p1[0].id);
      expect(movedPlayer?.divisionId).toBe(divTargetId);

      // Test split division
      const splitRes = await app.request('/api/divisions/split', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-s-1' },
        body: JSON.stringify({
          sourceDivisionId: divTargetId,
          newDivision: {
            id: randomUUID(),
            tournamentId,
            name: 'Split New',
            minAge: 18,
            maxAge: 35,
            sexRule: 'any',
            groupSize: 4,
            qualifiersCount: 2,
            bracketMode: 'byes',
            tieDecider: 'head_to_head',
            bestOfOverrides: '{}',
            stage: 'pool',
          },
          playerIds: [p1[0].id],
        }),
      });
      expect(splitRes.status).toBe(201);
      const splitBody = (await splitRes.json()) as { id: string };

      // Verify player moved to split new division
      const updatedPlayers = await getAdminPlayers(db);
      const splitPlayer = updatedPlayers.find((p) => p.id === p1[0].id);
      expect(splitPlayer?.divisionId).toBe(splitBody.id);

      // Test validation: self-merge rejection (400 VALIDATION_ERROR)
      const selfMergeRes = await app.request('/api/divisions/merge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-sm-1' },
        body: JSON.stringify({
          sourceDivisionIds: [divTargetId],
          targetDivisionId: divTargetId,
        }),
      });
      expect(selfMergeRes.status).toBe(400);
      const selfMergeErr = (await selfMergeRes.json()) as { code: string; field?: string };
      expect(selfMergeErr.code).toBe('VALIDATION_ERROR');
      expect(selfMergeErr.field).toBe('targetDivisionId');

      // Test locked split rejection (409)
      await service.updateDivision(db, divTargetId, { stage: 'group_stage' });
      const lockedSplitRes = await app.request('/api/divisions/split', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-ls-1' },
        body: JSON.stringify({
          sourceDivisionId: divTargetId,
          newDivision: {
            id: randomUUID(),
            tournamentId,
            name: 'Split Locked',
            minAge: 18,
            maxAge: 35,
            sexRule: 'any',
            groupSize: 4,
            qualifiersCount: 2,
            bracketMode: 'byes',
            tieDecider: 'head_to_head',
            bestOfOverrides: '{}',
            stage: 'pool',
          },
          playerIds: [p1[0].id],
        }),
      });
      expect(lockedSplitRes.status).toBe(409);

      // Verify audit logs for division.merge and division.split
      const audits = await db.select().from(auditEntries);
      expect(audits.some((a) => a.what === 'division.merge')).toBe(true);
      expect(audits.some((a) => a.what === 'division.split')).toBe(true);

      // Verify x-request-id idempotency replay (PLT-001 AC2)
      const mergeIdemRes = await app.request('/api/divisions/merge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-m-2' },
        body: JSON.stringify({
          sourceDivisionIds: [divSourceId],
          targetDivisionId: divTargetId,
        }),
      });
      expect(mergeIdemRes.status).toBe(200);
      expect(mergeIdemRes.headers.get('x-idempotent-replay')).toBe('true');
    } finally {
      await cleanup();
    }
  });

  it('DIV-004 AC1, AC2 & PLT-001: should move a division through its stages independently, list locked summary, record start time, and prevent backward moves', async () => {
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

      const app = registerErrorHandlers(new Hono().route('/api/divisions', createDivisionsRoutes(db)));

      const service = createDivisionsService();
      // Create division in pool stage
      const divId = randomUUID();
      await service.createDivision(db, {
        id: divId,
        tournamentId,
        name: 'Open Division',
        minAge: 0,
        maxAge: 120,
        sexRule: 'any',
        groupSize: 4,
        qualifiersCount: 2,
        bracketMode: 'byes',
        tieDecider: 'head_to_head',
        bestOfOverrides: '{}',
        stage: 'pool',
      });

      // Move division from pool to started (DIV-004 AC1, AC2, AC3)
      const startRes = await app.request(`/api/divisions/${divId}/stage`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-request-id': 'req-stage-1',
        },
        body: JSON.stringify({ stage: 'started' }),
      });
      expect(startRes.status).toBe(200);
      const startBody = (await startRes.json()) as {
        division: { stage: string; startTime: string | null };
        lockedSummary: { groupsLocked: boolean; registrationClosed: boolean; startTimeRecorded: boolean };
      };
      expect(startBody.division.stage).toBe('started');
      expect(startBody.division.startTime).not.toBeNull();
      expect(startBody.lockedSummary.registrationClosed).toBe(false); // DIV-004 item 3 (#1317): registration stays open
      expect(startBody.lockedSummary.startTimeRecorded).toBe(true);

      // group_stage needs locked groups (DIV-008 AC1: only the lock moves the groups out of the draw)
      const unlockedStage = await app.request(`/api/divisions/${divId}/stage`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-stage-1b' },
        body: JSON.stringify({ stage: 'group_stage' }),
      });
      expect(unlockedStage.status).toBe(409);
      // Six players: a division whose groups hold fewer than 6 skips the bracket (BRK-001 item 4, #1321).
      const lockedGroupId = randomUUID();
      await db.insert(groups).values({ id: lockedGroupId, divisionId: divId, name: 'Skupina A', locked: true });
      const six = await db.insert(players).values(Array.from({ length: 6 }, (_, i) => ({
        tournamentId, name: `Hráč skupiny ${i + 1}`, age: 30, sex: 'M', divisionId: divId, personalTokenHash: `crud-stage-${divId}-${i}`,
      }))).returning();
      await db.insert(groupMemberships).values(six.map((pl, i) => ({ id: randomUUID(), groupId: lockedGroupId, playerId: pl.id, position: i + 1 })));

      // Move division to group_stage
      const groupRes = await app.request(`/api/divisions/${divId}/stage`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-request-id': 'req-stage-2',
        },
        body: JSON.stringify({ stage: 'group_stage' }),
      });
      expect(groupRes.status).toBe(200);
      const groupBody = (await groupRes.json()) as {
        division: { stage: string };
        lockedSummary: { groupsLocked: boolean };
      };
      expect(groupBody.division.stage).toBe('group_stage');
      expect(groupBody.lockedSummary.groupsLocked).toBe(true);

      // Move division to playoffs (DIV-004 AC4: independent stages)
      const playoffsRes = await app.request(`/api/divisions/${divId}/stage`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-request-id': 'req-stage-3',
        },
        body: JSON.stringify({ stage: 'playoffs' }),
      });
      expect(playoffsRes.status).toBe(200);
      const playoffsBody = (await playoffsRes.json()) as { division: { stage: string } };
      expect(playoffsBody.division.stage).toBe('playoffs');

      // Attempt moving backward from playoffs to pool (should fail with 400 VALIDATION_ERROR)
      const backwardRes = await app.request(`/api/divisions/${divId}/stage`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-request-id': 'req-stage-4',
        },
        body: JSON.stringify({ stage: 'pool' }),
      });
      expect(backwardRes.status).toBe(400);

      // Verify audit logs record division.update_stage
      const audits = await db.select().from(auditEntries);
      expect(audits.some((a) => a.what === 'division.update_stage')).toBe(true);
    } finally {
      await cleanup();
    }
  });

  it('DIV-005 AC1 & AC2: should compute division group sizes and small division options dynamically from current players until groups lock', async () => {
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

      const app = registerErrorHandlers(new Hono().route('/api/divisions', createDivisionsRoutes(db)));

      const divId = randomUUID();
      const service = createDivisionsService();
      await service.createDivision(db, {
        id: divId,
        tournamentId,
        name: 'Singles Division',
        minAge: 0,
        maxAge: 120,
        sexRule: 'any',
        groupSize: 4,
        qualifiersCount: 2,
        bracketMode: 'byes',
        tieDecider: 'head_to_head',
        bestOfOverrides: '{}',
        stage: 'pool',
      });

      // Insert 5 players into this division
      for (let i = 1; i <= 5; i++) {
        await db.insert(players).values({ tournamentId: 'current',
          id: randomUUID(),
          name: `Hráč ${i}`,
          age: 20,
          sex: 'M',
          divisionId: divId,
          personalTokenHash: `token-${i}`,
        });
      }

      // GET group sizes for division
      const res = await app.request(`/api/divisions/${divId}/group-sizes`);
      expect(res.status).toBe(200);
      const data = (await res.json()) as {
        playerCount: number;
        groupSizes: number[];
        smallDivisionOptions: string[];
      };
      expect(data.playerCount).toBe(5);
      expect(data.groupSizes).toEqual([5]); // fewer than 6 players or group size handling
      expect(data.smallDivisionOptions).toContain('one_group');

      // Add a 6th player and verify recalculation
      await db.insert(players).values({ tournamentId: 'current',
        id: randomUUID(),
        name: 'Hráč 6',
        age: 22,
        sex: 'M',
        divisionId: divId,
        personalTokenHash: 'token-6',
      });

      const res2 = await app.request(`/api/divisions/${divId}/group-sizes`);
      const data2 = (await res2.json()) as {
        playerCount: number;
        groupSizes: number[];
      };
      expect(data2.playerCount).toBe(6);
      expect(data2.groupSizes).toEqual([3, 3]); // target size 4 with 6 players yields two groups of 3
    } finally {
      await cleanup();
    }
  });
  it('DIV-006 AC1 & PLT-001: should run and re-run group draw via RUL-006 with seed, audit changes, and refuse when locked', async () => {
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

      const app = registerErrorHandlers(new Hono().route('/api/divisions', createDivisionsRoutes(db)));

      const divId = randomUUID();
      const service = createDivisionsService();
      await service.createDivision(db, {
        id: divId,
        tournamentId,
        name: 'Draw Division',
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

      // Insert 6 players into this division
      for (let i = 1; i <= 6; i++) {
        await db.insert(players).values({ tournamentId: 'current',
          id: randomUUID(),
          name: `Hráč ${i}`,
          age: 20,
          sex: 'M',
          divisionId: divId,
          personalTokenHash: `token-${i}`,
        });
      }

      // Run draw 1
      const drawRes1 = await app.request(`/api/divisions/${divId}/draw`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-request-id': 'req-draw-1',
        },
        body: JSON.stringify({ seed: 12345 }),
      });
      expect(drawRes1.status).toBe(200);
      const drawBody1 = (await drawRes1.json()) as {
        groups: Array<{ id: string; name: string }>;
        memberships: Array<{ playerId: string; groupId: string }>;
      };
      expect(drawBody1.groups.length).toBeGreaterThan(0);
      expect(drawBody1.memberships).toHaveLength(6);

      // Re-run draw 2 (DIV-006 AC1: re-run as often as needed before groups lock)
      const drawRes2 = await app.request(`/api/divisions/${divId}/draw`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-request-id': 'req-draw-2',
        },
        body: JSON.stringify({ seed: 54321 }),
      });
      expect(drawRes2.status).toBe(200);
      const drawBody2 = (await drawRes2.json()) as {
        memberships: Array<{ playerId: string; groupId: string }>;
      };
      expect(drawBody2.memberships).toHaveLength(6);

      // Lock a group and test refusal (409)
      await db.update(groups).set({ locked: true }).where(eq(groups.divisionId, divId));

      const drawResLocked = await app.request(`/api/divisions/${divId}/draw`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-request-id': 'req-draw-3',
        },
        body: JSON.stringify({ seed: 99999 }),
      });
      expect(drawResLocked.status).toBe(409);

      // Verify audit logs record division.draw
      const audits = await db.select().from(auditEntries);
      expect(audits.some((a) => a.what === 'division.draw')).toBe(true);
    } finally {
      await cleanup();
    }
  });

  it('DIV-007 AC1, AC2, AC4 & PLT-001: should swap and move players between groups with uneven warnings and locked refusal', async () => {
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
        name: 'Swap Division',
        minAge: 0,
        maxAge: 120,
        sexRule: 'any',
        groupSize: 2,
        groupCount: 2,
        qualifiersCount: 2,
        bracketMode: 'byes',
        tieDecider: 'head_to_head',
        bestOfOverrides: '{}',
        stage: 'pool',
      });

      // Insert 6 players so RUL-005 produces 2 groups of 3
      const p1Id = randomUUID();
      const p2Id = randomUUID();
      const p3Id = randomUUID();
      const p4Id = randomUUID();
      const p5Id = randomUUID();
      const p6Id = randomUUID();

      await db.insert(players).values({ tournamentId: 'current', id: p1Id, name: 'Jan Novák', age: 20, sex: 'M', divisionId: divId, personalTokenHash: 'hash1' });
      await db.insert(players).values({ tournamentId: 'current', id: p2Id, name: 'Peter Kováč', age: 22, sex: 'M', divisionId: divId, personalTokenHash: 'hash2' });
      await db.insert(players).values({ tournamentId: 'current', id: p3Id, name: 'Mária Horváthová', age: 25, sex: 'F', divisionId: divId, personalTokenHash: 'hash3' });
      await db.insert(players).values({ tournamentId: 'current', id: p4Id, name: 'Anna Varga', age: 28, sex: 'F', divisionId: divId, personalTokenHash: 'hash4' });
      await db.insert(players).values({ tournamentId: 'current', id: p5Id, name: 'Jozef Mrkva', age: 30, sex: 'M', divisionId: divId, personalTokenHash: 'hash5' });
      await db.insert(players).values({ tournamentId: 'current', id: p6Id, name: 'Eva Králiková', age: 32, sex: 'F', divisionId: divId, personalTokenHash: 'hash6' });

      // Run draw to populate groups & memberships
      const drawRes = await app.request(`/api/divisions/${divId}/draw`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-draw' },
        body: JSON.stringify({ seed: 42 }),
      });
      expect(drawRes.status).toBe(200);
      const drawBody = (await drawRes.json()) as {
        groups: Array<{ id: string; name: string }>;
        memberships: Array<{ id: string; playerId: string; groupId: string }>;
      };
      expect(drawBody.groups.length).toBe(2);
      expect(drawBody.memberships.length).toBe(6);

      const m1 = drawBody.memberships[0];
      const m2 = drawBody.memberships[1];

      // DIV-007 AC1: Swap two players
      const swapRes = await app.request('/api/divisions/swap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-swap' },
        body: JSON.stringify({ player1Id: m1.playerId, player2Id: m2.playerId }),
      });
      expect(swapRes.status).toBe(200);
      const swapBody = (await swapRes.json()) as { success: boolean; unevenWarning?: string };
      expect(swapBody.success).toBe(true);

      // DIV-007 AC2: Move one player to another group (potentially causing uneven sizes and unevenWarning)
      const moveRes = await app.request('/api/divisions/move', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-move' },
        body: JSON.stringify({ playerId: m1.playerId, targetGroupId: drawBody.groups[1].id }),
      });
      expect(moveRes.status).toBe(200);
      const moveBody = (await moveRes.json()) as { success: boolean; unevenWarning?: string };
      expect(moveBody.success).toBe(true);
      expect(moveBody.unevenWarning).toBe('UNEVEN_GROUP_SIZES'); // DIV-007 AC4

      // Test refusal (409) when group is locked
      await db.update(groups).set({ locked: true }).where(eq(groups.id, drawBody.groups[0].id));
      await db.update(groups).set({ locked: true }).where(eq(groups.id, drawBody.groups[1].id));
      const moveLockedRes = await app.request('/api/divisions/move', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-move-locked' },
        body: JSON.stringify({ playerId: m2.playerId, targetGroupId: drawBody.groups[0].id }),
      });
      expect(moveLockedRes.status).toBe(409);

      // Verify audit logs record swap and move
      const audits = await db.select().from(auditEntries);
      expect(audits.some((a) => a.what === 'division.swap_players')).toBe(true);
      expect(audits.some((a) => a.what === 'division.move_player')).toBe(true);
    } finally {
      await cleanup();
    }
  });
});
