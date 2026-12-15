import { Hono } from 'hono';
import { getAdminPlayers } from './service.js';
import { ERROR_CODES, errorResponse } from '../../lib/errors.js';

export const registrationRoutes = new Hono()
  .get('/players', async (c) => {
    const status = c.req.query('status');
    const divisionId = c.req.query('divisionId');
    try {
      const playersList = await getAdminPlayers({ status, divisionId });
      return c.json({ players: playersList });
    } catch (_err) {
      return errorResponse(c, 500, ERROR_CODES.INTERNAL_ERROR);
    }
  });
