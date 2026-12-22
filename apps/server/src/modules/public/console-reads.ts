import { inArray } from 'drizzle-orm';
import { Hono } from 'hono';
import type { Db } from '../../lib/db.js';
import { ERROR_CODES, errorResponse } from '../../lib/errors.js';
import { routeTournamentId } from '../../lib/tournament-scope.js';
import { validateRequest, validQuery } from '../../lib/validator.js';
import { realNameSql } from '../registration/public-name.js';
import { players } from '../registration/schema.js';
import { getPublicBracket } from './bracket.js';
import { getPublicMatches } from './matches.js';
import { bracketQuerySchema, matchesQuerySchema, standingsQuerySchema } from './queries.js';
import type { PublicFixture } from './schemas.js';
import { getPublicStandings } from './standings.js';

/**
 * The console's reads of the matches, standings and bracket (#1412): the public answers, which carry the public name
 * only, with each player's real name and nickname put in (REG-008 item 6). The console screens that show live results
 * read these; the public routes must never return them. Names only are added: no age, sex or contact.
 */

const collator = new Intl.Collator('sk');

interface Names {
  name: string;
  nickname: string | null;
}

async function readNames(db: Db, ids: ReadonlyArray<string | undefined>): Promise<Map<string, Names>> {
  const wanted = [...new Set(ids.filter((id): id is string => id !== undefined))];
  if (wanted.length === 0) return new Map();
  const rows = await db.select({ id: players.id, name: players.name, nickname: players.nickname }).from(players).where(inArray(players.id, wanted));
  return new Map(rows.map((r) => [r.id, { name: r.name, nickname: r.nickname }]));
}

const idsOf = (list: readonly PublicFixture[]) => list.flatMap((m) => [m.playerA?.id, m.playerB?.id]);

/** `match` with the real names. A player deleted between the two reads keeps the name of the first one. */
function named<T extends PublicFixture>(match: T, names: ReadonlyMap<string, Names>) {
  const player = (p: PublicFixture['playerA']) => (p === null ? null : { id: p.id, ...(names.get(p.id) ?? { name: p.name, nickname: null }) });
  return { ...match, playerA: player(match.playerA), playerB: player(match.playerB) };
}

export async function getConsoleMatches(db: Db, query: Parameters<typeof getPublicMatches>[1], tournamentId?: string) {
  const answer = await getPublicMatches(db, query, tournamentId, realNameSql);
  if (!answer) return null;
  const names = await readNames(db, idsOf(answer.matches));
  return { ...answer, matches: answer.matches.map((m) => named(m, names)) };
}

export async function getConsoleStandings(db: Db, query: Parameters<typeof getPublicStandings>[1], tournamentId?: string) {
  const answer = await getPublicStandings(db, query, tournamentId);
  if (!answer) return null;
  const allGroups = answer.divisions.flatMap((d) => d.groups);
  const names = await readNames(db, allGroups.flatMap((g) => [...g.standings.map((r) => r.playerId), ...idsOf(g.fixtures)]));
  return {
    ...answer,
    divisions: answer.divisions.map((d) => ({
      ...d,
      groups: d.groups.map((g) => ({
        ...g,
        // Tied players share a position and are listed by name: here the real one (I18N-005).
        standings: g.standings
          .map((r) => ({ ...r, ...(names.get(r.playerId) ?? { name: r.name, nickname: null }) }))
          .sort((a, b) => a.position - b.position || collator.compare(a.name, b.name)),
        fixtures: g.fixtures.map((m) => named(m, names)),
      })),
    })),
  };
}

export async function getConsoleBracket(db: Db, query: Parameters<typeof getPublicBracket>[1], tournamentId?: string) {
  const answer = await getPublicBracket(db, query, tournamentId);
  if (!answer) return null;
  const all = answer.divisions.flatMap((d) => [...d.rounds.flatMap((r) => r.matches), ...(d.thirdPlace ? [d.thirdPlace] : [])]);
  const names = await readNames(db, idsOf(all));
  return {
    ...answer,
    divisions: answer.divisions.map((d) => ({
      ...d,
      rounds: d.rounds.map((r) => ({ ...r, matches: r.matches.map((m) => named(m, names)) })),
      thirdPlace: d.thirdPlace ? named(d.thirdPlace, names) : null,
    })),
  };
}

/** The console has no search of its own on this list; the public one matches the public name only (REG-008 item 7). */
const consoleMatchesQuerySchema = matchesQuerySchema.omit({ q: true });

/**
 * `/api/admin/t/:tournamentId/play/*` (and the old `/api/admin/play/*`, platform admins): behind the console's session
 * and `requireTournamentAccess`, which the mounts apply. This router has no auth layer of its own.
 */
export function createConsolePlayRoutes(db: Db) {
  return new Hono()
    .use('*', async (c, next) => {
      // Re-read after each live event, like the public answers: never a stored copy.
      c.header('Cache-Control', 'no-store');
      await next();
    })
    .get('/matches', validateRequest({ query: consoleMatchesQuerySchema }), async (c) => {
      const answer = await getConsoleMatches(db, validQuery(c, consoleMatchesQuerySchema), routeTournamentId(c));
      return answer ? c.json(answer) : errorResponse(c, 404, ERROR_CODES.NOT_FOUND);
    })
    .get('/standings', validateRequest({ query: standingsQuerySchema }), async (c) => {
      const answer = await getConsoleStandings(db, validQuery(c, standingsQuerySchema), routeTournamentId(c));
      return answer ? c.json(answer) : errorResponse(c, 404, ERROR_CODES.NOT_FOUND);
    })
    .get('/bracket', validateRequest({ query: bracketQuerySchema }), async (c) => {
      const answer = await getConsoleBracket(db, validQuery(c, bracketQuerySchema), routeTournamentId(c));
      return answer ? c.json(answer) : errorResponse(c, 404, ERROR_CODES.NOT_FOUND);
    });
}

export type ConsoleBracket = NonNullable<Awaited<ReturnType<typeof getConsoleBracket>>>;
export type ConsoleBracketMatch = ConsoleBracket['divisions'][number]['rounds'][number]['matches'][number];
