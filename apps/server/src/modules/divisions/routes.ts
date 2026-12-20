import type { Context } from 'hono';
import { Hono } from 'hono';
import type { Db } from '../../lib/db.js';
import { createDivisionsService } from './service.js';
import { createDivisionSchema, updateDivisionSchema, mergeDivisionsSchema, splitDivisionSchema, updateDivisionStageSchema, runDrawSchema, startDivisionSchema, movePlayersSchema, swapPlayersSchema, movePlayerSchema, lockGroupsSchema, acceptSplitSchema, placePlayerSchema, pinPlayerSchema, pinGroupSchema, nextPhaseSchema, divisionIdParamSchema, listDivisionsQuerySchema, divisionSuggestionQuerySchema } from './validation.js';
import { answerInTransaction, createIdempotencyMiddleware } from '../idempotency/service.js';
import type { Division } from './schema.js';
import { validateRequest, validBody, validQuery } from '../../lib/validator.js';
import { routeTournamentId, scopeConsoleToTournament } from '../../lib/tournament-scope.js';
import { namedIdsInTournament, str, strs } from './scope.js';

/**
 * The admin who made the request: the admin middleware puts the signed-in user on the context.
 * Falls back to the shared admin address only when a router is used without that middleware (tests).
 */
function actorOf(c: Context): string {
  const user = c.get('user' as never) as { email?: string } | undefined;
  return user?.email || 'admin@tournaments.sk';
}

/** The JSON of a created division (create and split answer the same fields). */
function createdDivisionJson(created: Division) {
  return {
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
    phase: created.phase,
  };
}

/**
 * Divisions router, mounted under `/api/admin` (app.ts), whose session middleware guards every route here.
 * Under `/api/admin/t/:tournamentId/divisions` it checks the tournament (owner or platform admin, else 404) and every
 * id a request names must belong to it (`namedIdsInTournament`). On the old fixed `/api/admin/divisions` mount (platform
 * admins only, until #1026 moves it) it acts on the current tournament as before.
 */
export function createDivisionsRoutes(db: Db) {
  const service = createDivisionsService();
  const idempotency = createIdempotencyMiddleware(db);
  // ADM-011 items 3 and 4 (#1027): every division, group and player a request names must be the route tournament's.
  // The picker reads the body `validateRequest` parsed with `schema` (#1208); a route without a body passes none.
  const own = (pick: Parameters<typeof namedIdsInTournament>[1], schema?: Parameters<typeof namedIdsInTournament>[2]) => namedIdsInTournament(db, pick, schema);
  const ownDivision = own((c) => ({ divisionIds: [c.req.param('id')] }));
  /** The route's tournament wins over a `tournamentId` in the query or the body (the old fixed mount keeps them). */
  const tournamentOf = (c: Context, given: string | undefined) => routeTournamentId(c) ?? given;

  return new Hono()
    // Under `/t/:tournamentId/divisions`: the owner or a platform admin only (requireTournamentAccess).
    .use('*', scopeConsoleToTournament(db))
    // List divisions (admin only: the router is mounted under /api/admin)
    .get('/', validateRequest({ query: listDivisionsQuerySchema }), async (c) => {
    const tournamentId = tournamentOf(c, validQuery(c, listDivisionsQuerySchema).tournamentId || undefined);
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
        qualifiersMode: div.qualifiersMode,
        bracketMode: div.bracketMode,
        tieDecider: div.tieDecider,
        bestOfOverrides: JSON.parse(div.bestOfOverrides),
        stage: div.stage,
        phase: div.phase,
        startTime: div.startTime,
        smallDivisionChoice: div.smallDivisionChoice,
      }))
    );
  })

  // DIV-012 item 3 (#1317): "Vytvoriť ďalšiu fázu", with a request id; one transaction and one audit entry (counts only).
    .post('/next-phase', idempotency, validateRequest({ body: nextPhaseSchema }), async (c) => {
      const parsed = validBody(c, nextPhaseSchema);
      const tournamentId = tournamentOf(c, parsed.tournamentId);
      const out = await answerInTransaction(c, db, 201, (tx) => service.createNextPhase(tx, tournamentId, actorOf(c)), (r) => r);
      return c.json(out.body, out.status);
    })

  // Admin create division
    .post(
    '/',
    idempotency,
    validateRequest({ body: createDivisionSchema }),
    async (c) => {
      const parsed = validBody(c, createDivisionSchema);
      const input = { ...parsed, tournamentId: tournamentOf(c, parsed.tournamentId) };
      // PLT-001 item 2 (#758): the division and the stored reply commit together.
      const out = await answerInTransaction(c, db, 201, (tx) => service.createDivision(tx, input, actorOf(c)), createdDivisionJson);
      return c.json(out.body, out.status);
    }
  )

  // Admin update (rename / reshape) division
    .patch(
    '/:id',
    idempotency,
    validateRequest({ body: updateDivisionSchema }),
    ownDivision,
    async (c) => {
      const id = c.req.param('id');
      const parsed = { data: validBody(c, updateDivisionSchema) };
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
    ownDivision,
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
    own((_c, b) => ({ divisionIds: [...strs(b.sourceDivisionIds), str(b.targetDivisionId)] }), mergeDivisionsSchema),
    async (c) => {
      const input = validBody(c, mergeDivisionsSchema);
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
    own((_c, b) => ({ playerIds: [...strs(b.playerIds), str(b.playerId)], divisionIds: [str(b.targetDivisionId)], groupIds: [str(b.targetGroupId)] }), movePlayersSchema),
    async (c) => {
      const input = validBody(c, movePlayersSchema);
      const result = await service.movePlayersDivision(db, input, actorOf(c));
      return c.json(result);
    }
  )

  // Admin split division (DIV-003)
    .post(
    '/split',
    idempotency,
    validateRequest({ body: splitDivisionSchema }),
    own((_c, b) => ({ divisionIds: [str(b.sourceDivisionId)], playerIds: strs(b.playerIds) }), splitDivisionSchema),
    async (c) => {
      const body = validBody(c, splitDivisionSchema);
      // The new division joins the route's tournament, whatever the body says.
      const input = routeTournamentId(c) ? { ...body, newDivision: { ...body.newDivision, tournamentId: routeTournamentId(c) } } : body;
      // PLT-001 item 2 (#758): the new division, the moved players and the stored reply commit together.
      const out = await answerInTransaction(c, db, 201, (tx) => service.splitDivision(tx, input, actorOf(c)), createdDivisionJson);
      return c.json(out.body, out.status);
    }
  )

  // Admin get division suggestions (DIV-002)
    .get(
    '/suggestion',
    validateRequest({ query: divisionSuggestionQuerySchema }),
    async (c) => {
      const query = validQuery(c, divisionSuggestionQuerySchema);
      const tournamentId = tournamentOf(c, query.tournamentId || undefined);
      const includeAssigned = query.includeAssigned === 'true';
      const suggestion = await service.getDivisionSuggestion(db, tournamentId, { includeAssigned });
      return c.json(suggestion);
    }
  )

  // Admin accept or edit the suggested division split (DIV-002 AC2-3, PLT-001)
    .post(
    '/suggestion/accept',
    idempotency,
    validateRequest({ body: acceptSplitSchema }),
    own((_c, b) => {
      const items = Array.isArray(b.assignments) ? (b.assignments as Array<Record<string, unknown>>) : [];
      return { playerIds: items.map((a) => str(a?.playerId)), divisionIds: items.map((a) => str(a?.divisionId)) };
    }, acceptSplitSchema),
    async (c) => {
      const body = validBody(c, acceptSplitSchema);
      const input = { ...body, tournamentId: tournamentOf(c, body.tournamentId) };
      const result = await service.acceptDivisionSplit(db, input, actorOf(c));
      return c.json(result);
    }
  )

  // Admin groups board read: each group with its members, by position (DIV-007)
    .get(
    '/:id/groups',
    validateRequest({ param: divisionIdParamSchema }),
    ownDivision,
    async (c) => {
      const id = c.req.param('id') || '';
      return c.json(await service.listGroupsWithMembers(db, id));
    }
  )

  // Admin get division group sizes and small division options (DIV-005)
    .get(
    '/:id/group-sizes',
    ownDivision,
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
    ownDivision,
    async (c) => {
      const id = c.req.param('id') || '';
      const input = validBody(c, runDrawSchema);
      // PLT-001 item 2 (#758): the drawn groups and the stored reply commit together (a repeat never draws again).
      const out = await answerInTransaction(c, db, 200, (tx) => service.runDivisionDraw(tx, id, input, actorOf(c)), (result) => result);
      return c.json(out.body, out.status);
    }
  )

  // Admin place a player in a group on purpose (DIV-006 AC2)
    .post(
    '/:id/place-player',
    idempotency,
    validateRequest({ body: placePlayerSchema }),
    own((c, b) => ({ divisionIds: [c.req.param('id')], playerIds: [str(b.playerId)], groupIds: [str(b.groupId)] }), placePlayerSchema),
    async (c) => {
      const input = validBody(c, placePlayerSchema);
      return c.json(await service.placePlayerInGroup(db, c.req.param('id') || '', input, actorOf(c)));
    }
  )

  // Admin pin or unpin a player (DIV-006 AC2)
    .post(
    '/:id/pin-player',
    idempotency,
    validateRequest({ body: pinPlayerSchema }),
    own((c, b) => ({ divisionIds: [c.req.param('id')], playerIds: [str(b.playerId)] }), pinPlayerSchema),
    async (c) => {
      const input = validBody(c, pinPlayerSchema);
      return c.json(await service.setPlayerPin(db, c.req.param('id') || '', input, actorOf(c)));
    }
  )

  // Admin pin or unpin a whole group (DIV-006 AC2)
    .post(
    '/:id/pin-group',
    idempotency,
    validateRequest({ body: pinGroupSchema }),
    own((c, b) => ({ divisionIds: [c.req.param('id')], groupIds: [str(b.groupId)] }), pinGroupSchema),
    async (c) => {
      const input = validBody(c, pinGroupSchema);
      return c.json(await service.setGroupPin(db, c.req.param('id') || '', input, actorOf(c)));
    }
  )

  // Admin lock groups and generate Berger fixtures (DIV-008)
    .post(
    '/:id/lock',
    idempotency,
    validateRequest({ body: lockGroupsSchema }),
    ownDivision,
    async (c) => {
      const id = c.req.param('id') || '';
      const input = validBody(c, lockGroupsSchema);
      // PLT-001 item 2 (#758): the fixtures and the stored reply commit together.
      const out = await answerInTransaction(c, db, 200, (tx) => service.lockDivisionGroupsAndGenerateFixtures(tx, id, input, actorOf(c)), (result) => result);
      return c.json(out.body, out.status);
    }
  )
  // Admin start a division: generates groups, closes division registration, records start time (DIV-004 AC3, REG-006 AC2-3)
    .post(
    '/:id/start',
    idempotency,
    validateRequest({ body: startDivisionSchema }),
    ownDivision,
    async (c) => {
      const id = c.req.param('id') || '';
      const input = validBody(c, startDivisionSchema);
      // PLT-001 item 2 (#758): the generated groups, the start and the stored reply commit together.
      const out = await answerInTransaction(c, db, 200, (tx) => service.startDivision(tx, id, input, actorOf(c)), (result) => ({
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
      }));
      return c.json(out.body, out.status);
    }
  )

    .patch(
    '/:id/stage',
    idempotency,
    validateRequest({ body: updateDivisionStageSchema }),
    ownDivision,
    async (c) => {
      const id = c.req.param('id');
      const input = validBody(c, updateDivisionStageSchema);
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
    own((_c, b) => ({ playerIds: [str(b.player1Id), str(b.player2Id)] }), swapPlayersSchema),
    async (c) => {
      const input = validBody(c, swapPlayersSchema);
      const result = await service.swapPlayers(db, input, actorOf(c));
      return c.json(result);
    }
  )

  // Admin move player between groups (DIV-007)
    .post(
    '/move',
    idempotency,
    validateRequest({ body: movePlayerSchema }),
    own((_c, b) => ({ playerIds: [str(b.playerId)], groupIds: [str(b.targetGroupId)] }), movePlayerSchema),
    async (c) => {
      const input = validBody(c, movePlayerSchema);
      const result = await service.movePlayer(db, input, actorOf(c));
      return c.json(result);
    }
  );
}
