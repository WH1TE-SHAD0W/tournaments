import { eq } from 'drizzle-orm';
import { createMiddleware } from 'hono/factory';
import type { Db } from './db.js';
import { ERROR_CODES, errorResponse } from './errors.js';
import type { ConsoleEnv, ConsoleUser } from './admin-middleware.js';
import { tournaments, type Tournament } from '../modules/tournament/schema.js';

/** Hono environment of a console router under a tournament id: `c.get('tournament')` is the checked row. */
export interface TournamentEnv {
  Variables: ConsoleEnv['Variables'] & { tournament: Tournament };
}

/** True when `user` may act on `tournament`: its owner, or any platform admin (ADM-010 item 1, ADM-011 item 4). */
export function canAccessTournament(user: Pick<ConsoleUser, 'id' | 'role'>, tournament: Pick<Tournament, 'ownerId'>): boolean {
  return user.role === 'platform_admin' || (tournament.ownerId !== null && tournament.ownerId === user.id);
}

/**
 * The one per-tournament access check every console route about a tournament goes through (ADR 0016,
 * ADM-011 item 4). It reads the tournament id from the route parameter `param` (default
 * `tournamentId`), loads the row and lets through its owner and any platform admin. An unknown id gets
 * `404 NOT_FOUND`; a tournament another organiser owns gets `403 FORBIDDEN` (owner's answer of 2026-12-18:
 * tournaments are publicly findable, so their existence is not hidden; ADR 0016 amendment).
 * Mount it after `createConsoleSessionMiddleware`; the handler reads the row with `c.get('tournament')`
 * and must scope every query by its id. Do not add a console route that reads a tournament by id alone.
 */
export function requireTournamentAccess(db: Db, param = 'tournamentId') {
  return createMiddleware<TournamentEnv>(async (c, next) => {
    const user = c.get('user');
    if (!user) {
      return errorResponse(c, 401, ERROR_CODES.UNAUTHORIZED);
    }
    const id = c.req.param(param);
    if (!id) {
      return errorResponse(c, 404, ERROR_CODES.NOT_FOUND);
    }
    const [row] = await db.select().from(tournaments).where(eq(tournaments.id, id)).limit(1);
    if (!row) {
      return errorResponse(c, 404, ERROR_CODES.NOT_FOUND);
    }
    if (!canAccessTournament(user, row)) {
      // Owner's answer of 2026-12-18 (ADR 0016 amendment): tournaments are publicly findable, so another
      // organiser's tournament answers 403 FORBIDDEN; only an id that does not exist is 404.
      return errorResponse(c, 403, ERROR_CODES.FORBIDDEN);
    }
    c.set('tournament', row);
    return next();
  });
}

/**
 * Only an approved account may create a tournament (ADM-009 items 2 and 7, ADM-011 item 2): a pending
 * one gets `403 ACCOUNT_PENDING`, a rejected one `403 ACCOUNT_REJECTED`. Platform admins are approved
 * (ADM-010 item 6). Mount it after `createConsoleSessionMiddleware` on the create route (#1026).
 */
export function requireApprovedAccount() {
  return createMiddleware<ConsoleEnv>(async (c, next) => {
    const user = c.get('user');
    if (!user) {
      return errorResponse(c, 401, ERROR_CODES.UNAUTHORIZED);
    }
    if (user.approvalStatus === 'pending') {
      return errorResponse(c, 403, ERROR_CODES.ACCOUNT_PENDING);
    }
    if (user.approvalStatus !== 'approved') {
      return errorResponse(c, 403, ERROR_CODES.ACCOUNT_REJECTED);
    }
    return next();
  });
}
