import { eq } from 'drizzle-orm';
import type { Context } from 'hono';
import { createMiddleware } from 'hono/factory';
import type { Db } from './db.js';
import type { DbExecutor } from './events.js';
import { ERROR_CODES, errorResponse } from './errors.js';
import { currentTournamentId } from './current-tournament.js';
import { divisions } from '../modules/divisions/schema.js';
import { issueFlags, matches } from '../modules/scoring/schema.js';
import { tables } from '../modules/tables/schema.js';

/**
 * The tournament a console router acts on (ADM-011 items 3 and 4, ADR 0016). Under
 * `/api/admin/t/:tournamentId/…` it is the row `requireTournamentAccess` checked and put on the context;
 * on the old tournament-less mount (platform admins only, until the web moves, #1030 and #1033) there is
 * none and `undefined` is returned.
 */
export function routeTournamentId(c: Context): string | undefined {
  const row = c.get('tournament' as never) as { id?: string } | undefined;
  return row?.id;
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
