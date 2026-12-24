import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { eq, inArray } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import { createApp } from '../../../app.js';
import { tournaments } from '../../tournament/schema.js';
import { createTournamentRoutes } from '../../tournament/routes.js';
import { players } from '../../registration/schema.js';
import { auditEntries } from '../../audit/schema.js';
import { groups, groupMemberships } from '../group-schema.js';
import { createDivisionsRoutes } from '../routes.js';
import { createDivisionsService } from '../service.js';

describe('DIV-004 AC3, REG-006 AC2-3 & PLT-001: Start a division; registration stays open', () => {
  it('DIV-004 AC3 & PLT-001 AC2, AC4: starting a division generates its groups, records start time, writes audit entry, and replays idempotently', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const tournamentId = 'current';
      await db.insert(tournaments).values({
        id: tournamentId,
        name: 'Slovenský pohár 2026',
        date: '2026-12-29',
        venue: 'Bratislava',
        status: 'Running',
        refereePinHash: 'dummyhash',
      });

      const app = registerErrorHandlers(
        new Hono().route('/api/divisions', createDivisionsRoutes(db)),
      );

      const service = createDivisionsService();
      const divId = randomUUID();
      await service.createDivision(db, {
        id: divId,
        tournamentId,
        name: 'Muži 18–35',
        minAge: 18,
        maxAge: 35,
        sexRule: 'male',
        groupSize: 3,
        qualifiersCount: 2,
        bracketMode: 'byes',
        tieDecider: 'head_to_head',
        bestOfOverrides: '{}',
        stage: 'pool',
      });

      const pIds: string[] = [];
      for (let i = 1; i <= 6; i++) {
        const pid = randomUUID();
        pIds.push(pid);
        await db.insert(players).values({ tournamentId: 'current',
          id: pid,
          name: `Hráč ${i}`,
          age: 20 + i,
          sex: 'M',
          status: 'active',
          source: 'admin',
          divisionId: divId,
          personalTokenHash: `token-start-${i}`, arrivedAt: new Date(),
        });
      }

      const startRes = await app.request(`/api/divisions/${divId}/start`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-request-id': 'req-div-start-1',
        },
        body: JSON.stringify({ seed: 42 }),
      });

      expect(startRes.status).toBe(200);
      const startBody = (await startRes.json()) as {
        division: { id: string; stage: string; startTime: string | null };
        groups: Array<{ id: string; name: string; locked: boolean }>;
        memberships: Array<{ id: string; groupId: string; playerId: string; position: number }>;
        lockedSummary: {
          groupsLocked: boolean;
          registrationClosed: boolean;
          startTimeRecorded: boolean;
        };
      };

      expect(startBody.division.id).toBe(divId);
      expect(startBody.division.stage).toBe('started');
      expect(startBody.division.startTime).not.toBeNull();
      expect(startBody.groups).toHaveLength(2);
      expect(startBody.memberships).toHaveLength(6);
      expect(startBody.lockedSummary).toEqual({
        groupsLocked: false,
        registrationClosed: false, // DIV-004 item 3 (#1317): starting never closes registration
        startTimeRecorded: true,
      });

      const dbGroups = await db.select().from(groups).where(eq(groups.divisionId, divId));
      expect(dbGroups).toHaveLength(2);
      const dbMemberships = await db.select().from(groupMemberships);
      expect(dbMemberships).toHaveLength(6);

      // PLT-001 AC4: Audit entry recorded
      const audits = await db.select().from(auditEntries);
      const startAudit = audits.find((a) => a.what === 'division.start');
      expect(startAudit).toBeDefined();

      // PLT-001 AC2: Idempotent replay with same request id returns first result and changes nothing
      const replayRes = await app.request(`/api/divisions/${divId}/start`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-request-id': 'req-div-start-1',
        },
        body: JSON.stringify({ seed: 999 }),
      });
      expect(replayRes.status).toBe(200);
      expect(replayRes.headers.get('x-idempotent-replay')).toBe('true');
      const replayBody = (await replayRes.json()) as typeof startBody;
      expect(replayBody.division.startTime).toBe(startBody.division.startTime);
      expect(replayBody.groups.map((g) => g.id)).toEqual(startBody.groups.map((g) => g.id));
    } finally {
      await cleanup();
    }
  });

  it('DIV-004 AC3 & REG-006 AC2, AC3: pool stays open for other divisions; late registrants are never auto-placed into a started or grouped division and only admin places them by hand', async () => {
    const oldDbUrl = process.env.DATABASE_URL;
    const { db, connectionString, cleanup } = await createTestDatabase();
    try {
      if (connectionString) {
        process.env.DATABASE_URL = connectionString;
      }

      const tournamentId = 'current';
      await db.insert(tournaments).values({
        id: tournamentId,
        name: 'Slovenský pohár 2026',
        date: '2026-12-29',
        venue: 'Bratislava',
        status: 'Running',
        refereePinHash: 'dummyhash',
      });

      const publicApp = createApp({ db });
      const adminApp = registerErrorHandlers(
        new Hono()
          .route('/api/tournament', createTournamentRoutes(db))
          .route('/api/divisions', createDivisionsRoutes(db)),
      );

      // Open public registration window
      const openRes = await adminApp.request('/api/tournament', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-open-reg' },
        body: JSON.stringify({ registrationAction: 'open' }),
      });
      expect(openRes.status).toBe(200);
      const { registrationKey } = (await openRes.json()) as { registrationKey: string };

      const service = createDivisionsService();
      const menDivId = randomUUID();
      const womenDivId = randomUUID();
      const kidsDivId = randomUUID();

      await service.createDivision(db, {
        id: menDivId,
        tournamentId,
        name: 'Muži 18–35',
        minAge: 18,
        maxAge: 35,
        sexRule: 'male',
        groupSize: 3,
        qualifiersCount: 2,
        bracketMode: 'byes',
        tieDecider: 'head_to_head',
        bestOfOverrides: '{}',
        stage: 'pool',
      });

      await service.createDivision(db, {
        id: womenDivId,
        tournamentId,
        name: 'Ženy',
        minAge: 18,
        maxAge: 120,
        sexRule: 'female',
        groupSize: 3,
        qualifiersCount: 2,
        bracketMode: 'byes',
        tieDecider: 'head_to_head',
        bestOfOverrides: '{}',
        stage: 'pool',
      });

      await service.createDivision(db, {
        id: kidsDivId,
        tournamentId,
        name: 'Deti',
        minAge: 0,
        maxAge: 17,
        sexRule: 'any',
        groupSize: 3,
        qualifiersCount: 2,
        bracketMode: 'byes',
        tieDecider: 'head_to_head',
        bestOfOverrides: '{}',
        stage: 'pool',
      });

      // Populate men division with 3 players and start it
      for (let i = 1; i <= 3; i++) {
        await db.insert(players).values({ tournamentId: 'current',
          id: randomUUID(),
          name: `Marek Starší ${i}`,
          age: 24,
          sex: 'M',
          status: 'active',
          source: 'admin',
          divisionId: menDivId,
          personalTokenHash: `tok-m-${i}`, arrivedAt: new Date(),
        });
      }

      const startMenRes = await adminApp.request(`/api/divisions/${menDivId}/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-start-men' },
        body: JSON.stringify({ seed: 11 }),
      });
      expect(startMenRes.status).toBe(200);

      // Also pre-generate groups on kids division via draw (still stage='pool' but groups exist!)
      for (let i = 1; i <= 3; i++) {
        await db.insert(players).values({ tournamentId: 'current',
          id: randomUUID(),
          name: `Jakub Žiak ${i}`,
          age: 12,
          sex: 'M',
          status: 'active',
          source: 'admin',
          divisionId: kidsDivId,
          personalTokenHash: `tok-k-${i}`, arrivedAt: new Date(),
        });
      }
      const drawKidsRes = await adminApp.request(`/api/divisions/${kidsDivId}/draw`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-draw-kids' },
        body: JSON.stringify({ seed: 22 }),
      });
      expect(drawKidsRes.status).toBe(200);

      // REG-006 AC2: Pool stays open while divisions are running -> late registrants register via public endpoint
      const lateManRes = await publicApp.request('/api/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-late-man' },
        body: JSON.stringify({
          name: 'Tomáš Neskoro',
          age: 25,
          sex: 'M',
          t: registrationKey,
          cfTurnstileToken: 'test-valid-turnstile-token',
        }),
      });
      expect(lateManRes.status).toBe(201);
      const lateManBody = (await lateManRes.json()) as {
        player: { id: string; divisionId: string | null };
      };
      expect(lateManBody.player.divisionId).toBeNull();

      const lateKidRes = await publicApp.request('/api/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-late-kid' },
        body: JSON.stringify({
          name: 'Lukáš Mladý',
          age: 13,
          sex: 'M',
          parentConsent: true,
          t: registrationKey,
          cfTurnstileToken: 'test-valid-turnstile-token',
        }),
      });
      expect(lateKidRes.status).toBe(201);
      const lateKidBody = (await lateKidRes.json()) as {
        player: { id: string; divisionId: string | null };
      };
      expect(lateKidBody.player.divisionId).toBeNull();

      const lateWomanRes = await publicApp.request('/api/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-late-woman' },
        body: JSON.stringify({
          name: 'Zuzana Nová',
          age: 26,
          sex: 'F',
          t: registrationKey,
          cfTurnstileToken: 'test-valid-turnstile-token',
        }),
      });
      expect(lateWomanRes.status).toBe(201);
      const lateWomanBody = (await lateWomanRes.json()) as {
        player: { id: string; divisionId: string | null };
      };
      expect(lateWomanBody.player.divisionId).toBeNull();

      // ADM-021: all three late registrants are ticked at the desk (a QR registration is not present until then).
      await db.update(players).set({ arrivedAt: new Date() }).where(inArray(players.id, [lateManBody.player.id, lateKidBody.player.id, lateWomanBody.player.id]));

      // REG-006 AC3: starting the open women's division (DIV-004 item 3) takes the late woman, and never places the late
      // registrants who fit only the started division (men) or the grouped one (kids).
      for (let i = 1; i <= 2; i++) {
        await db.insert(players).values({ tournamentId: 'current',
          id: randomUUID(),
          name: `Eva Hudáková ${i}`,
          age: 30,
          sex: 'F',
          status: 'active',
          source: 'admin',
          divisionId: null,
          personalTokenHash: `tok-w-${i}`, arrivedAt: new Date(),
        });
      }
      const startWomenRes = await adminApp.request(`/api/divisions/${womenDivId}/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-start-women' },
        body: JSON.stringify({ seed: 33 }),
      });
      expect(startWomenRes.status).toBe(200);
      const divisionOf = async (id: string) => (await db.select().from(players).where(eq(players.id, id)))[0]!.divisionId;
      expect(await divisionOf(lateWomanBody.player.id)).toBe(womenDivId);
      expect(await divisionOf(lateKidBody.player.id)).toBeNull();

      // Verify lateMan is still in the pool in DB
      const [lateManDb] = await db
        .select()
        .from(players)
        .where(eq(players.id, lateManBody.player.id));
      expect(lateManDb.divisionId).toBeNull();

      // REG-006 AC3: Only the admin places the late registrant into a started/grouped division by hand
      const [menGroup] = await db.select().from(groups).where(eq(groups.divisionId, menDivId));
      const manualMoveRes = await adminApp.request('/api/divisions/move-players', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-manual-move-late' },
        body: JSON.stringify({
          playerId: lateManBody.player.id,
          targetDivisionId: menDivId,
          targetGroupId: menGroup!.id, // DIV-014 item 3: a started division needs the group
        }),
      });
      expect(manualMoveRes.status).toBe(200);

      const [movedManDb] = await db
        .select()
        .from(players)
        .where(eq(players.id, lateManBody.player.id));
      expect(movedManDb.divisionId).toBe(menDivId);
    } finally {
      if (oldDbUrl === undefined) {
        delete process.env.DATABASE_URL;
      } else {
        process.env.DATABASE_URL = oldDbUrl;
      }
      await cleanup();
    }
  });

  it('DIV-004 AC3 & PLT-001 AC1: validates input, rejects missing/empty/already-started divisions, and generates groups when starting via stage endpoint', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const tournamentId = 'current';
      await db.insert(tournaments).values({
        id: tournamentId,
        name: 'Slovenský pohár 2026',
        date: '2026-12-29',
        venue: 'Bratislava',
        status: 'Running',
        refereePinHash: 'dummyhash',
      });

      const app = registerErrorHandlers(
        new Hono().route('/api/divisions', createDivisionsRoutes(db)),
      );

      // Unknown division -> 404 NOT_FOUND
      const notFoundRes = await app.request(`/api/divisions/${randomUUID()}/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-start-404' },
        body: JSON.stringify({}),
      });
      expect(notFoundRes.status).toBe(404);

      const service = createDivisionsService();
      const emptyDivId = randomUUID();
      await service.createDivision(db, {
        id: emptyDivId,
        tournamentId,
        name: 'Prázdna divízia',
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

      // Invalid seed type -> 400 VALIDATION_ERROR naming seed without echoing input
      const badBodyRes = await app.request(`/api/divisions/${emptyDivId}/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-start-bad-seed' },
        body: JSON.stringify({ seed: 'bad-seed-value' }),
      });
      expect(badBodyRes.status).toBe(400);
      const badBodyText = await badBodyRes.text();
      expect(badBodyText).not.toContain('bad-seed-value');
      const badBodyJson = JSON.parse(badBodyText) as { code: string; field?: string };
      expect(badBodyJson.code).toBe('VALIDATION_ERROR');
      expect(badBodyJson.field).toBe('seed');

      // Starting division with 0 active players -> 400 VALIDATION_ERROR
      const emptyRes = await app.request(`/api/divisions/${emptyDivId}/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-start-empty' },
        body: JSON.stringify({}),
      });
      expect(emptyRes.status).toBe(400);
      const emptyErr = (await emptyRes.json()) as { code: string };
      expect(emptyErr.code).toBe('VALIDATION_ERROR');

      // Add 3 players and start via PATCH /:id/stage -> generates groups and sets startTime
      for (let i = 1; i <= 3; i++) {
        await db.insert(players).values({ tournamentId: 'current',
          id: randomUUID(),
          name: `Hráč Stage ${i}`,
          age: 22,
          sex: 'M',
          status: 'active',
          source: 'admin',
          divisionId: emptyDivId,
          personalTokenHash: `tok-stg-${i}`, arrivedAt: new Date(),
        });
      }

      const stageStartRes = await app.request(`/api/divisions/${emptyDivId}/stage`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-stage-start' },
        body: JSON.stringify({ stage: 'started' }),
      });
      expect(stageStartRes.status).toBe(200);
      const stageBody = (await stageStartRes.json()) as {
        division: { stage: string; startTime: string | null };
      };
      expect(stageBody.division.stage).toBe('started');
      expect(stageBody.division.startTime).not.toBeNull();

      const generatedGroups = await db
        .select()
        .from(groups)
        .where(eq(groups.divisionId, emptyDivId));
      expect(generatedGroups).toHaveLength(1);

      // Re-starting an already started division via POST /:id/start -> 409 MATCH_LOCKED
      const doubleStartRes = await app.request(`/api/divisions/${emptyDivId}/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-double-start' },
        body: JSON.stringify({}),
      });
      expect(doubleStartRes.status).toBe(409);
      const doubleErr = (await doubleStartRes.json()) as { code: string };
      expect(doubleErr.code).toBe('MATCH_LOCKED');
    } finally {
      await cleanup();
    }
  });
});
