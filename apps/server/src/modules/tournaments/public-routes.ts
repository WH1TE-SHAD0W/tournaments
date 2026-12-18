import type { Db } from '../../lib/db.js';
import type { Logger } from '../../lib/logger.js';
import { validateRequest } from '../../lib/validator.js';
import { createPublicRouter, publicRoute } from '../public/respond.js';
import { getPublicTournamentById, listPublicTournaments } from './service.js';
import { publicTournamentItemSchema, publicTournamentListSchema, tournamentIdParamSchema } from './validation.js';

/**
 * `/api/public/tournaments` (DSH-009, DSH-010, PRV-001 item 4): no login, never cached, each answer
 * checked against its strict public schema. The list holds the tournaments that are not archived; one
 * tournament by id answers for an archived one too and `404 NOT_FOUND` for an unknown or deleted id.
 */
export function createPublicTournamentsRoutes(db: Db, logger?: Logger) {
  return createPublicRouter()
    .get('/', publicRoute(publicTournamentListSchema, async () => ({ tournaments: await listPublicTournaments(db) }), logger))
    .get(
      '/:tournamentId',
      validateRequest({ param: tournamentIdParamSchema }),
      publicRoute(publicTournamentItemSchema, async (c) => {
        const row = await getPublicTournamentById(db, c.req.param('tournamentId') ?? '');
        return row ? { tournament: row } : null;
      }, logger),
    );
}
