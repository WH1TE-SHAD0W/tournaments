import { and, asc, between, eq, inArray, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { groupTable, playerMatchResult, rankGroup, type FinishedMatch, type GroupPlayerStats, type GroupRankingResult } from '@tournaments/rules';
import type { Db } from '../../lib/db.js';
import { getStandingsSettings, getTournamentSummary } from '../tournament/service.js';
import { divisionsService } from '../divisions/service.js';
import { groups } from '../divisions/group-schema.js';
import { groupMemberships } from '../divisions/group-schema.js';
import { players } from '../registration/schema.js';
import { publicNameSql } from '../registration/public-name.js';
import { matches, games } from '../scoring/schema.js';
import { tables } from '../tables/schema.js';
import { buildFixture, groupGames, type FixtureRow } from './fixture.js';
import { toFinishedMatch } from './results.js';
import { publicQualifiers } from './cut-line.js';
import { recordedOrder, type ComputeInput } from '../playoffs/service.js';
import type { PublicStandings } from './schemas.js';
import type { StandingsQuery } from './queries.js';

const collator = new Intl.Collator('sk');

type Row = PublicStandings['divisions'][number]['groups'][number]['standings'][number];
type SmallTable = PublicStandings['divisions'][number]['groups'][number]['smallTables'][number];

/**
 * DSH-004 AC1: standings (RUL-007, RUL-008) and fixtures for each group of each division, from the rules
 * package. Only groups the admin has locked are shown (a draw that is not final, or matches that are not
 * dealt yet, stay hidden). A tie the criteria cannot break is returned as a tie (same position, `tied`),
 * never separated by list order; tied players are listed by name only to keep the output deterministic.
 * Players a tie decider has ordered (RUL-010 item 5) share their position too, in the decided order.
 * Nine queries in all (tournament, settings, divisions, groups, members, group matches, the divisions' decider and
 * playoff matches, sets, the completed divisions' places), none per division, group or match. The cut line (DSH-004 AC2) is computed from the same rows.
 */
export async function getPublicStandings(db: Db, query: StandingsQuery, tournamentId?: string): Promise<PublicStandings | null> {
  // DSH-001 item 5: tournament `tournamentId` (left out: the current one) and its own settings.
  const tournament = await getTournamentSummary(db, tournamentId);
  if (!tournament) return null;
  const settings = await getStandingsSettings(db, tournament.id);

  const allDivisions = await divisionsService.listDivisions(db, tournament.id);
  // DSH-007 item 4 (#1318): each division's place in the divisions screen's order (DIV-001 item 9), over all divisions.
  const sexOrder: Record<string, number> = { any: 0, male: 1, female: 2 };
  const screenOrder = new Map(
    [...allDivisions]
      .sort((a, b) => a.minAge - b.minAge || (sexOrder[a.sexRule] ?? 0) - (sexOrder[b.sexRule] ?? 0) || collator.compare(a.name, b.name) || collator.compare(a.id, b.id))
      .map((d, i) => [d.id, i]),
  );
  const divisionRows = allDivisions
    .filter((d) => query.divisionId === undefined || d.id === query.divisionId)
    .sort((a, b) => collator.compare(a.name, b.name) || collator.compare(a.id, b.id));
  if (divisionRows.length === 0) return { divisions: [] };
  const divisionIds = divisionRows.map((d) => d.id);

  const groupRows = await db
    .select({ id: groups.id, divisionId: groups.divisionId, name: groups.name })
    .from(groups)
    .where(and(inArray(groups.divisionId, divisionIds), eq(groups.locked, true)))
    .orderBy(asc(groups.name), asc(groups.id));
  const groupIds = groupRows.map((g) => g.id);

  const memberRows = groupIds.length === 0 ? [] : await db
    .select({ groupId: groupMemberships.groupId, playerId: players.id, name: publicNameSql(players), status: players.status, clubPlayer: players.clubPlayer })
    .from(groupMemberships)
    .innerJoin(players, eq(groupMemberships.playerId, players.id))
    .where(inArray(groupMemberships.groupId, groupIds));

  const playerA = alias(players, 'player_a');
  const playerB = alias(players, 'player_b');
  const matchRows = groupIds.length === 0 ? [] : await db
    .select({
      id: matches.id,
      groupId: matches.groupId,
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
    })
    .from(matches)
    .leftJoin(playerA, eq(matches.playerAId, playerA.id))
    .leftJoin(playerB, eq(matches.playerBId, playerB.id))
    .leftJoin(tables, eq(matches.tableId, tables.id))
    .where(and(inArray(matches.groupId, groupIds), inArray(matches.stage, ['group', 'decider'])))
    // group matches first, then the deciders that settle a tie (they are shown, not counted in the table)
    .orderBy(sql`CASE ${matches.stage} WHEN 'group' THEN 0 ELSE 1 END`, asc(matches.round), asc(matches.id));
  // The divisions' deciders (a cross-group play-in has no group) and playoff matches, for the cut line only.
  const knockoutRows = groupIds.length === 0 ? [] : await db
    .select({
      id: matches.id, divisionId: matches.divisionId, groupId: matches.groupId, stage: matches.stage, status: matches.status,
      bestOf: matches.bestOf, playerAId: matches.playerAId, playerBId: matches.playerBId, winnerId: matches.winnerId,
    })
    .from(matches)
    .where(and(inArray(matches.divisionId, divisionIds), inArray(matches.stage, ['decider', 'playoff'])));
  const deciderRows = knockoutRows.filter((m) => m.stage === 'decider');
  const gameMatchIds = [...new Set([...matchRows.map((m) => m.id), ...deciderRows.map((m) => m.id)])];
  const gameRows = gameMatchIds.length === 0 ? [] : await db
    .select({ matchId: games.matchId, index: games.index, pointsA: games.pointsA, pointsB: games.pointsB, endedAt: games.endedAt })
    .from(games)
    .where(inArray(games.matchId, gameMatchIds));
  const gamesByMatch = groupGames(gameRows);

  // BRK-002 Default, RUL-009 item 4: a withdrawn or club player keeps their place and takes no qualifying spot.
  const cannotAdvance = new Set(memberRows.filter((m) => m.clubPlayer || m.status === 'withdrawn').map((m) => m.playerId));
  const groupDivision = new Map(groupRows.map((g) => [g.id, g.divisionId]));
  const membersByGroup = new Map<string, Array<{ playerId: string; name: string; clubPlayer: boolean }>>();
  for (const m of memberRows) {
    const list = membersByGroup.get(m.groupId) ?? [];
    list.push({ playerId: m.playerId, name: m.name, clubPlayer: m.clubPlayer });
    membersByGroup.set(m.groupId, list);
  }
  const matchesByGroup = new Map<string, typeof matchRows>();
  for (const m of matchRows) {
    if (!m.groupId) continue;
    const list = matchesByGroup.get(m.groupId) ?? [];
    list.push(m);
    matchesByGroup.set(m.groupId, list);
  }

  // DSH-017 items 2 and 5: the stored places of the completed divisions only, so no answer names a winner earlier.
  const completedIds = divisionRows.filter((d) => d.stage === 'completed').map((d) => d.id);
  const placedRows = completedIds.length === 0 ? [] : await db
    .select({ divisionId: players.divisionId, playerId: players.id, place: players.finalPlacing, name: publicNameSql(players) })
    .from(players)
    .where(and(inArray(players.divisionId, completedIds), between(players.finalPlacing, 1, 3)));
  const placingsOf = (divisionId: string) =>
    placedRows
      .filter((p) => p.divisionId === divisionId)
      .map((p) => ({ place: p.place!, playerId: p.playerId, name: p.name }))
      .sort((a, b) => a.place - b.place || collator.compare(a.name, b.name) || collator.compare(a.playerId, b.playerId));

  const computeInputOf = (d: (typeof divisionRows)[number]): ComputeInput => {
    const inDivision = (groupId: string | null) => groupId !== null && groupDivision.get(groupId) === d.id;
    const bracketPlayers = new Set<string>();
    for (const m of knockoutRows) {
      if (m.divisionId !== d.id || m.stage !== 'playoff') continue;
      if (m.playerAId) bracketPlayers.add(m.playerAId);
      if (m.playerBId) bracketPlayers.add(m.playerBId);
    }
    return {
      division: {
        id: d.id, name: d.name, stage: d.stage, qualifiersMode: d.qualifiersMode, qualifiersCount: d.qualifiersCount,
        tieDecider: d.tieDecider, tieDraw: d.tieDraw, oneGroupPlayoff: d.oneGroupPlayoff,
      },
      groups: groupRows.filter((g) => g.divisionId === d.id).map((g) => ({ id: g.id, name: g.name, locked: true })),
      members: memberRows.filter((m) => inDivision(m.groupId)),
      matches: matchRows.filter((m) => m.stage === 'group' && inDivision(m.groupId)),
      deciderMatches: deciderRows.filter((m) => m.divisionId === d.id),
      games: gameRows,
      settings,
      bracketPlayers,
    };
  };

  return {
    divisions: divisionRows.map((d) => {
      const input = computeInputOf(d);
      const qualifiers = publicQualifiers(input);
      // While group matches are left the line only follows the table, so it does not reorder the players who are level.
      const final = qualifiers.status === 'final' || qualifiers.status === 'tie';
      const order: TableOrder = { ...recordedOrder(input), through: new Set(final ? qualifiers.qualified : []), tied: new Set(final ? qualifiers.tied : []) };
      return {
      id: d.id,
      name: d.name,
      stage: d.stage,
      order: screenOrder.get(d.id) ?? 0,
      qualifiers,
      placings: placingsOf(d.id),
      groups: groupRows
        .filter((g) => g.divisionId === d.id)
        .sort((a, b) => collator.compare(a.name, b.name) || collator.compare(a.id, b.id))
        .map((g) => {
          const members = membersByGroup.get(g.id) ?? [];
          const groupMatches = matchesByGroup.get(g.id) ?? [];
          const finished: FinishedMatch[] = [];
          for (const m of groupMatches) {
            if (m.stage !== 'group') continue;
            const fm = toFinishedMatch(m, gamesByMatch.get(m.id) ?? []);
            if (fm) finished.push(fm);
          }
          const { standings, ranked } = standingsFor(members, finished, settings, order);
          return {
            id: g.id,
            name: g.name,
            standings,
            smallTables: smallTablesFor(ranked, groupMatches, order, qualifiers, cannotAdvance),
            fixtures: groupMatches.map((m) => buildFixture(m as FixtureRow, gamesByMatch.get(m.id) ?? [])),
          };
        }),
      };
    }),
  };
}

/** The states of a match that will bring no other result. */
const CLOSED = new Set(['completed', 'walkover', 'retired', 'cancelled']);

/**
 * DSH-004 item 6: the small tables the ranking used, as the public sees them. A table waits until every group match among
 * its players is finished or cancelled; one that an earlier, still waiting table led to waits with it. A tie level on
 * everything can still have some of its players going through with nobody deciding: a club or withdrawn player in it is left
 * out, and the matches of the others separate them (RUL-010 item 5, `eligible`).
 */
function smallTablesFor(
  ranked: GroupRankingResult,
  groupMatches: ReadonlyArray<{ stage: string; status: string; playerAId: string | null; playerBId: string | null }>,
  order: TableOrder,
  qualifiers: PublicStandings['divisions'][number]['qualifiers'],
  cannotAdvance: ReadonlySet<string>,
): SmallTable[] {
  const waiting = new Set(qualifiers.tied);
  const through = new Set(qualifiers.qualified);
  const outcomeOf = (tie: readonly string[]): SmallTable['after'][number] => {
    if (tie.some((id) => waiting.has(id))) return 'organiser';
    if (tie.some((id) => order.decided.has(id))) return 'organiser_decided';
    const split = tie.some((id) => through.has(id)) && tie.some((id) => !through.has(id) && !cannotAdvance.has(id));
    return split ? 'eligible' : 'shared';
  };
  const open = groupMatches.filter((m) => m.stage === 'group' && !CLOSED.has(m.status));
  const hidden: Array<ReadonlySet<string>> = [];
  const shown: SmallTable[] = [];
  for (const table of ranked.smallTables) {
    const ids = new Set(table.rows.map((r) => r.playerId));
    const unfinished = open.some((m) => m.playerAId !== null && m.playerBId !== null && ids.has(m.playerAId) && ids.has(m.playerBId));
    if (unfinished || hidden.some((h) => [...ids].every((id) => h.has(id)))) {
      hidden.push(ids);
      continue;
    }
    const after: SmallTable['after'] = [];
    if (table.level) {
      const ties = ranked.tiedGroups.filter((g) => g.every((id) => ids.has(id)));
      if (!ties.some((g) => g.length === ids.size)) after.push('group_matches');
      for (const tie of ties) {
        const outcome = outcomeOf(tie);
        if (!after.includes(outcome)) after.push(outcome);
      }
    }
    shown.push({ rows: [...table.rows], steps: table.steps.map((s) => ({ by: s.by, playerIds: [...s.playerIds] })), after });
  }
  return shown;
}

/** What decides the order of players who share a position in the group table. */
type TableOrder = ReturnType<typeof recordedOrder> & { through: ReadonlySet<string>; tied: ReadonlySet<string> };

function standingsFor(
  members: ReadonlyArray<{ playerId: string; name: string; clubPlayer: boolean }>,
  finished: readonly FinishedMatch[],
  settings: Awaited<ReturnType<typeof getStandingsSettings>>,
  order: TableOrder,
): { standings: Row[]; ranked: GroupRankingResult } {
  const nameById = new Map(members.map((m) => [m.playerId, m.name]));
  // DSH-004 item 3, PRV-001 item 5: only the derived "mimo postupu" mark leaves the server, never the club flag itself.
  const ineligibleIds = new Set(members.filter((m) => m.clubPlayer).map((m) => m.playerId));
  const ids = members.map((m) => m.playerId);
  const table = groupTable(ids, finished, settings.points);
  const rowById = new Map(table.map((r) => [r.playerId, r]));

  const stats: GroupPlayerStats[] = ids.map((id) => {
    const r = rowById.get(id)!;
    const h2h: Record<string, { matchesWon: number; matchesLost: number; setsWon: number; setsLost: number; pointsWon: number; pointsLost: number }> = {};
    for (const m of finished) {
      const mine = playerMatchResult(m, id);
      if (!mine) continue;
      const opp = m.player1Id === id ? m.player2Id : m.player1Id;
      const e = h2h[opp] ?? { matchesWon: 0, matchesLost: 0, setsWon: 0, setsLost: 0, pointsWon: 0, pointsLost: 0 };
      e.matchesWon += mine.won ? 1 : 0;
      e.matchesLost += mine.won ? 0 : 1;
      e.setsWon += mine.setsFor;
      e.setsLost += mine.setsAgainst;
      e.pointsWon += mine.pointsFor;
      e.pointsLost += mine.pointsAgainst;
      h2h[opp] = e;
    }
    return {
      playerId: id,
      matchesWon: r.won,
      matchesPlayed: r.played,
      setsWon: r.setsFor,
      setsLost: r.setsAgainst,
      pointsWon: r.pointsFor,
      pointsLost: r.pointsAgainst,
      h2hAgainst: h2h,
    };
  });

  const ranked = rankGroup(stats, settings.criteria);
  const tiedBlocks = ranked.tiedGroups.map((g) => new Set(g));
  // RUL-010 item 5: when the cut falls between players who share a position, those who go through stand first, then those
  // still tied, so the line falls between them. That, or a decider, also puts them in the recorded order; else by name.
  const sideOf = (id: string) => (order.through.has(id) ? 0 : order.tied.has(id) ? 1 : 2);
  const listed = (ids: readonly string[]) => {
    const recorded = new Set(ids.map(sideOf)).size > 1 || ids.some((id) => order.decided.has(id));
    const rankOf = (id: string) => (recorded ? (order.rankOf.get(id) ?? 0) : 0);
    return [...ids].sort((a, b) => sideOf(a) - sideOf(b) || rankOf(a) - rankOf(b) || collator.compare(nameById.get(a) ?? '', nameById.get(b) ?? ''));
  };
  const out: Row[] = [];
  let i = 0;
  while (i < ranked.ranking.length) {
    const id = ranked.ranking[i]!;
    const block = tiedBlocks.find((b) => b.has(id));
    const blockIds = block ? ranked.ranking.slice(i, i + block.size) : [id];
    const ordered = block ? listed(blockIds) : blockIds;
    for (const pid of ordered) {
      const r = rowById.get(pid)!;
      out.push({
        position: i + 1,
        tied: block !== undefined,
        playerId: pid,
        name: nameById.get(pid) ?? '',
        played: r.played,
        won: r.won,
        lost: r.lost,
        points: r.points,
        setsFor: r.setsFor,
        setsAgainst: r.setsAgainst,
        pointsFor: r.pointsFor,
        pointsAgainst: r.pointsAgainst,
        ineligible: ineligibleIds.has(pid),
      });
    }
    i += blockIds.length;
  }
  return { standings: out, ranked };
}
