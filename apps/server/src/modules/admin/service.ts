import { alias } from 'drizzle-orm/pg-core';
import { asc, eq } from 'drizzle-orm';
import type { Db } from '../../lib/db.js';
import { matches, games } from '../scoring/schema.js';
import { players } from '../registration/schema.js';
import { divisions } from '../divisions/schema.js';
import { groups } from '../divisions/group-schema.js';
import { tables } from '../tables/schema.js';
import { toCsv } from './csv.js';
import { defaultExportLanguage, exportLabels, type ExportLabels } from './labels.js';

function formatSets(
  sets: Array<{ pointsA: number; pointsB: number; endedAt: Date | null }>,
  labels: ExportLabels,
): { sets: string; result: string } {
  let wonA = 0;
  let wonB = 0;
  const parts = sets.map((s) => {
    if (s.endedAt === null) {
      return `${s.pointsA}:${s.pointsB} (${labels.setInProgress})`;
    }
    if (s.pointsA > s.pointsB) wonA += 1;
    else if (s.pointsB > s.pointsA) wonB += 1;
    return `${s.pointsA}:${s.pointsB}`;
  });
  return { sets: parts.join(', '), result: sets.length === 0 ? '' : `${wonA}:${wonB}` };
}

/**
 * ADM-007 AC1/AC3: every match with players, set scores, status and winner.
 * Only names and results are selected; age, sex, phone and email are never read.
 * Two queries in total (matches with joins, then all sets), ordered deterministically.
 */
export async function exportMatchesCsv(db: Db, language: string = defaultExportLanguage): Promise<string> {
  const labels = exportLabels[language] ?? exportLabels[defaultExportLanguage]!;
  const playerA = alias(players, 'player_a');
  const playerB = alias(players, 'player_b');
  const winner = alias(players, 'winner');

  const rows = await db
    .select({
      id: matches.id,
      division: divisions.name,
      stage: matches.stage,
      group: groups.name,
      round: matches.round,
      playerA: playerA.name,
      playerB: playerB.name,
      status: matches.status,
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
    .orderBy(asc(divisions.name), asc(matches.stage), asc(groups.name), asc(matches.round), asc(matches.id));

  const setRows = await db
    .select({ matchId: games.matchId, pointsA: games.pointsA, pointsB: games.pointsB, endedAt: games.endedAt })
    .from(games)
    .orderBy(asc(games.matchId), asc(games.index));
  const setsByMatch = new Map<string, typeof setRows>();
  for (const s of setRows) {
    const list = setsByMatch.get(s.matchId) ?? [];
    list.push(s);
    setsByMatch.set(s.matchId, list);
  }

  const body = rows.map((r) => {
    const { sets, result } = formatSets(setsByMatch.get(r.id) ?? [], labels);
    return [
      r.division,
      labels.stage[r.stage],
      r.group,
      r.round,
      r.playerA,
      r.playerB,
      sets,
      result,
      labels.status[r.status],
      r.winner,
      r.table,
    ];
  });
  return toCsv([labels.matchesHeaders, ...body]);
}

export function exportFilename(language: string = defaultExportLanguage): string {
  return (exportLabels[language] ?? exportLabels[defaultExportLanguage]!).filename;
}
