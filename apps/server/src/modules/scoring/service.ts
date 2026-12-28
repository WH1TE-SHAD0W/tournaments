import { compareDivisions, poolDivisionName } from '@tournaments/rules';
import type { Db } from '../../lib/db.js';
import { divisions } from '../divisions/schema.js';
import { tournaments } from '../tournament/schema.js';
import { resolveNoShowMinutes } from '../tournament/validation.js';
import { games, matches, type NewMatch } from './schema.js';
import { liveMatchStates } from './live-schema.js';
import { groups } from '../divisions/group-schema.js';
import { players } from '../registration/schema.js';
import { tables } from '../tables/schema.js';
import { and, asc, eq, inArray, isNotNull, ne, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { DEFAULT_BEST_OF, playoffRowOf, readFormatRecord, resolveRowBestOf, sortTablesByLabel, type FormatRow } from '@tournaments/rules';

/**
 * DIV-010 items 4 and 5: the best-of of a new match of this division, stage and round. A playoff round is placed in its
 * row by its distance from the final, so the bracket's number of main rounds is needed (`mainRounds`; without it, the
 * highest round of the division's playoff matches, at least `round`). Group matches use the `group` row.
 */
export async function resolveMatchBestOf(
  db: Db,
  divisionId: string,
  stage: 'group' | 'playoff',
  round: number,
  mainRounds?: number,
): Promise<number> {
  const [div] = await db.select().from(divisions).where(eq(divisions.id, divisionId)).limit(1);
  if (!div) {
    return DEFAULT_BEST_OF;
  }
  const [tourn] = await db.select().from(tournaments).where(eq(tournaments.id, div.tournamentId)).limit(1);
  const matchFormats = readFormatRecord(tourn?.settings ?? null).matchFormats;
  let row: FormatRow = 'group';
  if (stage === 'playoff') {
    let rounds = mainRounds;
    if (rounds === undefined) {
      const [top] = await db
        .select({ round: sql<number | null>`max(${matches.round})` })
        .from(matches)
        .where(and(eq(matches.divisionId, divisionId), eq(matches.stage, 'playoff')));
      rounds = Math.max(round, Number(top?.round ?? 0));
    }
    row = playoffRowOf(round, rounds);
  }
  return resolveRowBestOf(matchFormats, div.bestOfOverrides, row);
}

/**
 * Creates a match, stamping its best-of format when created (DIV-010 AC3).
 */
export async function createMatch(
  db: Db,
  input: Omit<NewMatch, 'bestOf'> & { bestOf?: number }
): Promise<typeof matches.$inferSelect> {
  let bestOf = input.bestOf;
  if (bestOf === undefined && input.divisionId && input.stage && input.round !== undefined) {
    bestOf = await resolveMatchBestOf(db, input.divisionId, input.stage as 'group' | 'playoff', input.round);
  }
  const [created] = await db.insert(matches).values({
    ...input,
    bestOf: bestOf ?? 3,
  }).returning();
  return created;
}

// The match-version guard for the other scoring endpoints and modules (ADR 0011). The state reader
// and the error body types stay private to this module.
export { DEVICE_ID_HEADER, deviceIdSchema } from './device-id.js';
export { clearRefereeSession, replaceRefereeSession, REFEREE_COOKIE_NAME } from './session-cookie.js';
export { startMatch, startMatchBodySchema, MATCH_LOCK_TTL_MS, START_LOCK_TIMEOUT_MS, MatchBusyError, type StartMatchInput } from './start-match.js';
export { confirmSetForMatch, confirmSetBodySchema, type ConfirmSetInput, type ConfirmSetResult } from './confirm-set.js';
export { takeOverMatch, takeOverMatchAsAdmin, takeoverBodySchema, adminTakeoverBodySchema, type TakeoverInput, type AdminTakeoverInput, type TakeoverResult } from './takeover.js';
export { applyTap, tapBodySchema, type TapInput, type TapResult } from './tap.js';
export { applyUndo, undoBodySchema, type UndoInput, type UndoReply } from './undo.js';
export { applyTimeout, timeoutBodySchema, timeoutPlayerBodySchema, type TimeoutUsed, TIMEOUT_DURATION_MS, type TimeoutInput, type TimeoutReply, type TimeoutAction } from './timeout.js';
export { finishMatch, finishMatchBodySchema, type FinishMatchInput, type FinishMatchResult } from './finish-match.js';
export { retireMatch, retireBodySchema, type RetireBody, type RetireResult } from './retire.js';
export { applyCard, cardBodySchema, cardRemoveBodySchema, cardsOf, type CardInput, type CardRemoveInput, type CardReply, type MatchCards } from './card.js';
export { correctMatch, correctionBodySchema, correctMatchInTx, previewCorrection, previewCorrectionInTx, type CorrectionBody, type CorrectionResult } from './correct.js';
export { editMatchAsAdmin, editMatchAsAdminInTx, previewAdminEdit, previewAdminEditInTx, readMatchForEdit, adminEditBodySchema, type AdminMatchView, type AdminEditBody, type AdminEditResult } from './admin-edit.js';
export type { KnockOnPreview } from '../playoffs/service.js';
export { recordWalkover, recordWalkoverInTx, walkoverBodySchema, type WalkoverBody, type WalkoverCoreInput, type WalkoverResult } from './walkover.js';
export { recordWithdrawalWalkovers, recordWalkoverOnNewMatchInTx, type WithdrawalWalkoverCounts } from './walkover.js';
export { isLockTimeout } from './live-guard.js';
export { findInPlayConflict } from './play-conflicts.js';
export {
  MatchConflictError,
  matchVersionSchema,
  matchVersionBodySchema,
  withMatchVersion,
  nextMatchVersion,
  updateMatchGuarded,
  runMatchMutation,
  type MatchMutationResult,
} from './match-version.js';

// ---------------------------------------------------------------------------------------------
// SCO-002: the referee's match list.
// ---------------------------------------------------------------------------------------------

/** How the lock on a live match relates to the asking device. The device id itself is never returned. */
export type RefereeLockState = 'none' | 'own' | 'other' | 'expired';

/** A player as the referee sees them: the real name and the nickname, null when none (REG-008 item 6). */
export interface RefereePlayer {
  id: string;
  name: string;
  nickname: string | null;
}

export interface RefereeListMatch {
  id: string;
  version: number;
  status: 'scheduled' | 'called' | 'in_play';
  stage: 'group' | 'playoff' | 'decider';
  /** Sets to win the match is best of 3, 5 or 7 (the rules decide the sets needed, SCO-007). */
  bestOf: number;
  round: number;
  queuePosition: number | null;
  divisionName: string;
  groupName: string | null;
  playerA: RefereePlayer;
  playerB: RefereePlayer;
  /** Typed name of the referee who started the match; only on live matches. */
  refereeName: string | null;
  /** `none` unless the match is live; `expired` = the lock ran out, anyone may take it over. */
  lock: RefereeLockState;
  /**
   * Called matches only: when the match was called (its last change, as an ISO time) and when the no-show
   * timer runs out (SCO-011); the phone prompts for a walkover from then on. Null for other matches.
   */
  calledAt: string | null;
  noShowAt: string | null;
  /**
   * Score of a live match: the current set's points and the sets already won; null before the first tap row exists.
   * `lastTapSeq` (LIV-003) is sent only to the device that holds the lock, so its next tap carries the right sequence number
   * after a reload; every other device gets null.
   */
  score: {
    currentSet: number;
    pointsA: number;
    pointsB: number;
    setsA: number;
    setsB: number;
    lastTapSeq: number | null;
    /**
     * When the running one-minute timeout ends (SCO-009, LIV-005 AC3): the same mark the live state keeps. Null when no
     * timeout runs. A phone reloaded during a timeout counts down from it (SCO-013 AC4).
     */
    timeoutEnd: string | null;
    /**
     * SCO-009 item 1: whose timeout runs ('A' or 'B'), from the live state, so a phone reloaded or taken over during a
     * timeout names that player on its countdown. Null when no timeout runs.
     */
    timeoutPlayer: 'A' | 'B' | null;
    /**
     * The finished sets of the match (SCO-007 AC1): the points of each one, in order. The same data the sets count
     * above is counted from, so a phone can take both from one list. Empty when no set is finished yet.
     */
    games: { index: number; pointsA: number; pointsB: number }[];
    /** The first server of the match (RUL-002 AC1); the phone computes who serves now from it, the set and the score. */
    firstServer: 'A' | 'B';
    /**
     * SCO-015: the player on the referee's left when the match started; null for a match started before sides were
     * saved (AC7: player A stays on the left). The phone puts the panels on their sides from it and the set number.
     */
    startLeft: 'A' | 'B' | null;
    /** SCO-009 item 4: which player has used their one timeout (the phone greys that player's button). */
    timeoutUsed: { A: boolean; B: boolean };
    /** SCO-016 item 1: the cards given, by side (the phone shows them in colour). */
    cards: { A: { yellow: boolean; red: boolean }; B: { yellow: boolean; red: boolean } };
    /** When the current set started (its game row's stamp, SCO-014); null when the row has no stamp. */
    setStartedAt: string | null;
    /** When the match started: the first set's stamp (SCO-014); null when no stamp exists. */
    matchStartedAt: string | null;
  } | null;
}

/**
 * A completed match whose result the referee may still correct (SCO-012 AC1): its stage is still open (a group or decider
 * match while the division is at `group_stage`, a playoff match while it is at `playoffs`). `divisionName` and `groupName`
 * (null for a playoff or decider match) say where it is; `sets` are its finished sets, in order. The players are the two
 * the list already shows.
 */
export interface RefereeCompletedMatch {
  id: string;
  version: number;
  stage: 'group' | 'playoff' | 'decider';
  bestOf: number;
  divisionName: string;
  groupName: string | null;
  playerA: RefereePlayer;
  playerB: RefereePlayer;
  winner: 'A' | 'B' | null;
  sets: { index: number; pointsA: number; pointsB: number }[];
}

export interface RefereeMatchList {
  tables: { id: string; label: string; status: 'free' | 'in_play' | 'out_of_service'; matches: RefereeListMatch[] }[];
  rest: RefereeListMatch[];
  /** Completed matches the referee may still correct (SCO-012 AC1), by division name, then round; empty when none. */
  completed: RefereeCompletedMatch[];
  /** The server's clock when the list was read (ISO); the phone derives its clock offset from it (SCO-014 AC2). */
  serverTime: string;
}

const collatorSk = new Intl.Collator('sk', { numeric: true });
const STATUS_ORDER: Record<string, number> = { in_play: 0, called: 1, scheduled: 2 };

/**
 * One query (matches joined to table, division, group, both players and the live row; the won-set
 * counts are scalar subqueries). Reads only, writes nothing.
 *
 * Shown: matches that are `in_play`, `called` or `scheduled`, in a division at `group_stage` or
 * `playoffs`, with both players known, and:
 *  - a `called` or `in_play` match always, even on an out-of-service table (after a phone dies someone
 *    must be able to take it over; TAB-001 AC3 moves only queued matches) and even with no table (`rest`);
 *  - a `scheduled` (queued) match only on a table that is not `out_of_service`.
 * Never shown: finished matches (completed, walkover, retired, cancelled); queued matches on an
 * out-of-service table; queued matches with no table (they are not on any queue yet, AC1);
 * matches of divisions that are not started (`pool`, `started` before the groups exist) or already
 * `completed`; playoff matches whose players are not known yet.
 * Order: tables by label (numeric aware: "9" before "10"); in a table in play, called, then the queue by
 * position; `rest` (a called or live match with no table) by division name, round, id.
 */
/**
 * The referee's list as ONE snapshot (repeatable read, read only): the rows and the finished sets of the live matches
 * agree with each other, as `readRefereeMatchState` does for one match.
 */
export async function listRefereeMatches(
  db: Db,
  options: { deviceId?: string; tournamentId?: string } = {},
): Promise<RefereeMatchList> {
  return db.transaction((tx) => listRefereeMatchesIn(tx as unknown as Db, options), {
    isolationLevel: 'repeatable read',
    accessMode: 'read only',
  });
}

async function listRefereeMatchesIn(
  db: Db,
  options: { deviceId?: string; tournamentId?: string },
): Promise<RefereeMatchList> {
  const pa = alias(players, 'player_a');
  const pb = alias(players, 'player_b');
  const rows = await db
    .select({
      id: matches.id,
      version: matches.version,
      status: matches.status,
      stage: matches.stage,
      bestOf: matches.bestOf,
      round: matches.round,
      queuePosition: matches.queuePosition,
      refereeName: matches.refereeName,
      updatedAt: matches.updatedAt,
      tournamentSettings: tournaments.settings,
      lockDeviceId: matches.lockDeviceId,
      // Expired or not is decided by the database's clock, as in the takeover (SCO-004 AC1).
      lockedNow: sql<boolean>`${matches.lockExpiry} > clock_timestamp()`,
      tableId: tables.id,
      tableLabel: tables.label,
      tableStatus: tables.status,
      divisionName: divisions.name,
      pool: divisions.pool,
      minAge: divisions.minAge,
      sexRule: divisions.sexRule,
      groupName: groups.name,
      playerAId: pa.id,
      playerAName: pa.name,
      playerANickname: pa.nickname,
      playerBId: pb.id,
      playerBName: pb.name,
      playerBNickname: pb.nickname,
      currentSet: liveMatchStates.currentSet,
      firstServer: liveMatchStates.firstServer,
      startLeft: matches.startLeft,
      timeoutUsedA: matches.timeoutUsedA,
      timeoutUsedB: matches.timeoutUsedB,
      yellowCardA: matches.yellowCardA,
      yellowCardB: matches.yellowCardB,
      redCardA: matches.redCardA,
      redCardB: matches.redCardB,
      pointsA: liveMatchStates.pointsA,
      pointsB: liveMatchStates.pointsB,
      lastTapSeq: liveMatchStates.lastTapSeq,
      timeoutEnd: liveMatchStates.timeoutEnd,
      timeoutPlayer: liveMatchStates.timeoutPlayer,
      setsA: sql<number>`(select count(*)::int from ${games} g where g.match_id = ${matches.id} and g.ended_at is not null and g.points_a > g.points_b and ${matches.status} = 'in_play')`,
      setsB: sql<number>`(select count(*)::int from ${games} g where g.match_id = ${matches.id} and g.ended_at is not null and g.points_b > g.points_a and ${matches.status} = 'in_play')`,
    })
    .from(matches)
    .innerJoin(divisions, eq(divisions.id, matches.divisionId))
    .innerJoin(tournaments, eq(tournaments.id, divisions.tournamentId))
    .innerJoin(pa, eq(pa.id, matches.playerAId))
    .innerJoin(pb, eq(pb.id, matches.playerBId))
    .leftJoin(tables, eq(tables.id, matches.tableId))
    .leftJoin(groups, eq(groups.id, matches.groupId))
    .leftJoin(liveMatchStates, eq(liveMatchStates.matchId, matches.id))
    .where(
      and(
        inArray(matches.status, ['in_play', 'called', 'scheduled']),
        inArray(divisions.stage, ['group_stage', 'playoffs']),
        // SCO-001 item 6: the signed-in tournament's matches only (left out: every tournament, as before #1029).
        options.tournamentId === undefined ? undefined : eq(divisions.tournamentId, options.tournamentId),
        or(
          inArray(matches.status, ['in_play', 'called']),
          and(isNotNull(matches.tableId), ne(tables.status, 'out_of_service')),
        ),
      ),
    );

  // The finished sets of the live matches listed, in one query for all of them (never one per match), in set order.
  const liveIds = rows.filter((r) => r.status === 'in_play' && r.currentSet !== null).map((r) => r.id);
  // The set rows (finished and the open one) with their start stamps (SCO-014): one read for all of them.
  const setRows = liveIds.length === 0
    ? []
    : await db
        .select({
          matchId: games.matchId,
          index: games.index,
          pointsA: games.pointsA,
          pointsB: games.pointsB,
          startedAt: games.startedAt,
          endedAt: games.endedAt,
        })
        .from(games)
        .where(inArray(games.matchId, liveIds))
        .orderBy(asc(games.matchId), asc(games.index));
  const gamesByMatch = new Map<string, { index: number; pointsA: number; pointsB: number }[]>();
  const startByMatch = new Map<string, { first: Date | null; current: Date | null }>();
  for (const g of setRows) {
    if (g.endedAt !== null) {
      const list = gamesByMatch.get(g.matchId) ?? [];
      list.push({ index: g.index, pointsA: g.pointsA, pointsB: g.pointsB });
      gamesByMatch.set(g.matchId, list);
    }
    const start = startByMatch.get(g.matchId) ?? { first: null, current: null };
    if (g.index === 1) start.first = g.startedAt;
    if (g.endedAt === null) start.current = g.startedAt;
    startByMatch.set(g.matchId, start);
  }

  const completed = await completedCorrectableIn(db);

  const shaped = rows.map((r) => {
    const live = r.status === 'in_play';
    let lock: RefereeLockState = 'none';
    if (live && r.lockDeviceId) {
      // The holder's own device is `own` even after the lock ran out: its next tap renews the lock (SCO-005), so its match stays on top.
      if (options.deviceId !== undefined && r.lockDeviceId === options.deviceId) lock = 'own';
      else lock = r.lockedNow ? 'other' : 'expired';
    }
    const match: RefereeListMatch = {
      id: r.id,
      version: r.version,
      status: r.status as RefereeListMatch['status'],
      stage: r.stage,
      bestOf: r.bestOf,
      round: r.round,
      queuePosition: r.queuePosition,
      divisionName: poolDivisionName(r.divisionName, r.pool),
      groupName: r.groupName ?? null,
      playerA: { id: r.playerAId, name: r.playerAName, nickname: r.playerANickname },
      playerB: { id: r.playerBId, name: r.playerBName, nickname: r.playerBNickname },
      refereeName: live ? r.refereeName : null,
      lock,
      calledAt: r.status === 'called' ? r.updatedAt.toISOString() : null,
      noShowAt: r.status === 'called' ? new Date(r.updatedAt.getTime() + resolveNoShowMinutes(r.tournamentSettings) * 60_000).toISOString() : null,
      score:
        live && r.currentSet !== null
          ? {
              currentSet: r.currentSet,
              pointsA: r.pointsA ?? 0,
              pointsB: r.pointsB ?? 0,
              setsA: r.setsA,
              setsB: r.setsB,
              lastTapSeq: lock === 'own' ? r.lastTapSeq : null,
              timeoutEnd: r.timeoutEnd ? r.timeoutEnd.toISOString() : null,
              timeoutPlayer: r.timeoutEnd && (r.timeoutPlayer === 'A' || r.timeoutPlayer === 'B') ? r.timeoutPlayer : null,
              games: gamesByMatch.get(r.id) ?? [],
              firstServer: r.firstServer === 'B' ? 'B' : 'A',
              startLeft: r.startLeft === 'A' || r.startLeft === 'B' ? r.startLeft : null,
              timeoutUsed: { A: r.timeoutUsedA, B: r.timeoutUsedB },
              cards: { A: { yellow: r.yellowCardA, red: r.redCardA }, B: { yellow: r.yellowCardB, red: r.redCardB } },
              setStartedAt: startByMatch.get(r.id)?.current?.toISOString() ?? null,
              matchStartedAt: startByMatch.get(r.id)?.first?.toISOString() ?? null,
            }
          : null,
    };
    return { match, tableId: r.tableId, tableLabel: r.tableLabel, tableStatus: r.tableStatus };
  });

  const byTable = new Map<string, { id: string; label: string; status: 'free' | 'in_play' | 'out_of_service'; matches: RefereeListMatch[] }>();
  const rest: RefereeListMatch[] = [];
  for (const s of shaped) {
    if (s.tableId === null || s.tableLabel === null) {
      rest.push(s.match);
      continue;
    }
    let t = byTable.get(s.tableId);
    if (!t) {
      t = { id: s.tableId, label: s.tableLabel, status: s.tableStatus as 'free' | 'in_play' | 'out_of_service', matches: [] };
      byTable.set(s.tableId, t);
    }
    t.matches.push(s.match);
  }
  const tableList = sortTablesByLabel([...byTable.values()]);
  for (const t of tableList) {
    t.matches.sort(
      (x, y) =>
        STATUS_ORDER[x.status] - STATUS_ORDER[y.status] ||
        (x.queuePosition ?? Number.MAX_SAFE_INTEGER) - (y.queuePosition ?? Number.MAX_SAFE_INTEGER) ||
        collatorSk.compare(x.id, y.id),
    );
  }
  const listed = new Map(rows.map((r) => [r.id, { name: r.divisionName, pool: r.pool, minAge: r.minAge, sexRule: r.sexRule }]));
  rest.sort((x, y) => compareDivisions(listed.get(x.id)!, listed.get(y.id)!) || x.round - y.round || collatorSk.compare(x.id, y.id));
  return { tables: tableList, rest, completed, serverTime: new Date().toISOString() };
}

/**
 * The completed matches whose stage is still open (SCO-012 AC1): a group or decider match while its division is at
 * `group_stage`, a playoff match while it is at `playoffs`. Reads only, inside the list's snapshot. Ordered by division
 * (`compareDivisions`, DIV-015 item 8), then round, then id.
 */
async function completedCorrectableIn(db: Db): Promise<RefereeCompletedMatch[]> {
  const pa = alias(players, 'player_a');
  const pb = alias(players, 'player_b');
  const rows = await db
    .select({
      id: matches.id,
      version: matches.version,
      stage: matches.stage,
      bestOf: matches.bestOf,
      round: matches.round,
      winnerId: matches.winnerId,
      playerAId: pa.id,
      playerAName: pa.name,
      playerANickname: pa.nickname,
      playerBId: pb.id,
      playerBName: pb.name,
      playerBNickname: pb.nickname,
      playerIdA: matches.playerAId,
      divisionName: divisions.name,
      pool: divisions.pool,
      minAge: divisions.minAge,
      sexRule: divisions.sexRule,
      groupName: groups.name,
    })
    .from(matches)
    .innerJoin(divisions, eq(divisions.id, matches.divisionId))
    .leftJoin(groups, eq(groups.id, matches.groupId))
    .innerJoin(pa, eq(pa.id, matches.playerAId))
    .innerJoin(pb, eq(pb.id, matches.playerBId))
    .where(
      and(
        eq(matches.status, 'completed'),
        or(
          and(eq(matches.stage, 'playoff'), eq(divisions.stage, 'playoffs')),
          and(ne(matches.stage, 'playoff'), eq(divisions.stage, 'group_stage')),
        ),
      ),
    );
  if (rows.length === 0) return [];
  rows.sort((x, y) => compareDivisions({ ...x, name: x.divisionName }, { ...y, name: y.divisionName }) || x.round - y.round || collatorSk.compare(x.id, y.id));
  const ids = rows.map((r) => r.id);
  const setRows = await db
    .select({ matchId: games.matchId, index: games.index, pointsA: games.pointsA, pointsB: games.pointsB })
    .from(games)
    .where(inArray(games.matchId, ids))
    .orderBy(asc(games.matchId), asc(games.index));
  const setsByMatch = new Map<string, { index: number; pointsA: number; pointsB: number }[]>();
  for (const g of setRows) {
    const list = setsByMatch.get(g.matchId) ?? [];
    list.push({ index: g.index, pointsA: g.pointsA, pointsB: g.pointsB });
    setsByMatch.set(g.matchId, list);
  }
  return rows.map((r) => ({
    id: r.id,
    version: r.version,
    stage: r.stage as RefereeCompletedMatch['stage'],
    bestOf: r.bestOf,
    divisionName: poolDivisionName(r.divisionName, r.pool),
    groupName: r.groupName,
    playerA: { id: r.playerAId, name: r.playerAName, nickname: r.playerANickname },
    playerB: { id: r.playerBId, name: r.playerBName, nickname: r.playerBNickname },
    winner: r.winnerId === null ? null : r.winnerId === r.playerIdA ? 'A' : 'B',
    sets: setsByMatch.get(r.id) ?? [],
  }));
}
