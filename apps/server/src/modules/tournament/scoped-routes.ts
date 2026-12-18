import { Hono } from 'hono';
import type { Db } from '../../lib/db.js';
import { createDivisionsRoutes } from '../divisions/routes.js';
import { createRegistrationRoutes } from '../registration/routes.js';
import { requireTournamentAccess, type TournamentEnv } from '../../lib/tournament-access.js';

/**
 * `/api/admin/t/:tournamentId/*`: the console routes about one tournament (ADM-011 items 3 and 4,
 * ADR 0016). `requireTournamentAccess` runs once for every route here, so the owner and any platform
 * admin pass and anyone else gets `404 NOT_FOUND`; each handler reads the checked row with
 * `c.get('tournament')` and scopes every query by its id. The module routers are added here by the
 * issues that move them per tournament (#1027: players, divisions; #1028: tables, flags, playoffs,
 * audit, exports, matches); app.ts mounts this router once.
 */
export function createTournamentScopedRoutes(db: Db) {
  return new Hono<TournamentEnv>()
    .use('*', requireTournamentAccess(db))
    .route('/players', createRegistrationRoutes(db))
    .route('/divisions', createDivisionsRoutes(db));
}
