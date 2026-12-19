import type { Context } from 'hono';
import { eq } from 'drizzle-orm';
import { createMiddleware } from 'hono/factory';
import type { Db } from './db.js';
import type { DbExecutor } from './events.js';
import { ERROR_CODES, errorResponse } from './errors.js';
import { currentTournamentId } from './current-tournament.js';
import { divisions } from '../modules/divisions/schema.js';
import { issueFlags, matches } from '../modules/scoring/schema.js';
import { tables } from '../modules/tables/schema.js';
import { requireTournamentAccess, type TournamentEnv } from './tournament-access.js';
import { tournaments, type Tournament } from '../modules/tournament/schema.js';

/** The route parameter that names the tournament (`/api/admin/t/:tournamentId/…`, `/api/public/t/:tournamentId/…`). */
export const TOURNAMENT_PARAM = 'tournamentId';

/**
 * Console routers that act on one tournament (ADM-011 items 3 and 4, #1027). Mounted under
 * `/t/:tournamentId/…`, the request goes through the one access check (`requireTournamentAccess`):
 * the owner and platform admins get in, another organiser gets `403 FORBIDDEN`, an unknown id `404 NOT_FOUND`,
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

/** The route's tournament, or on the old mount the oldest tournament (`currentTournamentId`). */
export async function resolveTournamentId(c: Context, db: DbExecutor): Promise<string> {
  return routeTournamentId(c) ?? (await currentTournamentId(db));
}

/** What a route parameter names; each kind is read to the tournament it belongs to. */
export type ScopedKind = 'table' | 'match' | 'division' | 'flag';

/** The tournament of a table, match, division or flag; null when the row does not exist (or belongs to none). */
export async function tournamentOf(db: DbExecutor, kind: ScopedKind, id: string): Promise<string | null> {
  const d = db as Db;
  if (kind === 'table') {
    const [row] = await d.select({ t: tables.tournamentId }).from(tables).where(eq(tables.id, id)).limit(1);
    return row?.t ?? null;
  }
  if (kind === 'division') {
    const [row] = await d.select({ t: divisions.tournamentId }).from(divisions).where(eq(divisions.id, id)).limit(1);
    return row?.t ?? null;
  }
  if (kind === 'match') {
    const [row] = await d
      .select({ t: divisions.tournamentId })
      .from(matches)
      .innerJoin(divisions, eq(divisions.id, matches.divisionId))
      .where(eq(matches.id, id))
      .limit(1);
    return row?.t ?? null;
  }
  const [flag] = await d.select({ matchId: issueFlags.matchId, tableId: issueFlags.tableId }).from(issueFlags).where(eq(issueFlags.id, id)).limit(1);
  if (!flag) return null;
  if (flag.matchId) return tournamentOf(db, 'match', flag.matchId);
  if (flag.tableId) return tournamentOf(db, 'table', flag.tableId);
  return null;
}

/**
 * Refuses a request whose route parameter names a row of another tournament (ADM-011 item 4): an unknown id and
 * another tournament's id get the same `404 NOT_FOUND`, so nothing is revealed. Only under a route tournament;
 * on the old mount it lets everything through (the handler answers as before). Mount it after the parameter's
 * validation and before the idempotency middleware, so a refused request stores nothing.
 */
export function requireInTournament(db: Db, kind: ScopedKind, param: string) {
  return createMiddleware(async (c, next) => {
    const scope = routeTournamentId(c);
    if (scope === undefined) return next();
    const id = c.req.param(param);
    if (!id || (await tournamentOf(db, kind, id)) !== scope) {
      return errorResponse(c, 404, ERROR_CODES.NOT_FOUND);
    }
    return next();
  });
}
