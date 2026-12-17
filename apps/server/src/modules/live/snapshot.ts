import { and, asc, eq, inArray, isNotNull } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { currentServer, type FinishedSet } from '@tournaments/rules';
import type { Db } from '../../lib/db.js';
import { tables } from '../tables/schema.js';
import { matches, games } from '../scoring/schema.js';
import { liveMatchStates } from '../scoring/live-schema.js';
import { players } from '../registration/schema.js';
import type { PublicTableSnapshot } from './snapshot-schema.js';

/**
 * One table's state with the sequence number it reflects (LIV-005 AC1): for a screen that
 * reconnects, and for the 3-second polling fallback. Returns `null` for an unknown table.
 *
 * Everything is read in ONE repeatable-read transaction, so the sequence number is never newer
 * than the data: a tap commits its data and the table's `event_seq` increment together (LIV-001),
 * and this snapshot sees either both or neither. Three queries (table, matches with names and live
 * state, finished sets of the match in play), none per player or per queue row.
 */
export async function getTableSnapshot(
  db: Db,
  tableId: string,
  /** Test seam: runs after the first read and before the others, to prove the snapshot stays consistent. */
  betweenReads?: () => Promise<void>,
): Promise<PublicTableSnapshot | null> {
  return db.transaction(
    async (tx) => {
      const [table] = await tx
        .select({ id: tables.id, label: tables.label, status: tables.status, seq: tables.eventSeq })
        .from(tables)
        .where(eq(tables.id, tableId))
        .limit(1);
      if (!table) return null;
      await betweenReads?.();

      const playerA = alias(players, 'player_a');
      const playerB = alias(players, 'player_b');
      const rows = await tx
        .select({
          id: matches.id,
          status: matches.status,
          position: matches.queuePosition,
          bestOf: matches.bestOf,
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
        .where(and(eq(matches.tableId, tableId), inArray(matches.status, ['scheduled', 'called', 'in_play'])))
        .orderBy(asc(matches.queuePosition), asc(matches.id));

      const playing = rows.find((r) => r.status === 'in_play') ?? null;
      let finished: FinishedSet[] = [];
      if (playing) {
        const sets = await tx
          .select({ a: games.pointsA, b: games.pointsB })
          .from(games)
          .where(and(eq(games.matchId, playing.id), isNotNull(games.endedAt)))
          .orderBy(asc(games.index));
        finished = sets.map((g) => ({ player1Points: g.a, player2Points: g.b }));
      }

      let current: PublicTableSnapshot['current'] = null;
      if (playing) {
        const pointsA = playing.pointsA ?? 0;
        const pointsB = playing.pointsB ?? 0;
        const setIndex = Math.max(0, (playing.currentSet ?? 1) - 1);
        const bestOf = playing.bestOf as 3 | 5 | 7;
        const server = currentServer({
          bestOf,
          sets: finished,
          player1CurrentPoints: pointsA,
          player2CurrentPoints: pointsB,
          firstServer: playing.firstServer === 'B' ? 2 : 1,
          setIndex,
        });
        current = {
          matchId: playing.id,
          status: 'in_play',
          playerA: playing.nameA,
          playerB: playing.nameB,
          bestOf: playing.bestOf,
          sets: [
            finished.filter((s) => s.player1Points > s.player2Points).length,
            finished.filter((s) => s.player2Points > s.player1Points).length,
          ],
          points: [pointsA, pointsB],
          setIndex,
          server: server === 1 ? 'A' : 'B',
          timeoutEndsAt: playing.timeoutEnd ? playing.timeoutEnd.toISOString() : null,
        };
      }

      return {
        id: table.id,
        label: table.label,
        status: table.status,
        seq: table.seq,
        current,
        queue: rows
          .filter((r) => r.status !== 'in_play')
          .map((r, i) => ({
            matchId: r.id,
            position: r.position ?? i + 1,
            called: r.status === 'called',
            playerA: r.nameA,
            playerB: r.nameB,
          })),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}
