import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { currentServer, playoffRoundCode } from '@tournaments/rules';
import type { Db } from '../../lib/db.js';
import { tables } from '../tables/schema.js';
import { matches, games } from '../scoring/schema.js';
import { liveMatchStates } from '../scoring/live-schema.js';
import { players } from '../registration/schema.js';
import { publicNameSql } from '../registration/public-name.js';
import { groups } from '../divisions/group-schema.js';
import type { PublicMatchStage, PublicTableSnapshot } from './snapshot-schema.js';
import type { AdminTableSnapshot } from './admin-board-schema.js';

// ADR 0011 exceptions, listed on purpose: this read-only snapshot queries other modules' tables
// directly (one transaction, three queries, so the sequence number matches the data) instead of
// calling their services: tables (`tables`), scoring (`matches`, `games`, `liveMatchStates`) and
// registration (`players`, names only), divisions (`groups`, the group's name for the stage line). Other modules reach this file only through `service.ts`.

/**
 * One table's state with the sequence number it reflects (LIV-005 AC1): for a screen that
 * reconnects, and for the 3-second polling fallback. Returns `null` for an unknown table.
 *
 * Everything is read in ONE repeatable-read transaction, so the sequence number is never newer
 * than the data: a tap commits its data and the table's `event_seq` increment together (LIV-001),
 * and this snapshot sees either both or neither. Three queries (table, matches with names and live
 * state, the set rows of the match in play with their stamps), none per player or per queue row.
 */
export async function readTableSnapshot(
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
          refereeName: matches.refereeName,
          nameA: publicNameSql(playerA),
          nameB: publicNameSql(playerB),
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
        .where(and(eq(matches.tableId, tableId), inArray(matches.status, ['scheduled', 'called', 'in_play'])))
        .orderBy(asc(matches.queuePosition), asc(matches.id));

      const playing = rows.find((r) => r.status === 'in_play') ?? null;
      let sets: SetRow[] = [];
      if (playing) {
        sets = await tx
          .select(setRowColumns)
          .from(games)
          .where(eq(games.matchId, playing.id))
          .orderBy(asc(games.index));
      }

      return buildTableSnapshot(table, rows, sets);
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}

/**
 * One set row of the match in play (finished or the open one) with its stamps (SCO-014 item 1): the finished sets
 * (`endedAt` set) give the sets won, the serve and `games`; the open one gives `setStartedAt`; set 1 gives `matchStartedAt`.
 */
export interface SetRow {
  index: number;
  pointsA: number;
  pointsB: number;
  startedAt: Date | null;
  endedAt: Date | null;
}

/** The columns of `SetRow`, for the one query that reads them (single table or all tables). */
export const setRowColumns = {
  index: games.index,
  pointsA: games.pointsA,
  pointsB: games.pointsB,
  startedAt: games.startedAt,
  endedAt: games.endedAt,
};

/**
 * The columns of the stage line (DSH-007 item 2, #1102), read in the same matches query (no query more): the stage,
 * the group's id and name, the round, the division's last playoff round (the bracket size) and whether this match is
 * the third-place match (another match sends its loser here). The two correlated subqueries run only for the few open
 * matches on the tables (a small scan of a few hundred matches each). They refer to the outer, unaliased `matches` row
 * (`"matches"."division_id"`, `"matches"."id"`); the inner rows are `m2` and `m3`, so keep the outer table unaliased.
 */
export const stageColumns = {
  stage: matches.stage,
  groupId: matches.groupId,
  groupName: groups.name,
  round: matches.round,
  lastPlayoffRound: sql<number | null>`(select max(m2.round) from matches m2 where m2.division_id = ${matches.divisionId} and m2.stage = 'playoff')`.mapWith(
    (v: unknown) => (v === null ? null : Number(v)),
  ),
  thirdPlace: sql<boolean>`exists (select 1 from matches m3 where m3.loser_next_match_id = ${matches.id})`.mapWith(
    (v: unknown) => v === true || v === 't',
  ),
};

/** The stage line of one match from its read row (codes only; DSH-007 item 2). */
export function matchStageOf(row: TableMatchRow): PublicMatchStage {
  if (row.stage === 'group') {
    return row.groupId && row.groupName != null ? { kind: 'group', groupId: row.groupId, groupName: row.groupName } : null;
  }
  if (row.stage === 'decider') return { kind: 'decider' };
  if (row.stage === 'playoff' && typeof row.round === 'number') {
    const last = row.lastPlayoffRound ?? row.round;
    return { kind: 'playoff', round: playoffRoundCode(row.round, last, row.thirdPlace === true), number: row.round };
  }
  return null;
}

/** One table's row as the snapshot reads it. */
export interface TableRow {
  id: string;
  label: string;
  status: PublicTableSnapshot['status'];
  seq: number;
}

/** One open match of a table with its names and live state (null when no live state exists yet). */
export interface TableMatchRow {
  id: string;
  /** The match's optimistic-lock version; only the admin board shows it (`buildAdminTableSnapshot`). */
  version?: number;
  status: string;
  position: number | null;
  bestOf: number;
  /** The referee's typed name saved on the match; only the match in play shows it. */
  refereeName?: string | null;
  nameA: string | null;
  nameB: string | null;
  /** REG-008 item 6: read for the admin board only (`buildAdminTableSnapshot`), never copied into the public shape. */
  nicknameA?: string | null;
  nicknameB?: string | null;
  pointsA: number | null;
  pointsB: number | null;
  currentSet: number | null;
  firstServer: string | null;
  /** SCO-015: the player on the referee's left at the start; null before the start (read as 'A'). */
  startLeft?: string | null;
  timeoutEnd: Date | null;
  /** SCO-009 item 8: the player whose timeout runs; null when none (read as null when absent). */
  timeoutPlayer?: 'A' | 'B' | null;
  /** SCO-009 item 6, SCO-016 item 7: the used timeouts and the cards given, by side (public; read as false when absent). */
  timeoutUsedA?: boolean;
  timeoutUsedB?: boolean;
  yellowCardA?: boolean;
  yellowCardB?: boolean;
  redCardA?: boolean;
  redCardB?: boolean;
  /** DSH-007 item 2 (#1102): the stage line's inputs (see `stageColumns`); left out, the match has no stage line. */
  stage?: string;
  groupId?: string | null;
  groupName?: string | null;
  round?: number;
  lastPlayoffRound?: number | null;
  thirdPlace?: boolean;
}

/**
 * One table's public shape from its already read rows (shared by the single-table and the all-tables read,
 * so both answer the same shape). `sets` are the set rows of the match in play in set order, if there is one.
 */
export function buildTableSnapshot(
  table: TableRow,
  rows: readonly TableMatchRow[],
  sets: readonly SetRow[],
  /** The read's time: a timeout whose end has passed is not running (SCO-009 item 8). */
  now: Date = new Date(),
): PublicTableSnapshot {
  const playing = rows.find((r) => r.status === 'in_play') ?? null;
  let current: PublicTableSnapshot['current'] = null;
  if (playing) {
    const done = sets.filter((s) => s.endedAt !== null);
    const finished = done.map((s) => ({ player1Points: s.pointsA, player2Points: s.pointsB }));
    const open = sets.find((s) => s.endedAt === null) ?? null;
    const first = sets.find((s) => s.index === 1) ?? null;
    const pointsA = playing.pointsA ?? 0;
    const pointsB = playing.pointsB ?? 0;
    const setIndex = Math.max(0, (playing.currentSet ?? 1) - 1);
    const bestOf = playing.bestOf as 3 | 5 | 7;
    const server = currentServer({
      bestOf,
      sets: [...finished],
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
      timeoutPlayer:
        playing.timeoutEnd && playing.timeoutEnd.getTime() > now.getTime() && (playing.timeoutPlayer === 'A' || playing.timeoutPlayer === 'B')
          ? playing.timeoutPlayer
          : null,
      refereeName: playing.refereeName ?? null,
      startLeft: playing.startLeft === 'A' || playing.startLeft === 'B' ? playing.startLeft : null,
      timeoutUsed: { A: playing.timeoutUsedA === true, B: playing.timeoutUsedB === true },
      cards: {
        A: { yellow: playing.yellowCardA === true, red: playing.redCardA === true },
        B: { yellow: playing.yellowCardB === true, red: playing.redCardB === true },
      },
      games: done.map((s) => ({
        index: s.index,
        pointsA: s.pointsA,
        pointsB: s.pointsB,
        startedAt: s.startedAt ? s.startedAt.toISOString() : null,
        endedAt: (s.endedAt as Date).toISOString(),
      })),
      setStartedAt: open?.startedAt ? open.startedAt.toISOString() : null,
      matchStartedAt: first?.startedAt ? first.startedAt.toISOString() : null,
      stage: matchStageOf(playing),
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
        stage: matchStageOf(r),
      })),
  };
}

/**
 * One table on the admin board (#902): the public shape with each match's `version` and the players' nicknames added, for the queue change
 * route's optimistic lock (TAB-004). The public shape is built first and left as it is, so both stay in step.
 */
export function buildAdminTableSnapshot(
  table: TableRow,
  rows: readonly TableMatchRow[],
  sets: readonly SetRow[],
): AdminTableSnapshot {
  const base = buildTableSnapshot(table, rows, sets);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const added = (matchId: string) => {
    const row = byId.get(matchId);
    return { version: row?.version ?? 1, nicknameA: row?.nicknameA ?? null, nicknameB: row?.nicknameB ?? null };
  };
  return {
    ...base,
    current: base.current ? adminMatch({ ...base.current, ...added(base.current.matchId) }) : null,
    queue: base.queue.map(({ stage: _stage, ...item }) => ({ ...item, ...added(item.matchId) })),
  };
}

/**
 * The admin board keeps its shape without the referee's name, the TV card's set stamps and sides (see
 * `adminTableMatchSchema`); the cards and used timeouts stay (TAB-006 item 1).
 */
function adminMatch<T extends PublicTableMatch>(
  match: T,
): Omit<T, 'refereeName' | 'games' | 'setStartedAt' | 'matchStartedAt' | 'startLeft' | 'stage' | 'timeoutPlayer'> {
  const { refereeName: _name, games: _games, setStartedAt: _set, matchStartedAt: _match, startLeft: _left, stage: _stage, timeoutPlayer: _player, ...rest } =
    match;
  return rest;
}

type PublicTableMatch = NonNullable<PublicTableSnapshot['current']>;

/** How long a table's answer is reused (LIV-005 Default): never older than this when it is handed out. */
export const SNAPSHOT_KEEP_MS = 1000;
/** A read still unfinished after this long is not waited for: a new read starts (one stuck read blocks no viewer for ever). */
export const SNAPSHOT_UNFINISHED_MS = 5000;

type Entry = { startedAt: number; result: Promise<PublicTableSnapshot | null>; done: boolean };

/**
 * Shares the read for a table between viewers (LIV-005 Default): 250 screens polling every 3 s
 * would otherwise be about 83 transactions a second for one table. A caller that arrives while a
 * read is in flight gets that read; a finished read is kept for `keepMs`, counted from when the
 * read STARTED (so a kept answer is never older than `keepMs`). Unknown tables and failures are
 * not kept, so nothing grows with made-up ids and an error is never replayed. A screen that
 * reloads after a gap checks `seq` against the event that made it reload and asks again if it is
 * still behind.
 */
export function createSnapshotReader(
  db: Db,
  options: { keepMs?: number; unfinishedMs?: number; now?: () => number; read?: typeof readTableSnapshot } = {},
) {
  const keepMs = options.keepMs ?? SNAPSHOT_KEEP_MS;
  const unfinishedMs = options.unfinishedMs ?? SNAPSHOT_UNFINISHED_MS;
  const now = options.now ?? Date.now;
  const read = options.read ?? readTableSnapshot;
  const entries = new Map<string, Entry>();

  return function get(tableId: string): Promise<PublicTableSnapshot | null> {
    const existing = entries.get(tableId);
    if (existing) {
      const age = now() - existing.startedAt;
      // a finished read is kept for `keepMs`; an unfinished one is shared for `SNAPSHOT_UNFINISHED_MS` at most
      if (existing.done ? age < keepMs : age < unfinishedMs) return existing.result;
    }
    const entry: Entry = { startedAt: now(), done: false, result: undefined as unknown as Promise<PublicTableSnapshot | null> };
    entry.result = read(db, tableId).then(
      (snapshot) => {
        entry.done = true;
        if (snapshot === null && entries.get(tableId) === entry) entries.delete(tableId);
        return snapshot;
      },
      (error: unknown) => {
        if (entries.get(tableId) === entry) entries.delete(tableId);
        throw error;
      },
    );
    entries.set(tableId, entry);
    return entry.result;
  };
}

const readers = new WeakMap<Db, ReturnType<typeof createSnapshotReader>>();

/** The table snapshot the public route serves: one shared reader per database (see `createSnapshotReader`). */
export function getTableSnapshot(db: Db, tableId: string): Promise<PublicTableSnapshot | null> {
  let reader = readers.get(db);
  if (!reader) {
    reader = createSnapshotReader(db);
    readers.set(db, reader);
  }
  return reader(tableId);
}
