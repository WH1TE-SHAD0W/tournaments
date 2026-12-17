import { Hono } from 'hono';
import { getPublicTournament } from './service.js';
import { ERROR_CODES, errorResponse } from '../../lib/errors.js';
import type { Db } from '../../lib/db.js';

/** Up to 250 viewers load the summary; it changes only when an admin edits setup or starts a division. */
const SUMMARY_CACHE_CONTROL = 'public, max-age=10';

/** Public read endpoints (PLT-002): no login, public fields only (PRV-001). Mounted at `/api/public`. */
export function createPublicRoutes(db: Db) {
  return new Hono().get('/tournament', async (c) => {
    try {
      const summary = await getPublicTournament(db);
      if (!summary) {
        c.header('Cache-Control', 'no-store');
        return errorResponse(c, 404, ERROR_CODES.NOT_FOUND);
      }
      c.header('Cache-Control', SUMMARY_CACHE_CONTROL);
      return c.json(summary);
    } catch {
      c.header('Cache-Control', 'no-store');
      return errorResponse(c, 500, ERROR_CODES.INTERNAL_ERROR);
    }
  });
}
