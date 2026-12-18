import type { Context } from 'hono';
import { eq } from 'drizzle-orm';
import { createMiddleware } from 'hono/factory';
import type { Db } from './db.js';
import { ERROR_CODES, errorResponse } from './errors.js';
import { requireTournamentAccess, type TournamentEnv } from './tournament-access.js';
import { tournaments, type Tournament } from '../modules/tournament/schema.js';

/** The route parameter that names the tournament (`/api/admin/t/:tournamentId/…`, `/api/public/t/:tournamentId/…`). */
export const TOURNAMENT_PARAM = 'tournamentId';

/**
 * Console routers that act on one tournament (ADM-011 items 3 and 4, #1027). Mounted under
 * `/t/:tournamentId/…`, the request goes through the one access check (`requireTournamentAccess`):
 * the owner and platform admins get in, anyone else gets the same `404 NOT_FOUND` as an unknown id,
 * and `c.get('tournament')` holds the checked row. Mounted without the parameter (the old fixed
 * routes `app.ts` still mounts behind `requirePlatformAdmin` until #1026 moves them) it lets the
 * request through with no tournament, and the services act on the current one as before.
 */
export function scopeConsoleToTournament(db: Db) {
  const check = requireTournamentAccess(db, TOURNAMENT_PARAM);
  return createMiddleware<TournamentEnv>(async (c, next) => {
    if (c.req.param(TOURNAMENT_PARAM) === undefined) return next();
    return check(c, next);
  });
}

/**
 * Public routers of one tournament (`/api/public/t/:tournamentId/…`, DSH-001, REG-001 item 5, REG-003
 * item 5). The tournament is loaded by its id; an unknown id answers `404 NOT_FOUND` and reveals
 * nothing. Without the parameter (the old `/api/register` and `/api/player` mounts) it lets the request
 * through with no tournament, as the console scope does.
 */
export function scopePublicToTournament(db: Db) {
  return createMiddleware<{ Variables: { tournament: Tournament } }>(async (c, next) => {
    const id = c.req.param(TOURNAMENT_PARAM);
    if (id === undefined) return next();
    const [row] = await db.select().from(tournaments).where(eq(tournaments.id, id)).limit(1);
    if (!row) return errorResponse(c, 404, ERROR_CODES.NOT_FOUND);
    c.set('tournament', row);
    return next();
  });
}

/** The tournament the scope middleware checked, or undefined on an old fixed route (the services then use the current one). */
export function routeTournament(c: Context): Tournament | undefined {
  return c.get('tournament' as never) as Tournament | undefined;
}

/** The id of `routeTournament(c)`, or undefined. */
export function routeTournamentId(c: Context): string | undefined {
  return routeTournament(c)?.id;
}
