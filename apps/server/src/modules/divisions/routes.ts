import type { Context } from 'hono';
import { Hono } from 'hono';
import type { Db } from '../../lib/db.js';
import { createDivisionsService } from './service.js';
import { createDivisionSchema, updateDivisionSchema, mergeDivisionsSchema, splitDivisionSchema, updateDivisionStageSchema, runDrawSchema, startDivisionSchema, movePlayersSchema, swapPlayersSchema, movePlayerSchema, lockGroupsSchema, acceptSplitSchema, placePlayerSchema, pinPlayerSchema, pinGroupSchema, divisionIdParamSchema } from './validation.js';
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

/**
 * Divisions router. It is mounted only under `/api/admin` (app.ts), whose admin middleware guards every
 * route here, including the reads; the router has no auth layer of its own.
 */
export function createDivisionsRoutes(db: Db) {
  const service = createDivisionsService();
  const idempotency = createIdempotencyMiddleware(db);

  return new Hono()
    // List divisions (admin only: the router is mounted under /api/admin)
    .get('/', async (c) => {
    const tournamentId = c.req.query('tournamentId') || undefined;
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
        smallDivisionChoice: div.smallDivisionChoice,
      }))
    );
  })

  // Admin create division
    .post(
    '/',
    idempotency,
    validateRequest({ body: createDivisionSchema }),
    async (c) => {
      const input = createDivisionSchema.parse(await c.req.json());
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
  )

  // Admin update (rename / reshape) division
    .patch(
    '/:id',
    idempotency,
    validateRequest({ body: updateDivisionSchema }),
    async (c) => {
      const id = c.req.param('id');
      const parsed = { data: updateDivisionSchema.parse(await c.req.json()) };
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
        smallDivisionChoice: updated.smallDivisionChoice,
      });
    }
  )

  // Admin delete division
    .delete(
    '/:id',
    idempotency,
    async (c) => {
      const id = c.req.param('id');
      await service.deleteDivision(db, id, actorOf(c));
      return c.json({ success: true });
    }
  )

  // Admin merge divisions (DIV-003)
    .post(
    '/merge',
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
  )

  // Admin move players between divisions (DIV-003)
    .post(
    '/move-players',
    idempotency,
    validateRequest({ body: movePlayersSchema }),
    async (c) => {
      const input = await c.req.json();
      const result = await service.movePlayersDivision(db, input, actorOf(c));
      return c.json(result);
    }
  )

  // Admin split division (DIV-003)
    .post(
    '/split',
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
  )

  // Admin get division suggestions (DIV-002)
    .get(
    '/suggestion',
    async (c) => {
      const tournamentId = c.req.query('tournamentId') || undefined;
      const includeAssigned = c.req.query('includeAssigned') === 'true';
      const suggestion = await service.getDivisionSuggestion(db, tournamentId, { includeAssigned });
      return c.json(suggestion);
    }
  )

  // Admin accept or edit the suggested division split (DIV-002 AC2-3, PLT-001)
    .post(
    '/suggestion/accept',
    idempotency,
    validateRequest({ body: acceptSplitSchema }),
    async (c) => {
      const contentType = c.req.header('content-type') || '';
      const input = contentType.includes('application/json') ? await c.req.json() : {};
      const result = await service.acceptDivisionSplit(db, input, actorOf(c));
      return c.json(result);
    }
  )

  // Admin groups board read: each group with its members, by position (DIV-007)
    .get(
    '/:id/groups',
    validateRequest({ param: divisionIdParamSchema }),
    async (c) => {
      const id = c.req.param('id') || '';
      return c.json(await service.listGroupsWithMembers(db, id));
    }
  )

  // Admin get division group sizes and small division options (DIV-005)
    .get(
    '/:id/group-sizes',
    async (c) => {
      const id = c.req.param('id') || '';
      const result = await service.getDivisionGroupSizes(db, id);
      return c.json(result);
    }
  )

  // Admin run or re-run group draw (DIV-006)
    .post(
    '/:id/draw',
    idempotency,
    validateRequest({ body: runDrawSchema }),
    async (c) => {
      const id = c.req.param('id') || '';
      const input = await c.req.json();
      const result = await service.runDivisionDraw(db, id, input, actorOf(c));
      return c.json(result);
    }
  )

  // Admin place a player in a group on purpose (DIV-006 AC2)
    .post(
    '/:id/place-player',
    idempotency,
    validateRequest({ body: placePlayerSchema }),
    async (c) => {
      const input = await c.req.json();
      return c.json(await service.placePlayerInGroup(db, c.req.param('id') || '', input, actorOf(c)));
    }
  )

  // Admin pin or unpin a player (DIV-006 AC2)
    .post(
    '/:id/pin-player',
    idempotency,
    validateRequest({ body: pinPlayerSchema }),
    async (c) => {
      const input = await c.req.json();
      return c.json(await service.setPlayerPin(db, c.req.param('id') || '', input, actorOf(c)));
    }
  )

  // Admin pin or unpin a whole group (DIV-006 AC2)
    .post(
    '/:id/pin-group',
    idempotency,
    validateRequest({ body: pinGroupSchema }),
    async (c) => {
      const input = await c.req.json();
      return c.json(await service.setGroupPin(db, c.req.param('id') || '', input, actorOf(c)));
    }
  )

  // Admin lock groups and generate Berger fixtures (DIV-008)
    .post(
    '/:id/lock',
    idempotency,
    validateRequest({ body: lockGroupsSchema }),
    async (c) => {
      const id = c.req.param('id') || '';
      const input = await c.req.json();
      const result = await service.lockDivisionGroupsAndGenerateFixtures(db, id, input, actorOf(c));
      return c.json(result);
    }
  )
  // Admin start a division: generates groups, closes division registration, records start time (DIV-004 AC3, REG-006 AC2-3)
    .post(
    '/:id/start',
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
        unevenWarning: result.unevenWarning,
        lockedSummary: result.lockedSummary,
      });
    }
  )

    .patch(
    '/:id/stage',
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
  )

  // Admin swap players between groups (DIV-007)
    .post(
    '/swap',
    idempotency,
    validateRequest({ body: swapPlayersSchema }),
    async (c) => {
      const input = await c.req.json();
      const result = await service.swapPlayers(db, input, actorOf(c));
      return c.json(result);
    }
  )

  // Admin move player between groups (DIV-007)
    .post(
    '/move',
    idempotency,
    validateRequest({ body: movePlayerSchema }),
    async (c) => {
      const input = await c.req.json();
      const result = await service.movePlayer(db, input, actorOf(c));
      return c.json(result);
    }
  );
}
