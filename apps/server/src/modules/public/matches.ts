import { poolDivisionName } from '@tournaments/rules';
import { divisionOrder } from '../divisions/order.js';
import { and, asc, count, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Db } from '../../lib/db.js';
import { getTournamentSummary } from '../tournament/service.js';
import { divisions } from '../divisions/schema.js';
import { groups } from '../divisions/group-schema.js';
import { players } from '../registration/schema.js';
import { publicNameSql } from '../registration/public-name.js';
import { matches, games } from '../scoring/schema.js';
import { tables } from '../tables/schema.js';
import { searchName } from '../../lib/search.js';
import { buildFixture, groupGames, type FixtureRow } from './fixture.js';
import type { PublicFixture, PublicMatches } from './schemas.js';
import type { MatchesQuery } from './queries.js';

const FILTER_STATUSES = {
  playing: ['in_play'],
  upcoming: ['scheduled', 'called'],
  finished: ['completed', 'walkover', 'retired'],
} as const;

/** `%`, `_` and the escape character are literal in the search text, never wildcards. */
export function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, '\\$&');
}

/**
 * DSH-003: the public matches list. Filters by now playing, upcoming or finished (a cancelled match is
 * only in the unfiltered list) and by division; the search text ignores diacritics and case (I18N-006)
 * and matches the public name only, never a nicknamed player's real name (REG-008 item 7).
 * Stable order with the Slovak collation: division, stage (group, decider, playoff), group, round, player A, match id.
 * `orderName` is the name player A sorts by: only the console's read passes another one (`console-reads.ts`).
 * Four queries (the tournament check, the page, its total, its sets), whatever the page size.
 */
export async function getPublicMatches(db: Db, query: MatchesQuery, tournamentId?: string, orderName: typeof publicNameSql = publicNameSql): Promise<PublicMatches | null> {
  // DSH-001 item 5: the tournament's own matches only (left out: the current tournament).
  const tournament = await getTournamentSummary(db, tournamentId);
  if (!tournament) return null;

  const playerA = alias(players, 'player_a');
  const playerB = alias(players, 'player_b');
  const conditions: SQL[] = [eq(divisions.tournamentId, tournament.id)];
  if (query.filter) conditions.push(inArray(matches.status, [...FILTER_STATUSES[query.filter]]));
  if (query.divisionId) conditions.push(eq(matches.divisionId, query.divisionId));
  if (query.q) {
    const term = escapeLike(query.q);
    conditions.push(or(searchName(publicNameSql(playerA), term), searchName(publicNameSql(playerB), term)) as SQL);
  }
  const where = and(...conditions);

  const pageRows = await db
    .select({
      id: matches.id,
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
      divisionId: divisions.id,
      divisionName: divisions.name,
      divisionPool: divisions.pool,
      groupName: groups.name,
    })
    .from(matches)
    .innerJoin(divisions, eq(matches.divisionId, divisions.id))
    .leftJoin(groups, eq(matches.groupId, groups.id))
    .leftJoin(playerA, eq(matches.playerAId, playerA.id))
    .leftJoin(playerB, eq(matches.playerBId, playerB.id))
    .leftJoin(tables, eq(matches.tableId, tables.id))
    .where(where)
    .orderBy(
      ...divisionOrder(),
      sql`CASE ${matches.stage} WHEN 'group' THEN 0 WHEN 'decider' THEN 1 ELSE 2 END`,
      sql`${groups.name} COLLATE "sk_sk_icu" ASC NULLS FIRST`,
      asc(matches.round),
      sql`${orderName(playerA)} COLLATE "sk_sk_icu" ASC NULLS LAST`,
      asc(matches.id),
    )
    .limit(query.limit)
    .offset(query.offset);

  const [totalRow] = await db
    .select({ n: count() })
    .from(matches)
    .innerJoin(divisions, eq(matches.divisionId, divisions.id))
    .leftJoin(playerA, eq(matches.playerAId, playerA.id))
    .leftJoin(playerB, eq(matches.playerBId, playerB.id))
    .where(where);

  const gameRows = pageRows.length === 0 ? [] : await db
    .select({ matchId: games.matchId, index: games.index, pointsA: games.pointsA, pointsB: games.pointsB, endedAt: games.endedAt })
    .from(games)
    .where(inArray(games.matchId, pageRows.map((m) => m.id)));
  const gamesByMatch = groupGames(gameRows);

  return {
    matches: pageRows.map((m) => ({
      ...buildFixture(m as FixtureRow, gamesByMatch.get(m.id) ?? []),
      divisionId: m.divisionId,
      divisionName: poolDivisionName(m.divisionName, m.divisionPool),
      groupName: m.groupName,
    })),
    total: Number(totalRow?.n ?? 0),
    limit: query.limit,
    offset: query.offset,
  };
}

/**
 * REG-003 item 3 / DSH-006: every match one player is in, any division and stage, in the public fixture shape.
 * The same joins and game reads as the list above; ordered group, decider, playoff, then round and id.
 * Two queries whatever the number of matches.
 */
/** A player fixture plus the queue facts the next-match pick needs; these never leave the server. */
export interface PlayerFixtureRow {
  fixture: PublicFixture;
  tableId: string | null;
  queuePosition: number | null;
}

export async function getPlayerFixtures(db: Db, playerId: string): Promise<PlayerFixtureRow[]> {
  const playerA = alias(players, 'player_a');
  const playerB = alias(players, 'player_b');
  const rows = await db
    .select({
      id: matches.id,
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
      tableId: matches.tableId,
      queuePosition: matches.queuePosition,
    })
    .from(matches)
    .leftJoin(playerA, eq(matches.playerAId, playerA.id))
    .leftJoin(playerB, eq(matches.playerBId, playerB.id))
    .leftJoin(tables, eq(matches.tableId, tables.id))
    .where(or(eq(matches.playerAId, playerId), eq(matches.playerBId, playerId)))
    .orderBy(
      sql`CASE ${matches.stage} WHEN 'group' THEN 0 WHEN 'decider' THEN 1 ELSE 2 END`,
      asc(matches.round),
      asc(matches.id),
    );
  const gameRows = rows.length === 0 ? [] : await db
    .select({ matchId: games.matchId, index: games.index, pointsA: games.pointsA, pointsB: games.pointsB, endedAt: games.endedAt })
    .from(games)
    .where(inArray(games.matchId, rows.map((m) => m.id)));
  const gamesByMatch = groupGames(gameRows);
  return rows.map((m) => ({
    fixture: buildFixture(m as FixtureRow, gamesByMatch.get(m.id) ?? []),
    tableId: m.tableId,
    queuePosition: m.queuePosition,
  }));
}

/**
 * The open matches (scheduled, called, in play) queued at the given tables, with their queue position: one query.
 * Used only to rank a player's own matches among the other open matches of their table (the admin's order).
 */
export async function getOpenTableQueues(db: Db, tableIds: readonly string[]): Promise<Array<{ id: string; tableId: string; queuePosition: number | null }>> {
  if (tableIds.length === 0) return [];
  const rows = await db
    .select({ id: matches.id, tableId: matches.tableId, queuePosition: matches.queuePosition })
    .from(matches)
    .where(and(inArray(matches.tableId, [...tableIds]), inArray(matches.status, ['scheduled', 'called', 'in_play'])));
  return rows.filter((r): r is { id: string; tableId: string; queuePosition: number | null } => r.tableId !== null);
}
