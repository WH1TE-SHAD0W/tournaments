import { z } from 'zod';
import type { Context } from 'hono';
import { createMiddleware } from 'hono/factory';
import { getPublicTournament } from './service.js';
import { getPublicStandings } from './standings.js';
import { getPublicMatches } from './matches.js';
import { getPublicBracket } from './bracket.js';
import { getPublicProgress } from './progress.js';
import { createPublicRouter, publicRoute } from './respond.js';
import { bracketQuerySchema, matchesQuerySchema, standingsQuerySchema } from './queries.js';
import { publicBracketSchema, publicMatchesSchema, publicProgressSchema, publicStandingsSchema, publicTablesSchema, publicTournamentSchema } from './schemas.js';
import { validateRequest, validQuery } from '../../lib/validator.js';
import { ERROR_CODES, errorResponse } from '../../lib/errors.js';
import { tournamentOf } from '../../lib/tournament-scope.js';
import { getTournamentSummary } from '../tournament/service.js';
import { getTableSnapshot, getTablesSnapshot, publicTableSnapshotSchema, tableIdParamSchema } from '../live/service.js';
import type { BlobStore } from '../../lib/blob-store.js';
import type { Db } from '../../lib/db.js';
import type { Logger } from '../../lib/logger.js';
import { createPlayerPageRoutes } from './player-routes.js';
import { createPublicRegistrationRoutes } from '../registration/routes.js';
import { createPublicSponsorRoutes } from '../sponsors/public-routes.js';

/** A tournament id in a public path (ADM-002 item 4 makes 10 of `a`–`z`, `0`–`9`; older ids are kept). */
export const publicTournamentParamSchema = z.object({ tournamentId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/) });

/** The path's tournament id; only read after `publicTournamentParamSchema` checked it. */
function tournamentParam(c: Context): string {
  return c.req.param('tournamentId') ?? '';
}

/**
 * The tournament named in the path must exist (DSH-010, API side): an unknown or deleted id is `404 NOT_FOUND`.
 * An archived tournament keeps its public reads (ADM-012 item 1).
 */
function requirePublicTournament(db: Db) {
  return createMiddleware(async (c, next) => {
    if (!(await getTournamentSummary(db, tournamentParam(c)))) return errorResponse(c, 404, ERROR_CODES.NOT_FOUND);
    return next();
  });
}

/**
 * The public reads of one tournament under `/api/public/t/:tournamentId/…` (DSH-001 items 5 and 6): each shows that
 * tournament's data only. A table of another tournament is `404`, as an unknown one.
 */
function createTournamentPublicRoutes(db: Db, store: BlobStore | null, logger?: Logger) {
  return createPublicRouter()
    .use('*', validateRequest({ param: publicTournamentParamSchema }), requirePublicTournament(db))
    .get('/tournament', publicRoute(publicTournamentSchema, (c) => getPublicTournament(db, tournamentParam(c)), logger))
    .get('/progress', publicRoute(publicProgressSchema, (c) => getPublicProgress(db, tournamentParam(c)), logger))
    .get(
      '/standings',
      validateRequest({ query: standingsQuerySchema }),
      publicRoute(publicStandingsSchema, (c) => getPublicStandings(db, validQuery(c, standingsQuerySchema), tournamentParam(c)), logger),
    )
    .get(
      '/matches',
      validateRequest({ query: matchesQuerySchema }),
      publicRoute(publicMatchesSchema, (c) => getPublicMatches(db, validQuery(c, matchesQuerySchema), tournamentParam(c)), logger),
    )
    .get(
      '/bracket',
      validateRequest({ query: bracketQuerySchema }),
      publicRoute(publicBracketSchema, (c) => getPublicBracket(db, validQuery(c, bracketQuerySchema), tournamentParam(c)), logger),
    )
    .get('/tables', publicRoute(publicTablesSchema, (c) => getTablesSnapshot(db, undefined, tournamentParam(c)), logger))
    .get(
      '/tables/:id',
      validateRequest({ param: tableIdParamSchema }),
      publicRoute(publicTableSnapshotSchema, async (c) => {
        const tableId = c.req.param('id') ?? '';
        if ((await tournamentOf(db, 'table', tableId)) !== tournamentParam(c)) return null;
        return getTableSnapshot(db, tableId);
      }, logger),
    )
    // SPN-004, SPN-005: the sponsors and their logos; the only public reads here that may be cached.
    .route('/sponsors', createPublicSponsorRoutes(db, { store, logger }));
}

/**
 * Public read endpoints (PLT-002): no login, public fields only (PRV-001), never cached
 * except the sponsors (SPN-004 item 3, SPN-005 item 3). Mounted at `/api/public`.
 * Input is validated first (`validateRequest`), then the shared wrapper builds, re-validates and sends the answer.
 * The tournament-less reads act on the current tournament until the web moves under `/t/<id>` (#1030).
 */
export function createPublicRoutes(db: Db, options: { blobStore?: BlobStore | null; logger?: Logger } = {}) {
  const { blobStore = null, logger } = options;
  return createPublicRouter()
    .route('/t/:tournamentId', createTournamentPublicRoutes(db, blobStore, logger))
    .get('/tournament', publicRoute(publicTournamentSchema, () => getPublicTournament(db), logger))
    .get(
      '/standings',
      validateRequest({ query: standingsQuerySchema }),
      publicRoute(publicStandingsSchema, (c) => getPublicStandings(db, validQuery(c, standingsQuerySchema)), logger),
    )
    .get(
      '/matches',
      validateRequest({ query: matchesQuerySchema }),
      publicRoute(publicMatchesSchema, (c) => getPublicMatches(db, validQuery(c, matchesQuerySchema)), logger),
    )
    .get(
      '/bracket',
      validateRequest({ query: bracketQuerySchema }),
      publicRoute(publicBracketSchema, (c) => getPublicBracket(db, validQuery(c, bracketQuerySchema)), logger),
    )
    .get('/tables', publicRoute(publicTablesSchema, () => getTablesSnapshot(db), logger))
    .get('/tables/:id', validateRequest({ param: tableIdParamSchema }), publicRoute(publicTableSnapshotSchema, (c) => getTableSnapshot(db, c.req.param('id') ?? ''), logger))
    // REG-001 item 5, REG-003 item 5 (#1027): one tournament's registration form and personal link (DSH-001 item 6).
    .route('/t/:tournamentId/register', createPublicRegistrationRoutes(db))
    .route('/t/:tournamentId/player', createPlayerPageRoutes(db, logger));
}
