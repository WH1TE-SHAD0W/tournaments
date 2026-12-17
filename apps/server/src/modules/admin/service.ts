import { alias } from 'drizzle-orm/pg-core';
import { asc, eq, sql } from 'drizzle-orm';
import { isSetFinished, setsNeededToWin } from '@tournaments/rules';
import type { Db } from '../../lib/db.js';
import { matches, games } from '../scoring/schema.js';
import { players } from '../registration/schema.js';
import { divisions } from '../divisions/schema.js';
import { groups } from '../divisions/group-schema.js';
import { tables } from '../tables/schema.js';
import { toCsv } from './csv.js';
import { loadMatchesExportLabels, matchesHeaderOrder, type MatchesExportLabels } from './labels.js';

/** The export language is the only thing the server chooses; the strings come from locales/<language>/exports.json. */
export const defaultExportLanguage = 'sk';

type SetRow = { pointsA: number; pointsB: number };

function isBestOf(value: number): value is 3 | 5 | 7 {
  return value === 3 || value === 5 || value === 7;
}

interface MatchLine {
  status: string;
  bestOf: number;
  playerAId: string | null;
  playerBId: string | null;
  winnerId: string | null;
}

/** Sets won by each player. RUL-014: walkover counts the sets needed; a set counts as won only if the rules say it is finished. */
function setsWon(match: MatchLine, sets: SetRow[]): { a: number | null; b: number | null } {
  if (match.status === 'walkover') {
    if (!isBestOf(match.bestOf) || match.winnerId === null) return { a: null, b: null };
    const needed = setsNeededToWin(match.bestOf);
    if (match.winnerId === match.playerAId) return { a: needed, b: 0 };
    if (match.winnerId === match.playerBId) return { a: 0, b: needed };
    return { a: null, b: null };
  }
  if (sets.length === 0) return { a: null, b: null };
  let a = 0;
  let b = 0;
  for (const s of sets) {
    if (!isSetFinished(s.pointsA, s.pointsB)) continue;
    if (s.pointsA > s.pointsB) a += 1;
    else b += 1;
  }
  return { a, b };
}

/** Points per set as one parenthesised text cell, e.g. "(11:7, 9:11)"; a walkover has no points. */
function pointsText(match: MatchLine, sets: SetRow[], labels: MatchesExportLabels): string | null {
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
export async function exportMatchesCsv(db: Db, language: string = defaultExportLanguage): Promise<string> {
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
        .orderBy(
          sql`${divisions.name} COLLATE "sk_sk_icu" ASC`,
          asc(matches.stage),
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
    const won = setsWon(r, sets);
    return [
      r.division,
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
