import { Hono } from 'hono';
import { getPublicTournament } from './service.js';
import { publicRoute } from './respond.js';
import { publicTournamentSchema } from './schemas.js';
import type { Db } from '../../lib/db.js';
import type { Logger } from '../../lib/logger.js';

/** Public read endpoints (PLT-002): no login, public fields only (PRV-001), never cached. Mounted at `/api/public`. */
export function createPublicRoutes(db: Db, logger?: Logger) {
  return new Hono().get('/tournament', publicRoute(publicTournamentSchema, () => getPublicTournament(db), logger));
}
