import { poolDivisionName } from '@tournaments/rules';
import { divisionOrder } from '../divisions/order.js';
import { alias } from 'drizzle-orm/pg-core';
import { asc, eq, sql } from 'drizzle-orm';
import { isSetFinished } from '@tournaments/rules';
import type { Db } from '../../lib/db.js';
import { setsWonBySide } from '../../lib/match-sets.js';
import { matches, games } from '../scoring/schema.js';
import { players } from '../registration/schema.js';
import { divisions } from '../divisions/schema.js';
import { groups } from '../divisions/group-schema.js';
import { tables } from '../tables/schema.js';
import { toCsv } from './csv.js';
import { loadMatchesExportLabels, matchesHeaderOrder, type MatchesExportLabels } from './labels.js';

/** The CSV writer, for other modules' exports (ADR 0011: through this service). */
export { toCsv };

/** The export language is the only thing the server chooses; the strings come from locales/<language>/exports.json. */
export const defaultExportLanguage = 'sk';

type SetRow = { pointsA: number; pointsB: number };

/** Points per set as one parenthesised text cell, e.g. "(11:7, 9:11)"; a walkover has no points. */
function pointsText(match: { status: string }, sets: SetRow[], labels: MatchesExportLabels): string | null {
  const played = sets.filter((s) => s.pointsA !== 0 || s.pointsB !== 0);
  if (played.length === 0) return null;
  const parts = played.map((s, i) => {
    const score = `${s.pointsA}:${s.pointsB}`;
    const live = match.status === 'in_play' && i === played.length - 1 && !isSetFinished(s.pointsA, s.pointsB);
    return live ? `${score} ${labels.setInProgress}` : score;
  });
  return `(${parts.join(', ')})`;
}

/**
 * ADM-007 AC1/AC3: every match with players, set results, status and winner.
 * Only names and results are selected: no age, sex, phone, email, referee name or device id.
 * Two queries in one read-only repeatable-read transaction (no N+1, one consistent snapshot),
 * ordered deterministically with the Slovak ICU collation (I18N-005 AC1).
 */
export async function exportMatchesCsv(db: Db, language: string = defaultExportLanguage, tournamentId?: string): Promise<string> {
  const labels = loadMatchesExportLabels(language);
  const playerA = alias(players, 'player_a');
  const playerB = alias(players, 'player_b');
  const winner = alias(players, 'winner');

  const { rows, setRows } = await db.transaction(
    async (tx) => {
      const rows = await tx
        .select({
          id: matches.id,
          division: divisions.name,
          pool: divisions.pool,
          stage: matches.stage,
          group: groups.name,
          round: matches.round,
          playerAId: matches.playerAId,
          playerBId: matches.playerBId,
          winnerId: matches.winnerId,
          playerA: playerA.name,
          playerB: playerB.name,
          status: matches.status,
          bestOf: matches.bestOf,
          winner: winner.name,
          table: tables.label,
        })
        .from(matches)
        .innerJoin(divisions, eq(matches.divisionId, divisions.id))
        .leftJoin(groups, eq(matches.groupId, groups.id))
        .leftJoin(playerA, eq(matches.playerAId, playerA.id))
        .leftJoin(playerB, eq(matches.playerBId, playerB.id))
        .leftJoin(winner, eq(matches.winnerId, winner.id))
        .leftJoin(tables, eq(matches.tableId, tables.id))
        // ADM-011 item 3: only the route's tournament; left out (the old mount, platform admins), every match.
        .where(tournamentId === undefined ? undefined : eq(divisions.tournamentId, tournamentId))
        .orderBy(
          ...divisionOrder(),
          sql`CASE ${matches.stage} WHEN 'group' THEN 0 WHEN 'decider' THEN 1 ELSE 2 END`,
          sql`${groups.name} COLLATE "sk_sk_icu" ASC NULLS FIRST`,
          asc(matches.round),
          asc(matches.id),
        );
      const setRows = await tx
        .select({ matchId: games.matchId, pointsA: games.pointsA, pointsB: games.pointsB })
        .from(games)
        .orderBy(asc(games.matchId), asc(games.index));
      return { rows, setRows };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );

  const setsByMatch = new Map<string, SetRow[]>();
  for (const s of setRows) {
    const list = setsByMatch.get(s.matchId) ?? [];
    list.push(s);
    setsByMatch.set(s.matchId, list);
  }

  const header = matchesHeaderOrder.map((key) => labels.headers[key]);
  const body = rows.map((r) => {
    const sets = setsByMatch.get(r.id) ?? [];
    const won = setsWonBySide(r, sets);
    return [
      poolDivisionName(r.division, r.pool),
      labels.stage[r.stage],
      r.group,
      r.round,
      r.playerA,
      r.playerB,
      won.a,
      won.b,
      pointsText(r, sets, labels),
      labels.status[r.status],
      r.winner,
      r.table,
    ];
  });
  return toCsv([header, ...body]);
}

export function exportFilename(language: string = defaultExportLanguage): string {
  return loadMatchesExportLabels(language).filename;
}
