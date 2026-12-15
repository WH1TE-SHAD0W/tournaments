import type { Context, Next } from 'hono';
import { Hono } from 'hono';
import type { Db } from '../../lib/db.js';
import { createDivisionsService } from './service.js';
import { createDivisionSchema, updateDivisionSchema } from './validation.js';
import { createIdempotencyMiddleware } from '../idempotency/service.js';
import { validateRequest } from '../../lib/validator.js';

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
      const created = await service.createDivision(db, input);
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
      const updated = await service.updateDivision(db, id, parsed.data);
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
      await service.deleteDivision(db, id);
      return c.json({ success: true });
    }
  );

  // Admin get division suggestions (DIV-002)
  app.get(
    '/suggestion',
    adminAuthMiddleware,
    async (c) => {
      const tournamentId = c.req.query('tournamentId') || 'current';
      const suggestion = await service.getDivisionSuggestion(db, tournamentId);
      return c.json(suggestion);
    }
  );

  return app;
}
