import { getPublicTournament } from './service.js';
import { getPublicStandings } from './standings.js';
import { getPublicMatches } from './matches.js';
import { getPublicBracket } from './bracket.js';
import { createPublicRouter, publicRoute } from './respond.js';
import { bracketQuerySchema, matchesQuerySchema, standingsQuerySchema } from './queries.js';
import { publicBracketSchema, publicMatchesSchema, publicStandingsSchema, publicTablesSchema, publicTournamentSchema } from './schemas.js';
import { validateRequest } from '../../lib/validator.js';
import { getTableSnapshot, getTablesSnapshot, publicTableSnapshotSchema, tableIdParamSchema } from '../live/service.js';
import type { Db } from '../../lib/db.js';
import type { Logger } from '../../lib/logger.js';
import { createPlayerPageRoutes } from './player-routes.js';
import { createPublicRegistrationRoutes } from '../registration/routes.js';

/**
 * Public read endpoints (PLT-002): no login, public fields only (PRV-001), never cached. Mounted at `/api/public`.
 * Input is validated first (`validateRequest`), then the shared wrapper builds, re-validates and sends the answer.
 */
export function createPublicRoutes(db: Db, logger?: Logger) {
  return createPublicRouter()
    .get('/tournament', publicRoute(publicTournamentSchema, () => getPublicTournament(db), logger))
    .get(
      '/standings',
      validateRequest({ query: standingsQuerySchema }),
      publicRoute(publicStandingsSchema, (c) => getPublicStandings(db, standingsQuerySchema.parse(c.req.query())), logger),
    )
    .get(
      '/matches',
      validateRequest({ query: matchesQuerySchema }),
      publicRoute(publicMatchesSchema, (c) => getPublicMatches(db, matchesQuerySchema.parse(c.req.query())), logger),
    )
    .get(
      '/bracket',
      validateRequest({ query: bracketQuerySchema }),
      publicRoute(publicBracketSchema, (c) => getPublicBracket(db, bracketQuerySchema.parse(c.req.query())), logger),
    )
    .get('/tables', publicRoute(publicTablesSchema, () => getTablesSnapshot(db), logger))
    .get('/tables/:id', validateRequest({ param: tableIdParamSchema }), publicRoute(publicTableSnapshotSchema, (c) => getTableSnapshot(db, c.req.param('id') ?? ''), logger))
    // REG-001 item 5, REG-003 item 5 (#1027): one tournament's registration form and personal link (DSH-001 item 6).
    .route('/t/:tournamentId/register', createPublicRegistrationRoutes(db))
    .route('/t/:tournamentId/player', createPlayerPageRoutes(db, logger));
}
