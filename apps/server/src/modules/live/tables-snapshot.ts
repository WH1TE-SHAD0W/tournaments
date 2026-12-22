import { and, asc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { sortTablesByLabel } from '@tournaments/rules';
import type { Db } from '../../lib/db.js';
import { tables } from '../tables/schema.js';
import { matches, games } from '../scoring/schema.js';
import { liveMatchStates } from '../scoring/live-schema.js';
import { players } from '../registration/schema.js';
import { publicNameSql } from '../registration/public-name.js';
import { groups } from '../divisions/group-schema.js';
import { buildAdminTableSnapshot, buildTableSnapshot, setRowColumns, stageColumns, type SetRow, type TableMatchRow, type TableRow } from './snapshot.js';
import type { PublicTableSnapshot } from './snapshot-schema.js';
import type { AdminTableSnapshot } from './admin-board-schema.js';

/**
 * Every table in the shape of `getTableSnapshot` (DSH-002 AC1, PLT-002 AC1), each with its own sequence
 * number, in ONE repeatable-read read-only transaction: a tap that commits during the read is seen by none
 * of the queries. Three queries however many tables there are (the tables, the open matches of all of them
 * with names and live state, the set rows of the matches in play with their stamps). Tables are listed by label in natural
 * order (Slovak collation, numbers as numbers: "2" before "10", #1094), then by id.
 */
export function readTablesSnapshot(
  db: Db,
  /** Test seam: runs after the first read and before the others, to prove the snapshot stays consistent. */
  betweenReads?: () => Promise<void>,
  /** DSH-001 item 5: only this tournament's tables; left out, every table (the old tournament-less routes). */
  tournamentId?: string,
): Promise<{ tables: PublicTableSnapshot[] }> {
  return readTables(db, buildTableSnapshot, publicNameSql, betweenReads, tournamentId);
}

/**
 * The admin control room board (TAB-006 AC1, #902): the same read as `readTablesSnapshot`, with each match's
 * `version` added (`adminTableSnapshotSchema`), so the admin can move, reorder and swap queued matches (TAB-004).
 * Never served on a public route or sent on a live channel.
 */
export function readAdminTablesBoard(
  db: Db,
  betweenReads?: () => Promise<void>,
  /** ADM-011 item 3: only this tournament's tables; left out, every table (the old mount, platform admins). */
  tournamentId?: string,
): Promise<{ tables: AdminTableSnapshot[] }> {
  return readTables(db, buildAdminTableSnapshot, realNameSql, betweenReads, tournamentId);
}

type PlayerNameColumns = Parameters<typeof publicNameSql>[0];

/** The admin board shows the real name (REG-008 item 6). */
const realNameSql = (player: PlayerNameColumns): SQL<string> => sql<string>`${player.name}`;

async function readTables<T>(
  db: Db,
  build: (table: TableRow, rows: readonly TableMatchRow[], sets: readonly SetRow[]) => T,
  nameOf: (player: PlayerNameColumns) => SQL<string>,
  betweenReads?: () => Promise<void>,
  tournamentId?: string,
): Promise<{ tables: T[] }> {
  return db.transaction(
    async (tx) => {
      // Natural order (#1094): "2" before "10". The ICU collation in SQL compares digits as text, so sort here.
      const tableRows = sortTablesByLabel(
        await tx
          .select({ id: tables.id, label: tables.label, status: tables.status, seq: tables.eventSeq })
          .from(tables)
          .where(tournamentId === undefined ? undefined : eq(tables.tournamentId, tournamentId)),
      );
      if (tableRows.length === 0) return { tables: [] };
      await betweenReads?.();

      const playerA = alias(players, 'player_a');
      const playerB = alias(players, 'player_b');
      const rows = await tx
        .select({
          tableId: matches.tableId,
          id: matches.id,
          version: matches.version,
          status: matches.status,
          position: matches.queuePosition,
          bestOf: matches.bestOf,
          refereeName: matches.refereeName,
          nameA: nameOf(playerA),
          nameB: nameOf(playerB),
          nicknameA: playerA.nickname,
          nicknameB: playerB.nickname,
          pointsA: liveMatchStates.pointsA,
          pointsB: liveMatchStates.pointsB,
          currentSet: liveMatchStates.currentSet,
          firstServer: liveMatchStates.firstServer,
          startLeft: matches.startLeft,
          timeoutEnd: liveMatchStates.timeoutEnd,
          timeoutPlayer: liveMatchStates.timeoutPlayer,
          timeoutUsedA: matches.timeoutUsedA,
          timeoutUsedB: matches.timeoutUsedB,
          yellowCardA: matches.yellowCardA,
          yellowCardB: matches.yellowCardB,
          redCardA: matches.redCardA,
          redCardB: matches.redCardB,
          ...stageColumns,
        })
        .from(matches)
        .leftJoin(playerA, eq(playerA.id, matches.playerAId))
        .leftJoin(playerB, eq(playerB.id, matches.playerBId))
        .leftJoin(liveMatchStates, eq(liveMatchStates.matchId, matches.id))
        .leftJoin(groups, eq(groups.id, matches.groupId))
        .where(
          and(
            inArray(matches.tableId, tableRows.map((t) => t.id)),
            inArray(matches.status, ['scheduled', 'called', 'in_play']),
          ),
        )
        .orderBy(asc(matches.queuePosition), asc(matches.id));

      const byTable = new Map<string, TableMatchRow[]>();
      for (const r of rows) {
        if (r.tableId === null) continue;
        const list = byTable.get(r.tableId) ?? [];
        list.push(r);
        byTable.set(r.tableId, list);
      }

      const playingIds = rows.filter((r) => r.status === 'in_play').map((r) => r.id);
      const setsByMatch = new Map<string, SetRow[]>();
      if (playingIds.length > 0) {
        const sets = await tx
          .select({ matchId: games.matchId, ...setRowColumns })
          .from(games)
          .where(inArray(games.matchId, playingIds))
          .orderBy(asc(games.matchId), asc(games.index));
        for (const { matchId, ...g } of sets) {
          const list = setsByMatch.get(matchId) ?? [];
          list.push(g);
          setsByMatch.set(matchId, list);
        }
      }

      return {
        tables: tableRows.map((t) => {
          const own = byTable.get(t.id) ?? [];
          const playing = own.find((r) => r.status === 'in_play');
          return build(t, own, playing ? (setsByMatch.get(playing.id) ?? []) : []);
        }),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}
