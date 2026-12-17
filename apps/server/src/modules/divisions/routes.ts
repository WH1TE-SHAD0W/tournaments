import type { Context, Next } from 'hono';
import { Hono } from 'hono';
import type { Db } from '../../lib/db.js';
import { createDivisionsService } from './service.js';
import { createDivisionSchema, updateDivisionSchema, mergeDivisionsSchema, splitDivisionSchema, updateDivisionStageSchema, runDrawSchema, startDivisionSchema, movePlayersSchema, swapPlayersSchema, movePlayerSchema, lockGroupsSchema, acceptSplitSchema, placePlayerSchema, pinPlayerSchema, pinGroupSchema } from './validation.js';
import { createIdempotencyMiddleware } from '../idempotency/service.js';
import { validateRequest } from '../../lib/validator.js';

/**
 * The admin who made the request: the admin middleware puts the signed-in user on the context.
 * Falls back to the shared admin address only when a router is used without that middleware (tests).
 */
function actorOf(c: Context): string {
  const user = c.get('user' as never) as { email?: string } | undefined;
  return user?.email || 'admin@tournaments.sk';
}

export function createDivisionsRoutes(db: Db, adminAuthMiddleware: (c: Context, next: Next) => Promise<Response | void>) {
  const service = createDivisionsService();
  const idempotency = createIdempotencyMiddleware(db);
  const app = new Hono();

  // Public list divisions
  app.get('/', async (c) => {
    const tournamentId = c.req.query('tournamentId') || 'current';
    const list = await service.listDivisions(db, tournamentId);
    return c.json(
      list.map((div) => ({
        id: div.id,
        tournamentId: div.tournamentId,
        name: div.name,
        minAge: div.minAge,
        maxAge: div.maxAge,
        sexRule: div.sexRule,
        groupSize: div.groupSize,
        groupCount: div.groupCount,
        qualifiersCount: div.qualifiersCount,
        bracketMode: div.bracketMode,
        tieDecider: div.tieDecider,
        bestOfOverrides: JSON.parse(div.bestOfOverrides),
        stage: div.stage,
        startTime: div.startTime,
      }))
    );
  });

  // Admin create division
  app.post(
    '/',
    adminAuthMiddleware,
    idempotency,
    validateRequest({ body: createDivisionSchema }),
    async (c) => {
      const input = await c.req.json();
      const created = await service.createDivision(db, input, actorOf(c));
      return c.json({
        id: created.id,
        tournamentId: created.tournamentId,
        name: created.name,
        minAge: created.minAge,
        maxAge: created.maxAge,
        sexRule: created.sexRule,
        groupSize: created.groupSize,
        groupCount: created.groupCount,
        qualifiersCount: created.qualifiersCount,
        bracketMode: created.bracketMode,
        tieDecider: created.tieDecider,
        bestOfOverrides: JSON.parse(created.bestOfOverrides),
        stage: created.stage,
      }, 201);
    }
  );

  // Admin update (rename / reshape) division
  app.patch(
    '/:id',
    adminAuthMiddleware,
    idempotency,
    async (c) => {
      const id = c.req.param('id');
      const rawJson = await c.req.json();
      const parsed = updateDivisionSchema.safeParse(rawJson);
      if (!parsed.success) {
        throw parsed.error;
      }
      const updated = await service.updateDivision(db, id, parsed.data, actorOf(c));
      return c.json({
        id: updated.id,
        tournamentId: updated.tournamentId,
        name: updated.name,
        minAge: updated.minAge,
        maxAge: updated.maxAge,
        sexRule: updated.sexRule,
        groupSize: updated.groupSize,
        groupCount: updated.groupCount,
        qualifiersCount: updated.qualifiersCount,
        bracketMode: updated.bracketMode,
        tieDecider: updated.tieDecider,
        bestOfOverrides: JSON.parse(updated.bestOfOverrides),
        stage: updated.stage,
      });
    }
  );

  // Admin delete division
  app.delete(
    '/:id',
    adminAuthMiddleware,
    idempotency,
    async (c) => {
      const id = c.req.param('id');
      await service.deleteDivision(db, id, actorOf(c));
      return c.json({ success: true });
    }
  );

  // Admin merge divisions (DIV-003)
  app.post(
    '/merge',
    adminAuthMiddleware,
    idempotency,
    validateRequest({ body: mergeDivisionsSchema }),
    async (c) => {
      const input = await c.req.json();
      const merged = await service.mergeDivisions(db, input, actorOf(c));
      return c.json({
        id: merged.id,
        tournamentId: merged.tournamentId,
        name: merged.name,
        minAge: merged.minAge,
        maxAge: merged.maxAge,
        sexRule: merged.sexRule,
        groupSize: merged.groupSize,
        groupCount: merged.groupCount,
        qualifiersCount: merged.qualifiersCount,
        bracketMode: merged.bracketMode,
        tieDecider: merged.tieDecider,
        bestOfOverrides: JSON.parse(merged.bestOfOverrides),
        stage: merged.stage,
      });
    }
  );

  // Admin move players between divisions (DIV-003)
  app.post(
    '/move-players',
    adminAuthMiddleware,
    idempotency,
    validateRequest({ body: movePlayersSchema }),
    async (c) => {
      const input = await c.req.json();
      const result = await service.movePlayersDivision(db, input, actorOf(c));
      return c.json(result);
    }
  );

  // Admin split division (DIV-003)
  app.post(
    '/split',
    adminAuthMiddleware,
    idempotency,
    validateRequest({ body: splitDivisionSchema }),
    async (c) => {
      const input = await c.req.json();
      const split = await service.splitDivision(db, input, actorOf(c));
      return c.json({
        id: split.id,
        tournamentId: split.tournamentId,
        name: split.name,
        minAge: split.minAge,
        maxAge: split.maxAge,
        sexRule: split.sexRule,
        groupSize: split.groupSize,
        groupCount: split.groupCount,
        qualifiersCount: split.qualifiersCount,
        bracketMode: split.bracketMode,
        tieDecider: split.tieDecider,
        bestOfOverrides: JSON.parse(split.bestOfOverrides),
        stage: split.stage,
      }, 201);
    }
  );

  // Admin get division suggestions (DIV-002)
  app.get(
    '/suggestion',
    adminAuthMiddleware,
    async (c) => {
      const tournamentId = c.req.query('tournamentId') || 'current';
      const includeAssigned = c.req.query('includeAssigned') === 'true';
      const suggestion = await service.getDivisionSuggestion(db, tournamentId, { includeAssigned });
      return c.json(suggestion);
    }
  );

  // Admin accept or edit the suggested division split (DIV-002 AC2-3, PLT-001)
  app.post(
    '/suggestion/accept',
    adminAuthMiddleware,
    idempotency,
    validateRequest({ body: acceptSplitSchema }),
    async (c) => {
      const contentType = c.req.header('content-type') || '';
      const input = contentType.includes('application/json') ? await c.req.json() : {};
      const result = await service.acceptDivisionSplit(db, input, actorOf(c));
      return c.json(result);
    }
  );

  // Admin get division group sizes and small division options (DIV-005)
  app.get(
    '/:id/group-sizes',
    adminAuthMiddleware,
    async (c) => {
      const id = c.req.param('id') || '';
      const result = await service.getDivisionGroupSizes(db, id);
      return c.json(result);
    }
  );

  // Admin run or re-run group draw (DIV-006)
  app.post(
    '/:id/draw',
    adminAuthMiddleware,
    idempotency,
    validateRequest({ body: runDrawSchema }),
    async (c) => {
      const id = c.req.param('id') || '';
      const input = await c.req.json();
      const result = await service.runDivisionDraw(db, id, input, actorOf(c));
      return c.json(result);
    }
  );

  // Admin place a player in a group on purpose (DIV-006 AC2)
  app.post(
    '/:id/place-player',
    adminAuthMiddleware,
    idempotency,
    validateRequest({ body: placePlayerSchema }),
    async (c) => {
      const input = await c.req.json();
      return c.json(await service.placePlayerInGroup(db, c.req.param('id') || '', input, actorOf(c)));
    }
  );

  // Admin pin or unpin a player (DIV-006 AC2)
  app.post(
    '/:id/pin-player',
    adminAuthMiddleware,
    idempotency,
    validateRequest({ body: pinPlayerSchema }),
    async (c) => {
      const input = await c.req.json();
      return c.json(await service.setPlayerPin(db, c.req.param('id') || '', input, actorOf(c)));
    }
  );

  // Admin pin or unpin a whole group (DIV-006 AC2)
  app.post(
    '/:id/pin-group',
    adminAuthMiddleware,
    idempotency,
    validateRequest({ body: pinGroupSchema }),
    async (c) => {
      const input = await c.req.json();
      return c.json(await service.setGroupPin(db, c.req.param('id') || '', input, actorOf(c)));
    }
  );

  // Admin lock groups and generate Berger fixtures (DIV-008)
  app.post(
    '/:id/lock',
    adminAuthMiddleware,
    idempotency,
    validateRequest({ body: lockGroupsSchema }),
    async (c) => {
      const id = c.req.param('id') || '';
      const input = await c.req.json();
      const result = await service.lockDivisionGroupsAndGenerateFixtures(db, id, input, actorOf(c));
      return c.json(result);
    }
  );
  // Admin start a division: generates groups, closes division registration, records start time (DIV-004 AC3, REG-006 AC2-3)
  app.post(
    '/:id/start',
    adminAuthMiddleware,
    idempotency,
    validateRequest({ body: startDivisionSchema }),
    async (c) => {
      const id = c.req.param('id') || '';
      const contentType = c.req.header('content-type') || '';
      const input = contentType.includes('application/json') ? await c.req.json() : {};
      const result = await service.startDivision(db, id, input, actorOf(c));
      return c.json({
        division: {
          id: result.division.id,
          tournamentId: result.division.tournamentId,
          name: result.division.name,
          minAge: result.division.minAge,
          maxAge: result.division.maxAge,
          sexRule: result.division.sexRule,
          groupSize: result.division.groupSize,
          groupCount: result.division.groupCount,
          qualifiersCount: result.division.qualifiersCount,
          bracketMode: result.division.bracketMode,
          tieDecider: result.division.tieDecider,
          bestOfOverrides: JSON.parse(result.division.bestOfOverrides),
          stage: result.division.stage,
          startTime: result.division.startTime,
        },
        groups: result.groups,
        memberships: result.memberships,
        lockedSummary: result.lockedSummary,
      });
    }
  );

  app.patch(
    '/:id/stage',
    adminAuthMiddleware,
    idempotency,
    validateRequest({ body: updateDivisionStageSchema }),
    async (c) => {
      const id = c.req.param('id');
      const input = await c.req.json();
      const result = await service.updateDivisionStage(db, id, input, actorOf(c));
      return c.json({
        division: {
          id: result.division.id,
          tournamentId: result.division.tournamentId,
          name: result.division.name,
          minAge: result.division.minAge,
          maxAge: result.division.maxAge,
          sexRule: result.division.sexRule,
          groupSize: result.division.groupSize,
          groupCount: result.division.groupCount,
          qualifiersCount: result.division.qualifiersCount,
          bracketMode: result.division.bracketMode,
          tieDecider: result.division.tieDecider,
          bestOfOverrides: JSON.parse(result.division.bestOfOverrides),
          stage: result.division.stage,
          startTime: result.division.startTime,
        },
        lockedSummary: result.lockedSummary,
      });
    }
  );

  // Admin swap players between groups (DIV-007)
  app.post(
    '/swap',
    adminAuthMiddleware,
    idempotency,
    validateRequest({ body: swapPlayersSchema }),
    async (c) => {
      const input = await c.req.json();
      const result = await service.swapPlayers(db, input, actorOf(c));
      return c.json(result);
    }
  );

  // Admin move player between groups (DIV-007)
  app.post(
    '/move',
    adminAuthMiddleware,
    idempotency,
    validateRequest({ body: movePlayerSchema }),
    async (c) => {
      const input = await c.req.json();
      const result = await service.movePlayer(db, input, actorOf(c));
      return c.json(result);
    }
  );

  return app;
}
