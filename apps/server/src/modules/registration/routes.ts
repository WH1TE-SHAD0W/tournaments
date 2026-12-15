import { Hono } from 'hono';
import { getAdminPlayers } from './service.js';
import { ERROR_CODES, errorResponse } from '../../lib/errors.js';
import type { Db } from '../../lib/db.js';

export function createRegistrationRoutes(db: Db) {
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
    });
}
