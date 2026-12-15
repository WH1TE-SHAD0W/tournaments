import { Hono } from 'hono';
import { getAdminPlayers, addPlayerByHand } from './service.js';
import { validateRequest } from '../../lib/validator.js';
import { addPlayerSchema } from './validation.js';
import { createIdempotencyMiddleware } from '../idempotency/service.js';
import { ERROR_CODES, errorResponse } from '../../lib/errors.js';
import type { Db } from '../../lib/db.js';

export function createRegistrationRoutes(db: Db) {
  const idempotency = createIdempotencyMiddleware(db);

  return new Hono()
    .get('/', async (c) => {
      const status = c.req.query('status');
      const divisionId = c.req.query('divisionId');
      const q = c.req.query('q');
      try {
        const playersList = await getAdminPlayers(db, { status, divisionId, q });
        return c.json({ players: playersList });
      } catch (_err) {
        return errorResponse(c, 500, ERROR_CODES.INTERNAL_ERROR);
      }
    })
    .post('/', idempotency, validateRequest({ body: addPlayerSchema }), async (c) => {
      try {
        const body = await c.req.json();
        const actorWho = 'admin@tournaments.sk';
        const result = await addPlayerByHand(db, body, actorWho);
        return c.json(result, 201);
      } catch (_err) {
        return errorResponse(c, 500, ERROR_CODES.INTERNAL_ERROR);
      }
    });
}
