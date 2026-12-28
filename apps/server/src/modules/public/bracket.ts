import { compareDivisions, poolDivisionName } from '@tournaments/rules';
import { and, eq, inArray } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Db } from '../../lib/db.js';
import { getTournamentSummary } from '../tournament/service.js';
import { divisionsService } from '../divisions/service.js';
import { players } from '../registration/schema.js';
import { publicNameSql } from '../registration/public-name.js';
import { matches, games } from '../scoring/schema.js';
import { tables } from '../tables/schema.js';
import { buildFixture, groupGames, type FixtureRow } from './fixture.js';
import type { PublicBracket, PublicBracketMatch } from './schemas.js';
import type { BracketQuery } from './queries.js';

const collator = new Intl.Collator('sk');

interface Linked {
  id: string;
  round: number;
  nextMatchId: string | null;
  nextMatchSlot: 'A' | 'B' | null;
  loserNextMatchId: string | null;
}

/**
 * The bracket's matches in drawing order: the final first, then each round's matches in the order of the match and
 * slot they feed (slot A above slot B), so connector lines never cross. A match that feeds nothing known is added at
 * the end of its round, by id, so nothing is ever dropped.
 */
export function bracketOrder<T extends Linked>(rows: readonly T[]): T[] {
  const thirdIds = new Set(rows.flatMap((m) => (m.loserNextMatchId ? [m.loserNextMatchId] : [])));
  const placed = new Map<string, number>();
  const rounds = [...new Set(rows.map((m) => m.round))].sort((a, b) => b - a);
  const ordered: T[] = [];
  for (const round of rounds) {
    const inRound = rows.filter((m) => m.round === round && !thirdIds.has(m.id));
    const key = (m: T) => {
      const target = m.nextMatchId === null ? undefined : placed.get(m.nextMatchId);
      return target === undefined ? Number.MAX_SAFE_INTEGER : target * 2 + (m.nextMatchSlot === 'B' ? 1 : 0);
    };
    inRound.sort((a, b) => key(a) - key(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    inRound.forEach((m, i) => placed.set(m.id, i));
    ordered.push(...inRound);
  }
  return ordered;
}

/**
 * DSH-005, PLT-002 item 1 (#423): each division's bracket for the public site and the TV. Per division the rounds in
 * order (play-in round 0 first, the final last), each round's matches in drawing order (`bracketOrder`), and the
 * third-place match on its own. Each match is the public fixture (names, scores, status, table label) plus its links:
 * where the winner goes (match and slot) and, from a semi-final, where the loser goes. A division without a confirmed
 * bracket has no rounds. Public fields only (PRV-001): public names (REG-008) and results, never age, sex, contact details,
 * tokens or the referee's device. Five queries in all (tournament, divisions, matches, sets), none per match.
 */
export async function getPublicBracket(db: Db, query: BracketQuery, tournamentId?: string): Promise<PublicBracket | null> {
  // DSH-001 item 5: tournament `tournamentId` (left out: the current one).
  const tournament = await getTournamentSummary(db, tournamentId);
  if (!tournament) return null;
  const divisionRows = (await divisionsService.listDivisions(db, tournament.id))
    .filter((d) => query.divisionId === undefined || d.id === query.divisionId)
    .sort((a, b) => compareDivisions(a, b) || collator.compare(a.id, b.id));
  if (divisionRows.length === 0) return { divisions: [] };

  const playerA = alias(players, 'player_a');
  const playerB = alias(players, 'player_b');
  const rows = await db
    .select({
      id: matches.id,
      divisionId: matches.divisionId,
      status: matches.status,
      bestOf: matches.bestOf,
      stage: matches.stage,
      round: matches.round,
      playerAId: matches.playerAId,
      playerBId: matches.playerBId,
      winnerId: matches.winnerId,
      playerAName: publicNameSql(playerA),
      playerBName: publicNameSql(playerB),
      tableLabel: tables.label,
      nextMatchId: matches.nextMatchId,
      nextMatchSlot: matches.nextMatchSlot,
      loserNextMatchId: matches.loserNextMatchId,
      loserNextMatchSlot: matches.loserNextMatchSlot,
    })
    .from(matches)
    .leftJoin(playerA, eq(matches.playerAId, playerA.id))
    .leftJoin(playerB, eq(matches.playerBId, playerB.id))
    .leftJoin(tables, eq(matches.tableId, tables.id))
    .where(and(inArray(matches.divisionId, divisionRows.map((d) => d.id)), eq(matches.stage, 'playoff')));

  const gameRows = rows.length === 0 ? [] : await db
    .select({ matchId: games.matchId, index: games.index, pointsA: games.pointsA, pointsB: games.pointsB, endedAt: games.endedAt })
    .from(games)
    .where(inArray(games.matchId, rows.map((m) => m.id)));
  const gamesByMatch = groupGames(gameRows);

  const toPublic = (m: (typeof rows)[number]): PublicBracketMatch => ({
    ...buildFixture(m as FixtureRow, gamesByMatch.get(m.id) ?? []),
    nextMatchId: m.nextMatchId,
    nextSlot: m.nextMatchSlot,
    loserNextMatchId: m.loserNextMatchId,
    loserNextSlot: m.loserNextMatchSlot,
  });

  return {
    divisions: divisionRows.map((d) => {
      const own = rows.filter((m) => m.divisionId === d.id);
      const thirdIds = new Set(own.flatMap((m) => (m.loserNextMatchId ? [m.loserNextMatchId] : [])));
      const ordered = bracketOrder(own);
      const roundNumbers = [...new Set(ordered.map((m) => m.round))].sort((a, b) => a - b);
      const third = own.find((m) => thirdIds.has(m.id));
      return {
        id: d.id,
        name: poolDivisionName(d.name, d.pool),
        stage: d.stage,
        rounds: roundNumbers.map((round) => ({ round, matches: ordered.filter((m) => m.round === round).map(toPublic) })),
        thirdPlace: third ? toPublic(third) : null,
      };
    }),
  };
}
