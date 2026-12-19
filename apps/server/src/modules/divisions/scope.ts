import type { Context, MiddlewareHandler } from 'hono';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../../lib/db.js';
import type { ZodTypeAny } from 'zod';
import { ERROR_CODES, errorResponse } from '../../lib/errors.js';
import { validBody } from '../../lib/validator.js';
import { routeTournamentId } from '../../lib/tournament-scope.js';
import { countPlayersInTournament } from '../registration/service.js';
import { divisions } from './schema.js';
import { groups } from './group-schema.js';

/** The ids a divisions request names: each must belong to the route's tournament. */
export interface NamedIds {
  divisionIds?: ReadonlyArray<string | null | undefined>;
  groupIds?: ReadonlyArray<string | null | undefined>;
  playerIds?: ReadonlyArray<string | null | undefined>;
}

const present = (ids: ReadonlyArray<string | null | undefined> | undefined) => [...new Set((ids ?? []).filter((x): x is string => typeof x === 'string'))];

/** True when every named division, group and player belongs to tournament `tournamentId`. */
export async function allInTournament(db: Db, tournamentId: string, named: NamedIds): Promise<boolean> {
  const divisionIds = present(named.divisionIds);
  const groupIds = present(named.groupIds);
  const playerIds = present(named.playerIds);
  if (divisionIds.length > 0) {
    const [row] = await db
      .select({ count: sql<number>`count(*)` })
      .from(divisions)
      .where(and(inArray(divisions.id, divisionIds), eq(divisions.tournamentId, tournamentId)));
    if (Number(row?.count ?? 0) !== divisionIds.length) return false;
  }
  if (groupIds.length > 0) {
    const [row] = await db
      .select({ count: sql<number>`count(*)` })
      .from(groups)
      .innerJoin(divisions, eq(groups.divisionId, divisions.id))
      .where(and(inArray(groups.id, groupIds), eq(divisions.tournamentId, tournamentId)));
    if (Number(row?.count ?? 0) !== groupIds.length) return false;
  }
  if (playerIds.length > 0 && (await countPlayersInTournament(db, playerIds, tournamentId)) !== playerIds.length) return false;
  return true;
}

/**
 * ADM-011 items 3 and 4 (#1027): a divisions route under `/t/:tournamentId/divisions` acts only on that tournament's
 * divisions, groups and players. Every id the path or the validated body names must belong to it, or the
 * request gets `404 NOT_FOUND`, the same answer as an unknown id, and nothing is read or changed. On the old fixed
 * mount (no tournament on the route) it does nothing. Mount it after `validateRequest({ body: schema })` and pass the
 * same schema: the picker sees the body the route reads (#1208), never the raw request. Without a schema it sees `{}`.
 */
export function namedIdsInTournament(db: Db, pick: (c: Context, body: Record<string, unknown>) => NamedIds, schema?: ZodTypeAny): MiddlewareHandler {
  return async (c, next) => {
    const tournamentId = routeTournamentId(c);
    if (tournamentId === undefined) return next();
    const body = schema ? ((validBody(c, schema) ?? {}) as Record<string, unknown>) : {};
    if (!(await allInTournament(db, tournamentId, pick(c, body)))) {
      return errorResponse(c, 404, ERROR_CODES.NOT_FOUND);
    }
    return next();
  };
}

/** Narrowing helpers for the body fields the pickers read. */
export const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
export const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
