import { and, asc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { FinishedSet } from '@tournaments/rules';
import type { Db } from '../../lib/db.js';
import { tables } from '../tables/schema.js';
import { matches, games } from '../scoring/schema.js';
import { liveMatchStates } from '../scoring/live-schema.js';
import { players } from '../registration/schema.js';
import { buildAdminTableSnapshot, buildTableSnapshot, type TableMatchRow, type TableRow } from './snapshot.js';
import type { PublicTableSnapshot } from './snapshot-schema.js';
import type { AdminTableSnapshot } from './admin-board-schema.js';

/**
 * Every table in the shape of `getTableSnapshot` (DSH-002 AC1, PLT-002 AC1), each with its own sequence
 * number, in ONE repeatable-read read-only transaction: a tap that commits during the read is seen by none
 * of the queries. Three queries however many tables there are (the tables, the open matches of all of them
 * with names and live state, the finished sets of the matches in play). Tables are listed by label in the
 * Slovak collation, then by id.
 */
export function readTablesSnapshot(
  db: Db,
  /** Test seam: runs after the first read and before the others, to prove the snapshot stays consistent. */
  betweenReads?: () => Promise<void>,
): Promise<{ tables: PublicTableSnapshot[] }> {
  return readTables(db, buildTableSnapshot, betweenReads);
}

/**
 * The admin control room board (TAB-006 AC1, #902): the same read as `readTablesSnapshot`, with each match's
 * `version` added (`adminTableSnapshotSchema`), so the admin can move, reorder and swap queued matches (TAB-004).
 * Never served on a public route or sent on a live channel.
 */
export function readAdminTablesBoard(
  db: Db,
  betweenReads?: () => Promise<void>,
): Promise<{ tables: AdminTableSnapshot[] }> {
  return readTables(db, buildAdminTableSnapshot, betweenReads);
}

async function readTables<T>(
  db: Db,
  build: (table: TableRow, rows: readonly TableMatchRow[], finished: readonly FinishedSet[]) => T,
  betweenReads?: () => Promise<void>,
): Promise<{ tables: T[] }> {
  return db.transaction(
    async (tx) => {
      const tableRows = await tx
        .select({ id: tables.id, label: tables.label, status: tables.status, seq: tables.eventSeq })
        .from(tables)
        .orderBy(sql`${tables.label} COLLATE "sk_sk_icu" ASC`, asc(tables.id));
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
          nameA: playerA.name,
          nameB: playerB.name,
          pointsA: liveMatchStates.pointsA,
          pointsB: liveMatchStates.pointsB,
          currentSet: liveMatchStates.currentSet,
          firstServer: liveMatchStates.firstServer,
          timeoutEnd: liveMatchStates.timeoutEnd,
        })
        .from(matches)
        .leftJoin(playerA, eq(playerA.id, matches.playerAId))
        .leftJoin(playerB, eq(playerB.id, matches.playerBId))
        .leftJoin(liveMatchStates, eq(liveMatchStates.matchId, matches.id))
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
      const finishedByMatch = new Map<string, FinishedSet[]>();
      if (playingIds.length > 0) {
        const sets = await tx
          .select({ matchId: games.matchId, a: games.pointsA, b: games.pointsB })
          .from(games)
          .where(and(inArray(games.matchId, playingIds), isNotNull(games.endedAt)))
          .orderBy(asc(games.matchId), asc(games.index));
        for (const g of sets) {
          const list = finishedByMatch.get(g.matchId) ?? [];
          list.push({ player1Points: g.a, player2Points: g.b });
          finishedByMatch.set(g.matchId, list);
        }
      }

      return {
        tables: tableRows.map((t) => {
          const own = byTable.get(t.id) ?? [];
          const playing = own.find((r) => r.status === 'in_play');
          return build(t, own, playing ? (finishedByMatch.get(playing.id) ?? []) : []);
        }),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}
