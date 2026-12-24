import type { Db } from '../../lib/db.js';
import { createHash, randomUUID } from 'node:crypto';
import { tables, type Table } from './schema.js';
import type { CreateTableInput, UpdateTableInput } from './validation.js';
import { matches } from '../scoring/schema.js';
import { eq, count, and, inArray, isNull, or, sql } from 'drizzle-orm';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import { auditService } from '../audit/service.js';
import { tournaments } from '../tournament/schema.js';
import { resolveQueueDepth, resolveTapToConfirm } from '../tournament/validation.js';
import { emitQueueChanged, emitRefresh, emitTableStatusChanged } from '../live/service.js';
import type { DbTransaction } from '../../lib/events.js';
import type { Match } from '../scoring/schema.js';
import { divisions } from '../divisions/schema.js';
import { groups, groupMemberships } from '../divisions/group-schema.js';
import { bergerRounds, MAX_TABLES, MIN_TABLES, sortTablesByLabel, swapBlockedHeads } from '@tournaments/rules';
import type { QueuedMatch, QueueTable } from '@tournaments/rules';
import { planDeal, type PlanGroup, type PlanMatch } from './deal-plan.js';
import { currentTournamentId } from '../../lib/current-tournament.js';

const ASSUMED_MATCH_MINUTES = 15;

export interface DealTableQueuesOptions {
  tournamentId?: string;
  queueDepth?: number;
  actorWho?: string;
  /** Set to false when the caller sends the queue events itself (one batch for all tables). Default true. */
  announce?: boolean;
  /** Matches an admin has just placed: a swap never takes them as the ready match nor moves them away. */
  keepMatchIds?: readonly string[];
  /** Groups the admin has just moved (TAB-007 item 3): a table that runs out does not take them back in this refill. */
  keepGroupIds?: readonly string[];
  /**
   * The admin's confirmation (TAB-003 item 4): deal and swap even in tap-to-confirm mode. Only
   * `confirmPendingMoves` sets it; every other caller is held while the mode is on.
   */
  confirmed?: boolean;
}

export interface DealTableQueuesResult {
  assigned: Array<{ matchId: string; tableId: string; queuePosition: number }>;
  affectedTableIds: string[];
  /** Matches called to their table because they became its current match (TAB-005 AC1). */
  called?: CalledMatch[];
  /** Blocked heads swapped for a ready match (TAB-003 AC3). */
  swapped?: SwappedHead[];
  /** Heads that are blocked and have no ready match to swap with, and were not called either. */
  blocked?: BlockedHead[];
  /** True when tap-to-confirm held the deal and the swaps for the admin (TAB-003 item 4); calls still happen. */
  held?: boolean;
}

export interface SwappedHead {
  /** The blocked head, now back in the queue where the ready match was. */
  blockedMatchId: string;
  /** The ready match, now at the head of `tableId`. */
  readyMatchId: string;
  tableId: string;
  fromTableId: string;
}

export interface BlockedHead {
  tableId: string;
  matchId: string;
  /** The player (id) who is busy, and the match that keeps them busy. */
  playerId: string;
  busyMatchId: string;
  cause: 'in_play' | 'head_clash';
}

export interface CalledMatch {
  matchId: string;
  tableId: string;
}

/**
 * Takes the transaction-scoped advisory lock that serialises every change to a tournament's table
 * queues. Callers that also update table rows (or the tournament row) must call this, or
 * `refillTableQueues`, BEFORE touching those rows: a deal holding the lock updates table rows
 * (event sequence), so a caller that holds a row lock and then waits for the advisory lock can
 * deadlock with it. Taking it twice in one transaction is harmless.
 */
export async function lockTableQueues(tx: DbTransaction, tournamentIdInput?: string): Promise<void> {
  const tournamentId = tournamentIdInput ?? (await currentTournamentId(tx));
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`deal-table-queues:${tournamentId}`}))`);
}

/**
 * Refills every table queue up to the tournament's queue depth setting (TAB-003 AC1) by dealing the
 * next matches of the master order (TAB-002 AC1, AC3; DIV-008 AC2). The decision is made by the
 * pure RUL-012 functions; this only reads state, calls them and writes the result.
 *
 * Must run inside the caller's transaction. It takes the advisory lock (see `lockTableQueues`), so
 * callers must take the lock, or call this, before they touch table rows. It emits one `queue`
 * event per affected table in that same transaction. Other modules call it when a queue gains
 * room: a finished match, walkover or retirement (#324), a withdrawal, a table back in service.
 */
export async function refillTableQueues(
  tx: DbTransaction,
  options: DealTableQueuesOptions = {},
): Promise<DealTableQueuesResult> {
  // TAB-003 item 4: in tap-to-confirm mode nothing is dealt and no head is swapped until the admin confirms
  // (`confirmPendingMoves`); what would be done is listed by `listPendingMoves`. A queue's own first match is
  // still called, because moving up a queue is not a refill or a swap (TAB-003 item 2, TAB-005 item 1).
  if (!options.confirmed) {
    const tournamentId = options.tournamentId ?? (await currentTournamentId(tx));
    await lockTableQueues(tx, tournamentId);
    const [tournament] = await tx.select({ settings: tournaments.settings }).from(tournaments).where(eq(tournaments.id, tournamentId)).limit(1);
    if (resolveTapToConfirm(tournament?.settings)) {
      // Giving a group its table is not a refill (TAB-007 item 1): it is done at once, the queues wait.
      const { affectedTableIds } = await dealIntoQueues(tx, { ...options, assignOnly: true });
      const { called } = await callCurrentMatches(tx, { tournamentId, actorWho: options.actorWho });
      return { assigned: [], affectedTableIds, called, swapped: [], blocked: [], held: true };
    }
  }
  // Both steps stay silent; the refill sends ONE `queue` event per table that was dealt into or swapped.
  const dealt = await dealIntoQueues(tx, { ...options, announce: false });
  // A head that is blocked by a busy player is swapped for a ready match (TAB-003 AC3); the new head is
  // then called below.
  const swap = await swapBlockedQueueHeads(tx, { tournamentId: options.tournamentId, actorWho: options.actorWho, announce: false, keepMatchIds: options.keepMatchIds });
  const queueTableIds = [...new Set([...dealt.affectedTableIds, ...swap.affectedTableIds])].sort();
  if (options.announce !== false && queueTableIds.length > 0) await emitQueueChanged(tx, queueTableIds);
  // Whatever the deal did, a table may now have a first match that nobody has called: a queue just got
  // its first match, a player became free for another table's first match. Look at every table; each
  // table where a call is made gets a `match` event (a dealt table also got its `queue` event).
  const { called } = await callCurrentMatches(tx, { tournamentId: options.tournamentId, actorWho: options.actorWho });
  const calledIds = new Set(called.map((c) => c.matchId));
  return {
    ...dealt,
    affectedTableIds: queueTableIds,
    called,
    swapped: swap.swapped,
    blocked: swap.blocked.filter((b) => !calledIds.has(b.matchId)),
  };
}

function toQueuedMatch(m: Match, called: boolean): QueuedMatch {
  return {
    matchId: m.id,
    divisionId: m.divisionId,
    groupId: m.groupId ?? '',
    roundIndex: m.round,
    matchIndex: 0,
    player1: 0,
    player2: 0,
    player1Key: m.playerAId ?? `${m.id}:a`,
    player2Key: m.playerBId ?? `${m.id}:b`,
    called,
  };
}

/**
 * Swaps every blocked queue head for a ready match from another queue, as RUL-013 says (TAB-003 AC3),
 * through `swapBlockedHeads` in `packages/rules`. A head is blocked when one of its players is in play
 * at another table or is in the head the rules keep for another table. A head with no ready match to
 * swap with is reported in `blocked` and its queue is left as it is.
 *
 * It takes the queue lock first, then reads. Each match that moved (the blocked head and the ready
 * match) takes the other's table and queue position, becomes `scheduled` (a call belongs to a table,
 * so the old one is withdrawn; `refillTableQueues` calls the new heads afterwards), and its version
 * goes up; the update is guarded by version and status, so a match that changed meanwhile is skipped
 * with its partner. One audit entry `queue.swap_blocked_head` per moved match, with the match id.
 * Unless `announce` is false, one `queue` event goes to every table whose queue changed (both tables
 * of a swap, one event each).
 */
export async function swapBlockedQueueHeads(
  tx: DbTransaction,
  options: { tournamentId?: string; actorWho?: string; announce?: boolean; keepMatchIds?: readonly string[] } = {},
): Promise<{ swapped: SwappedHead[]; blocked: BlockedHead[]; affectedTableIds: string[] }> {
  const tournamentId = options.tournamentId ?? (await currentTournamentId(tx));
  await lockTableQueues(tx, tournamentId);
  const none = { swapped: [], blocked: [], affectedTableIds: [] };

  const tableRows = (await tx.select().from(tables).where(eq(tables.tournamentId, tournamentId))).sort((a, b) => a.id.localeCompare(b.id));
  if (tableRows.length < 2) return none;
  const active = await tx
    .select()
    .from(matches)
    .where(and(inArray(matches.tableId, tableRows.map((t) => t.id)), inArray(matches.status, ['scheduled', 'called', 'in_play'])));
  // A match with an unknown player (a playoff match waiting for its opponent) stays in its queue, so it still
  // holds its place as the head; its keys are placeholders (`toQueuedMatch`), so it never clashes. It is kept:
  // never taken as the ready match of a swap, and never swapped away.
  const unknownPlayer = active.filter((m) => m.status !== 'in_play' && (m.playerAId === null || m.playerBId === null)).map((m) => m.id);
  const byId = new Map(active.map((m) => [m.id, m]));

  const originalPositions = new Map<string, Array<number | null>>();
  const queues: QueueTable[] = tableRows.map((t) => {
    const here = active.filter((m) => m.tableId === t.id);
    const inPlay = here.find((m) => m.status === 'in_play');
    const waiting = here
      .filter((m) => m.status !== 'in_play')
      .sort((a, b) => (a.queuePosition ?? Number.MAX_SAFE_INTEGER) - (b.queuePosition ?? Number.MAX_SAFE_INTEGER) || a.id.localeCompare(b.id));
    originalPositions.set(t.id, waiting.map((m) => m.queuePosition));
    return {
      tableId: t.id,
      outOfService: t.status === 'out_of_service',
      ...(inPlay ? { inPlay: toQueuedMatch(inPlay, false) } : {}),
      queue: waiting.map((m) => toQueuedMatch(m, m.status === 'called')),
    };
  });

  // RUL-013 item 4: a group match crosses only to a table that plays its group, i.e. its recorded table or a
  // table that holds one of its matches (shared, RUL-012 item 6, or placed there by the admin, TAB-007 item 6).
  const groupRows = await tx
    .select({ id: groups.id, tableId: groups.tableId })
    .from(groups)
    .innerJoin(divisions, eq(divisions.id, groups.divisionId))
    .where(eq(divisions.tournamentId, tournamentId));
  const groupTables = new Map<string, string[]>();
  const addTable = (groupId: string, tableId: string | null) => {
    if (!tableId) return;
    const list = groupTables.get(groupId) ?? [];
    if (!list.includes(tableId)) list.push(tableId);
    groupTables.set(groupId, list);
  };
  for (const g of groupRows) addTable(g.id, g.tableId);
  for (const m of active) if (m.groupId) addTable(m.groupId, m.tableId);
  const result = swapBlockedHeads(queues, undefined, new Set([...(options.keepMatchIds ?? []), ...unknownPlayer]), { groupTables });
  const swapped: SwappedHead[] = [];
  const blocked: BlockedHead[] = [];
  for (const o of result.tables) {
    if (o.status === 'swapped') swapped.push({ blockedMatchId: o.blockedMatchId, readyMatchId: o.readyMatchId, tableId: o.tableId, fromTableId: o.fromTableId });
    if (o.status === 'blocked') blocked.push({ tableId: o.tableId, matchId: o.matchId, playerId: o.playerKey, busyMatchId: o.busyMatchId, cause: o.cause });
  }
  if (swapped.length === 0) return { swapped, blocked, affectedTableIds: [] };

  // The matches whose table or place changed, each taking the queue position of the slot it now holds.
  const moves: Array<{ match: Match; tableId: string; queuePosition: number | null }> = [];
  for (const q of result.queues) {
    const slots = originalPositions.get(q.tableId) ?? [];
    q.queue.forEach((qm, i) => {
      const m = byId.get(qm.matchId) as Match;
      if (m.tableId !== q.tableId || m.queuePosition !== slots[i]) moves.push({ match: m, tableId: q.tableId, queuePosition: slots[i] ?? null });
    });
  }

  const actorWho = options.actorWho ?? 'system';
  const affected = new Set<string>();
  // Row-lock every moved match and check it is as read (the queue lock is already held, so this is the
  // order lock, then row locks). If any of them changed meanwhile, nothing is swapped: a half swap would
  // put two matches in one place.
  const fresh = await tx.select().from(matches).where(inArray(matches.id, moves.map((x) => x.match.id))).for('update');
  const unchanged = fresh.length === moves.length && fresh.every((f) => {
    const m = byId.get(f.id) as Match;
    return f.version === m.version && (f.status === 'scheduled' || f.status === 'called');
  });
  if (!unchanged) return { swapped: [], blocked, affectedTableIds: [] };

  const done = new Set<string>();
  // Each moved match is written once, whatever number of swaps it took part in.
  for (const x of moves) {
    const [row] = await tx
      .update(matches)
      .set({ tableId: x.tableId, queuePosition: x.queuePosition, status: 'scheduled', version: sql`${matches.version} + 1`, updatedAt: new Date() })
      .where(and(eq(matches.id, x.match.id), eq(matches.version, x.match.version), inArray(matches.status, ['scheduled', 'called'])))
      .returning({ id: matches.id });
    if (!row) continue; // changed meanwhile: left where it is
    done.add(x.match.id);
    affected.add(x.tableId);
    affected.add(x.match.tableId as string);
    await auditService.record(tx as unknown as Db, {
      who: actorWho,
      what: 'queue.swap_blocked_head',
      matchId: x.match.id,
      before: { tableId: x.match.tableId, queuePosition: x.match.queuePosition, status: x.match.status },
      after: { tableId: x.tableId, queuePosition: x.queuePosition, status: 'scheduled' },
    });
  }
  const affectedTableIds = [...affected].sort();
  if (affectedTableIds.length > 0 && options.announce !== false) await emitQueueChanged(tx, affectedTableIds);
  return { swapped: swapped.filter((x) => done.has(x.blockedMatchId) && done.has(x.readyMatchId)), blocked, affectedTableIds };
}

/**
 * Calls the match that is a table's current match (TAB-005 AC1): the first queued match (lowest
 * `queuePosition`) of an in-service table with nothing in play gets status `called`; its `updated_at`
 * is the call time and starts the no-show timer (SCO-011 AC1). Every path that can make a match the
 * current one calls this inside its transaction: a deal after a group lock, a refill, a queue change
 * (#302), the end of a match (#324), a swapped head (`swapBlockedQueueHeads`). It takes the queue lock first.
 *
 * - A head that is already called is left alone, so its timer is not restarted; a table with a match in
 *   play is not called again; out-of-service tables call nobody.
 * - A head whose player is in play at another table, or in any match that is already called, is not
 *   called: it is blocked, and swapping it for a ready match is done by `swapBlockedQueueHeads` (RUL-013,
 *   TAB-003 AC3). Two new heads that share
 *   a player: the one at the table with the lower table id is called, the same order as
 *   `swapBlockedHeads` (RUL-013 item 3), so a swap and a call never disagree. A head whose rival was not
 *   called is not blocked by it: only called matches claim a player.
 * - A call that changes nothing writes nothing. Each call is audited with the match id.
 * - `tableIds` limits the call to those tables. Unless `announce` is false, one `match` refresh event
 *   goes to each table where a call was made.
 */
export async function callCurrentMatches(
  tx: DbTransaction,
  options: { tournamentId?: string; tableIds?: readonly string[]; actorWho?: string; announce?: boolean } = {},
): Promise<{ called: CalledMatch[] }> {
  const tournamentId = options.tournamentId ?? (await currentTournamentId(tx));
  await lockTableQueues(tx, tournamentId);

  const tableRows = (await tx.select().from(tables).where(eq(tables.tournamentId, tournamentId))).sort((a, b) =>
    a.id.localeCompare(b.id),
  );
  if (tableRows.length === 0) return { called: [] };
  const active = await tx
    .select()
    .from(matches)
    .where(and(inArray(matches.tableId, tableRows.map((t) => t.id)), inArray(matches.status, ['scheduled', 'called', 'in_play'])));

  // Busy: the players of every match in play and of every match already called, anywhere.
  const busy = new Set<string>();
  const playing = new Set<string>();
  for (const m of active) {
    if (m.status === 'in_play') playing.add(m.tableId as string);
    if (m.status === 'in_play' || m.status === 'called') for (const p of [m.playerAId, m.playerBId]) if (p) busy.add(p);
  }
  const headOf = (tableId: string) =>
    active
      .filter((m) => m.tableId === tableId && m.status !== 'in_play')
      .sort((a, b) => (a.queuePosition ?? Number.MAX_SAFE_INTEGER) - (b.queuePosition ?? Number.MAX_SAFE_INTEGER) || a.id.localeCompare(b.id))[0];

  // New heads to call: scheduled, both players known, none busy, at an in-service table with nothing in play.
  const scope = options.tableIds ? new Set(options.tableIds) : null;
  const candidates = tableRows
    .filter((t) => t.status !== 'out_of_service' && !playing.has(t.id) && (!scope || scope.has(t.id)))
    .map((t) => ({ table: t, head: headOf(t.id) }))
    .filter((c): c is { table: (typeof tableRows)[number]; head: Match } => !!c.head && c.head.status === 'scheduled' && !!c.head.playerAId && !!c.head.playerBId)
    .filter((c) => !busy.has(c.head.playerAId as string) && !busy.has(c.head.playerBId as string))
    .sort((a, b) => (a.table.id < b.table.id ? -1 : a.table.id > b.table.id ? 1 : 0)); // by table id, as `swapBlockedHeads` does (RUL-013)

  const called: CalledMatch[] = [];
  const claimed = new Set<string>();
  for (let i = 0; i < candidates.length; i++) {
    const { table: t, head } = candidates[i];
    const players = [head.playerAId as string, head.playerBId as string];
    if (players.some((p) => claimed.has(p))) continue; // a table with a lower id has this player
    // Guarded by version and status: a match that changed under us (started, scored) is skipped.
    const [row] = await tx
      .update(matches)
      .set({ status: 'called', version: sql`${matches.version} + 1`, updatedAt: new Date() })
      .where(and(eq(matches.id, head.id), eq(matches.version, head.version), eq(matches.status, 'scheduled')))
      .returning({ id: matches.id });
    if (!row) continue;
    for (const p of players) claimed.add(p);
    called.push({ matchId: head.id, tableId: t.id });
    await auditService.record(tx as unknown as Db, {
      who: options.actorWho ?? 'system',
      what: 'match.call',
      matchId: head.id,
      before: { status: 'scheduled', tableId: t.id },
      after: { status: 'called', tableId: t.id },
    });
  }

  if (called.length > 0 && options.announce !== false) {
    await emitRefresh(tx, [...new Set(called.map((c) => c.tableId))].sort(), 'match');
  }
  return { called };
}

const FINISHED_STATUSES = ['completed', 'walkover', 'retired', 'cancelled'] as const;

export interface EndOfMatchResult {
  /** The table the match was played at; null when it had none (nothing else happens then). */
  tableId: string | null;
  /** True when the table went from `in_play` to `free`. An out-of-service table stays out of service. */
  freed: boolean;
  called: CalledMatch[];
  affectedTableIds: string[];
}

/**
 * The end of a match at a table (TAB-003 AC2): frees the table, calls the next match and refills the
 * queues. Finish, walkover and retirement call this in their own transaction AFTER they have set the
 * match's final status (`completed`, `walkover`, `retired` or `cancelled`); a match that is not
 * finished is refused with 409 INVALID_STATE.
 *
 * Lock order: this takes the queue lock first (`lockTableQueues`), then reads the match and the table.
 * The caller (finish, walkover, retirement) must take the same lock BEFORE it locks the live match
 * (`loadLiveMatch` in scoring/live-guard.ts) or updates the match row, or it can deadlock with a refill
 * in another transaction. A caller that has already updated the match row must not call this without
 * that lock taken first.
 *
 * - The table becomes `free` only from `in_play`, and only when no other match is in play there. A table
 *   that is `out_of_service` stays out of service (TAB-001 item 2), so it calls nobody and gets nothing.
 * - Events, in this transaction: one `table` event if the status changed, then what the refill sends
 *   (a `queue` event per table that received matches or a swap, a `match` event per table that called
 *   one). The caller sends its own `match` event for the finished match; this function does not send it.
 * - Safe to repeat: a second call finds the table free and changes nothing. One audit entry
 *   `table.free_after_match` with the match id when the table was freed.
 */
export async function endMatchAtTable(
  tx: DbTransaction,
  matchId: string,
  options: { actorWho?: string } = {},
): Promise<EndOfMatchResult> {
  const result = await endMatchesAtTables(tx, [matchId], options);
  const tableId = result.tableIdByMatch.get(matchId) ?? null;
  return {
    tableId,
    freed: tableId !== null && result.freedTableIds.includes(tableId),
    called: result.called,
    affectedTableIds: result.affectedTableIds,
  };
}

/** The result of ending several matches at once (#292: a withdrawn player's matches, one refill). */
export interface EndOfMatchesResult {
  /** The table of each match (null when it had none), in the order the ids were given. */
  tableIdByMatch: Map<string, string | null>;
  /** Tables that went from `in_play` to `free` in this call. */
  freedTableIds: string[];
  called: CalledMatch[];
  affectedTableIds: string[];
}

/**
 * The end of several matches at their tables (TAB-003 AC2): frees each table that has no match left in play, then
 * refills the queues ONCE. `endMatchAtTable` is this with one id. Every match must already have its final status
 * (`completed`, `walkover`, `retired` or `cancelled`); one that is not is refused with 409 INVALID_STATE and
 * nothing is changed. Matches with no table free nothing; when none of them has a table, no refill runs.
 *
 * Lock order: the queue lock first (`lockTableQueues`), then the match rows and the tables. The caller takes the
 * same lock before it locks the match rows or updates them (see `endMatchAtTable`).
 *
 * - A table is freed only from `in_play`, and only when no other match is in play there. A table that is
 *   `out_of_service` stays out of service (TAB-001 item 2), so it calls nobody and gets nothing.
 * - Events, in this transaction: one `table` event per freed table, then what the refill sends (a `queue` event
 *   per table that received matches or a swap, a `match` event per table that called one). The callers send their
 *   own `match` event for the finished matches; this function does not.
 * - One audit entry `table.free_after_match` per freed table, naming the first match of that table in `matchIds`.
 */
export async function endMatchesAtTables(
  tx: DbTransaction,
  matchIds: readonly string[],
  options: { actorWho?: string } = {},
): Promise<EndOfMatchesResult> {
  if (matchIds.length === 0) return { tableIdByMatch: new Map(), freedTableIds: [], called: [], affectedTableIds: [] };
  // Unlocked read, only to find the tournament whose queue lock to take (match -> division -> tournament).
  const [scope] = await tx
    .select({ tournamentId: divisions.tournamentId })
    .from(matches)
    .innerJoin(divisions, eq(divisions.id, matches.divisionId))
    .where(eq(matches.id, matchIds[0]))
    .limit(1);
  if (!scope) throw new AppError(404, ERROR_CODES.NOT_FOUND);
  await lockTableQueues(tx, scope.tournamentId);

  const rows = await tx.select().from(matches).where(inArray(matches.id, [...matchIds]));
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const id of matchIds) {
    const match = byId.get(id);
    if (!match) throw new AppError(404, ERROR_CODES.NOT_FOUND);
    if (!(FINISHED_STATUSES as readonly string[]).includes(match.status)) {
      throw new AppError(409, ERROR_CODES.INVALID_STATE, 'status');
    }
  }
  const actorWho = options.actorWho ?? 'system';
  const tableIdByMatch = new Map<string, string | null>(matchIds.map((id) => [id, byId.get(id)?.tableId ?? null]));
  const tableIds = [...new Set([...tableIdByMatch.values()].filter((t): t is string => t !== null))].sort();
  if (tableIds.length === 0) return { tableIdByMatch, freedTableIds: [], called: [], affectedTableIds: [] };

  const freedTableIds = await freeTablesWithNothingInPlay(tx, tableIds, (tableId) => matchIds.find((id) => tableIdByMatch.get(id) === tableId) ?? matchIds[0]!, actorWho);

  const refill = await refillTableQueues(tx, { tournamentId: scope.tournamentId, actorWho });
  return { tableIdByMatch, freedTableIds, called: refill.called ?? [], affectedTableIds: refill.affectedTableIds };
}

/**
 * Frees each of the tables that is `in_play` with no match in play there any more (TAB-003 AC2), with one audit entry
 * `table.free_after_match` (naming `matchOf(table)`) and one `table` event per freed table. A table that is `free` or
 * `out_of_service` is left as it is. The caller holds the queue lock. Returns the freed tables.
 */
async function freeTablesWithNothingInPlay(
  tx: DbTransaction,
  tableIds: readonly string[],
  matchOf: (tableId: string) => string,
  actorWho: string,
): Promise<string[]> {
  const freedTableIds: string[] = [];
  for (const tableId of tableIds) {
    const [table] = await tx.select().from(tables).where(eq(tables.id, tableId)).limit(1);
    if (!table || table.status !== 'in_play') continue;
    const stillPlaying = await tx
      .select({ id: matches.id })
      .from(matches)
      .where(and(eq(matches.tableId, table.id), eq(matches.status, 'in_play')))
      .limit(1);
    if (stillPlaying.length > 0) continue;
    const [updated] = await tx
      .update(tables)
      .set({ status: 'free' })
      .where(and(eq(tables.id, table.id), eq(tables.status, 'in_play')))
      .returning({ id: tables.id });
    if (!updated) continue;
    freedTableIds.push(table.id);
    const firstMatchId = matchOf(table.id);
    await auditService.record(tx as unknown as Db, {
      who: actorWho,
      what: 'table.free_after_match',
      matchId: firstMatchId,
      before: { status: 'in_play', tableId: table.id },
      after: { status: 'free', tableId: table.id },
    });
    await emitTableStatusChanged(tx, table.id);
  }
  return freedTableIds;
}

/**
 * BRK-005 item 3 (#429): takes matches that a changed bracket winner resets (their players changed, a result or a live
 * score removed) out of their table queues. The caller holds the queue lock (`lockTableQueues`, taken before it locked
 * or updated any match row) and has already set each match back to `scheduled`. Each match loses its table and queue
 * place; a table left `in_play` with nothing in play is freed (`freeTablesWithNothingInPlay`); every table that lost a
 * match gets a `queue` event; then the queues are refilled once (`refillTableQueues`), which deals a reset match again
 * when its two players are known. No match had a table: nothing is written and no refill runs.
 */
export async function releaseResetMatches(
  tx: DbTransaction,
  matchIds: readonly string[],
  options: { tournamentId: string; actorWho?: string },
): Promise<{ freedTableIds: string[]; affectedTableIds: string[] }> {
  if (matchIds.length === 0) return { freedTableIds: [], affectedTableIds: [] };
  await lockTableQueues(tx, options.tournamentId);
  const actorWho = options.actorWho ?? 'system';
  const rows = await tx.select({ id: matches.id, tableId: matches.tableId }).from(matches).where(inArray(matches.id, [...matchIds]));
  const tableIds = [...new Set(rows.map((r) => r.tableId).filter((t): t is string => t !== null))].sort();
  if (tableIds.length === 0) return { freedTableIds: [], affectedTableIds: [] };
  await tx.update(matches).set({ tableId: null, queuePosition: null, updatedAt: new Date() }).where(inArray(matches.id, [...matchIds]));
  const firstOf = (tableId: string) => rows.find((r) => r.tableId === tableId)?.id ?? matchIds[0]!;
  const freedTableIds = await freeTablesWithNothingInPlay(tx, tableIds, firstOf, actorWho);
  await emitQueueChanged(tx, tableIds);
  const refill = await refillTableQueues(tx, { tournamentId: options.tournamentId, actorWho });
  return { freedTableIds, affectedTableIds: [...new Set([...tableIds, ...refill.affectedTableIds])].sort() };
}

/** The tournament's decider matches not started yet, in any of its divisions (or only in `divisionId`). */
async function waitingDeciders(tx: DbTransaction, tournamentId: string, divisionId?: string): Promise<Match[]> {
  const rows = await tx
    .select({ match: matches })
    .from(matches)
    .innerJoin(divisions, eq(divisions.id, matches.divisionId))
    .where(and(
      eq(divisions.tournamentId, tournamentId),
      eq(matches.stage, 'decider'),
      inArray(matches.status, ['scheduled', 'called']),
      divisionId === undefined ? undefined : eq(matches.divisionId, divisionId),
    ));
  return rows.map((r) => r.match);
}

/**
 * BRK-003 (#1557): a decider whose tie is no longer open (`openDeciderMatchIds`) decides nothing. Its waiting matches
 * leave their queues, back to the pool; one in play stays until it ends. Returns the tables they left and the ids the
 * deal must skip. Runs under the queue lock and reads the divisions only while such matches exist.
 */
async function releaseClosedDeciders(tx: DbTransaction, tournamentId: string, actorWho: string): Promise<{ tableIds: string[]; closedIds: Set<string> }> {
  const waiting = await waitingDeciders(tx, tournamentId);
  if (waiting.length === 0) return { tableIds: [], closedIds: new Set() };
  // Imported when needed: the playoffs service imports this one.
  const { openDeciderMatchIds } = await import('../playoffs/service.js');
  const open = new Set<string>();
  for (const id of new Set(waiting.map((m) => m.divisionId))) for (const matchId of await openDeciderMatchIds(tx as unknown as Db, id)) open.add(matchId);
  const closed = waiting.filter((m) => !open.has(m.id));
  const released = new Set(await releaseMatches(tx, closed.filter((m) => m.tableId !== null), actorWho));
  return {
    tableIds: [...new Set(closed.filter((m) => released.has(m.id)).map((m) => m.tableId as string))].sort(),
    closedIds: new Set(closed.map((m) => m.id)),
  };
}

/**
 * For a change that can open or close a tie of a division (a corrected result, a club player, a withdrawal), or of any
 * division of the tournament (the standings settings, no `divisionId`): takes the queue lock when there are deciders not
 * started yet, and says so. Call it where the queue lock belongs in the lock order (after the division lock, before
 * match rows), then `refillTableQueues` after the change (BRK-003, #1557).
 */
export async function lockQueuesForDeciders(tx: DbTransaction, tournamentId: string, divisionId?: string): Promise<boolean> {
  if ((await waitingDeciders(tx, tournamentId, divisionId)).length === 0) return false;
  await lockTableQueues(tx, tournamentId);
  return true;
}

async function dealIntoQueues(
  tx: DbTransaction,
  options: DealTableQueuesOptions & { assignOnly?: boolean } = {},
): Promise<DealTableQueuesResult> {
  const tournamentId = options.tournamentId ?? (await currentTournamentId(tx));
  const actorWho = options.actorWho ?? 'system';

  await lockTableQueues(tx, tournamentId);

  // Deciders whose tie is no longer open leave their queues and are not dealt (BRK-003, #1557).
  const deciders = await releaseClosedDeciders(tx, tournamentId, actorWho);
  const nothingDealt = async (): Promise<DealTableQueuesResult> => {
    if (options.announce !== false && deciders.tableIds.length > 0) await emitQueueChanged(tx, deciders.tableIds);
    return { assigned: [], affectedTableIds: deciders.tableIds };
  };

  const [tournament] = await tx.select({ settings: tournaments.settings }).from(tournaments).where(eq(tournaments.id, tournamentId)).limit(1);
  const depth = options.queueDepth ?? resolveQueueDepth(tournament?.settings);

  const tableRows = await tx.select().from(tables).where(eq(tables.tournamentId, tournamentId));
  if (tableRows.length === 0) return nothingDealt();
  const tableIds = tableRows.map((t) => t.id);

  // Everything already on a table, whatever its stage, occupies it and its players.
  const onTables = await tx
    .select()
    .from(matches)
    .where(and(inArray(matches.tableId, tableIds), inArray(matches.status, ['scheduled', 'called', 'in_play'])));

  const divisionRows = await tx
    .select({ id: divisions.id, stage: divisions.stage })
    .from(divisions)
    .where(and(eq(divisions.tournamentId, tournamentId), inArray(divisions.stage, ['group_stage', 'playoffs'])));
  if (divisionRows.length === 0) return nothingDealt();
  const divisionIds = divisionRows.filter((d) => d.stage === 'group_stage').map((d) => d.id).sort();
  const playoffDivisionIds = divisionRows.filter((d) => d.stage === 'playoffs').map((d) => d.id).sort();

  // Group matches of the divisions in their group stage: the pool (no table yet) and the finished ones (a
  // group has started once one is in play or finished, RUL-012 item 6 Default).
  const groupStageMatches = divisionIds.length === 0 ? [] : await tx
    .select()
    .from(matches)
    .where(and(inArray(matches.divisionId, divisionIds), eq(matches.stage, 'group')));
  const dealable = groupStageMatches.filter((m) => m.status === 'scheduled' && m.tableId === null && m.groupId && m.playerAId && m.playerBId);
  // RUL-012 item 7: matches of no group. A division in its group stage deals its tie deciders (BRK-003 item 2, #1557);
  // one in its playoffs its bracket matches whose two players are known (BRK-004 item 3, #412), while a match still
  // waiting for a winner has an empty slot and waits in the pool. Deciders first, because their division's bracket waits
  // for them; then lower rounds, then division, then id.
  const noGroupUnqueued = await tx
    .select()
    .from(matches)
    .where(
      and(
        or(
          and(inArray(matches.divisionId, divisionIds), eq(matches.stage, 'decider')),
          and(inArray(matches.divisionId, playoffDivisionIds), eq(matches.stage, 'playoff')),
        ),
        eq(matches.status, 'scheduled'),
        isNull(matches.tableId),
      ),
    );
  const playoffDealable = noGroupUnqueued
    .filter((m) => m.playerAId && m.playerBId && !deciders.closedIds.has(m.id))
    .sort((x, y) =>
      Number(y.stage === 'decider') - Number(x.stage === 'decider') || x.round - y.round ||
      x.divisionId.localeCompare(y.divisionId) || x.id.localeCompare(y.id));

  // The groups of the divisions in their group stage, each with its matches not finished in Berger order (RUL-004):
  // the stored round first (so later membership changes never reorder matches), inside a round the Berger order
  // of the current memberships, then id, so it is deterministic.
  const groupRows = divisionIds.length === 0 ? [] : await tx.select().from(groups).where(inArray(groups.divisionId, divisionIds));
  const collator = new Intl.Collator('sk');
  groupRows.sort((a, b) => a.divisionId.localeCompare(b.divisionId) || collator.compare(a.name, b.name) || a.id.localeCompare(b.id));
  const groupIds = groupRows.map((g) => g.id);
  const membershipRows = groupIds.length === 0 ? [] : await tx
    .select({ groupId: groupMemberships.groupId, playerId: groupMemberships.playerId })
    .from(groupMemberships)
    .where(inArray(groupMemberships.groupId, groupIds))
    .orderBy(groupMemberships.position);
  const unfinished = new Set(['scheduled', 'called', 'in_play']);
  const startedStatuses = new Set(['in_play', 'completed', 'walkover', 'retired']);
  const planGroups: PlanGroup[] = [];
  const numberInDivision = new Map<string, number>();
  for (const grp of groupRows) {
    const playerIds = membershipRows.filter((r) => r.groupId === grp.id).map((r) => r.playerId);
    const bergerIndex = new Map<string, number>();
    // A group with fewer than two current members has no Berger order; its rows fall back to id order.
    (playerIds.length >= 2 ? bergerRounds(playerIds.length) : []).forEach((round, r) =>
      round.forEach((pair, i) => {
        bergerIndex.set(`${r + 1}|${playerIds[pair[0] - 1]}|${playerIds[pair[1] - 1]}`, i);
        bergerIndex.set(`${r + 1}|${playerIds[pair[1] - 1]}|${playerIds[pair[0] - 1]}`, i);
      }),
    );
    const mine = groupStageMatches.filter((m) => m.groupId === grp.id);
    const berger = (m: Match) => bergerIndex.get(`${m.round}|${m.playerAId}|${m.playerBId}`) ?? Number.MAX_SAFE_INTEGER;
    const order = mine
      .filter((m) => unfinished.has(m.status))
      .sort((x, y) => x.round - y.round || berger(x) - berger(y) || x.id.localeCompare(y.id))
      .map((m) => m.id);
    const n = (numberInDivision.get(grp.divisionId) ?? 0) + 1;
    numberInDivision.set(grp.divisionId, n);
    planGroups.push({
      id: grp.id,
      divisionId: grp.divisionId,
      divisionOrder: divisionIds.indexOf(grp.divisionId),
      groupNumber: n,
      tableId: grp.tableId,
      assignedAt: grp.updatedAt.getTime(),
      started: mine.some((m) => startedStatuses.has(m.status)),
      bergerOrder: order,
    });
  }
  if (dealable.length === 0 && playoffDealable.length === 0 && !planGroups.some((g) => g.bergerOrder.length > 0 && !g.tableId)) {
    return nothingDealt();
  }

  const toPlan = (m: Match): PlanMatch => ({
    id: m.id, divisionId: m.divisionId, groupId: m.groupId, round: m.round, playerAId: m.playerAId, playerBId: m.playerBId,
    status: m.status as PlanMatch['status'], tableId: m.tableId, queuePosition: m.queuePosition,
  });
  const now = new Date();
  const plan = planDeal({
    tables: tableRows.map((t) => ({ id: t.id, outOfService: t.status === 'out_of_service' })),
    matches: [...onTables, ...dealable, ...playoffDealable].map(toPlan),
    playoffOrder: playoffDealable.map((m) => m.id),
    groups: planGroups,
    depth,
    minutes: ASSUMED_MATCH_MINUTES,
    now: now.getTime(),
    assignOnly: options.assignOnly,
    keepMatchIds: options.keepMatchIds,
    keepGroupIds: options.keepGroupIds,
  });

  const affected = new Set<string>(deciders.tableIds);
  // The group's table (TAB-007 items 1, 5 and 7): written first, each change audited with the group id.
  for (const c of plan.groupChanges) {
    await tx.update(groups).set({ tableId: c.toTableId, updatedAt: new Date(c.assignedAt) }).where(eq(groups.id, c.groupId));
    if (c.fromTableId && tableIds.includes(c.fromTableId)) affected.add(c.fromTableId);
    affected.add(c.toTableId);
    await auditService.record(tx as unknown as Db, {
      who: actorWho,
      tournamentId,
      what: c.reason === 'take' ? 'group.take_table' : 'group.assign_table',
      before: { groupId: c.groupId, tableId: c.fromTableId },
      after: { groupId: c.groupId, tableId: c.toTableId },
    });
  }

  const rowById = new Map([...onTables, ...dealable, ...playoffDealable].map((m) => [m.id, m]));
  const assigned: DealTableQueuesResult['assigned'] = [];
  for (const mv of plan.moves) {
    const row = rowById.get(mv.matchId) as Match;
    // Guarded by version, status and place: a match that changed under us is left where it is.
    const updated = await tx
      .update(matches)
      .set({ tableId: mv.toTableId, queuePosition: mv.toQueuePosition, status: 'scheduled', version: sql`${matches.version} + 1`, updatedAt: new Date() })
      .where(and(
        eq(matches.id, row.id),
        eq(matches.version, row.version),
        eq(matches.status, 'scheduled'),
        row.tableId === null ? isNull(matches.tableId) : eq(matches.tableId, row.tableId),
      ))
      .returning({ id: matches.id });
    if (updated.length === 0) continue;
    if (mv.fromTableId) affected.add(mv.fromTableId);
    if (mv.toTableId) affected.add(mv.toTableId);
    if (mv.toTableId !== null) assigned.push({ matchId: row.id, tableId: mv.toTableId, queuePosition: mv.toQueuePosition as number });
    await auditService.record(tx as unknown as Db, {
      who: actorWho,
      what: mv.reason === 'deal' ? 'table.deal_queues' : mv.reason === 'take' ? 'table.take_group' : 'table.share_group',
      matchId: row.id,
      before: { tableId: mv.fromTableId, queuePosition: mv.fromQueuePosition },
      after: { tableId: mv.toTableId, queuePosition: mv.toQueuePosition },
    });
  }

  const affectedTableIds = [...affected].sort();
  if (affectedTableIds.length === 0) return nothingDealt();
  if (options.announce !== false) await emitQueueChanged(tx, affectedTableIds);
  return { assigned, affectedTableIds };
}

/** A refill waiting for the admin: the match the deal would put at the end of `tableId`'s queue. */
export interface PendingRefill {
  matchId: string;
  tableId: string;
  queuePosition: number;
}

/** What tap-to-confirm holds for the admin (TAB-003 item 4). */
export interface PendingMoves {
  /** The mode as stored; with it off the list is normally empty, because every refill and swap is applied at once. */
  tapToConfirm: boolean;
  /** The version of this list: the admin sends it back to confirm, and a list that changed since is refused. */
  version: string;
  refills: PendingRefill[];
  swaps: SwappedHead[];
}

/** The version of a pending list: a hash of exactly what it would do, so the same moves give the same version. */
function pendingVersion(refills: readonly PendingRefill[], swaps: readonly SwappedHead[]): string {
  const canonical = JSON.stringify({
    refills: refills.map((r) => [r.matchId, r.tableId, r.queuePosition]),
    swaps: swaps.map((x) => [x.blockedMatchId, x.readyMatchId, x.tableId, x.fromTableId]),
  });
  return createHash('sha256').update(canonical).digest('hex');
}

/** Thrown inside the savepoint of a dry run to roll it back and carry its result out. */
class DryRun extends Error {
  constructor(readonly refills: PendingRefill[], readonly swaps: SwappedHead[]) {
    super('dry run');
  }
}

/**
 * Lists the refills and swaps that tap-to-confirm holds for the admin (TAB-003 item 4): what the deal and the
 * blocked-head swap would do now. It runs them in a savepoint that is always rolled back, so the list is
 * computed by the same code that applies it, and nothing is written, audited or announced (no event sequence
 * moves). Takes the queue lock, so the list is consistent with the queues at one moment.
 */
export async function listPendingMoves(tx: DbTransaction, options: { tournamentId?: string } = {}): Promise<PendingMoves> {
  const tournamentId = options.tournamentId ?? (await currentTournamentId(tx));
  await lockTableQueues(tx, tournamentId);
  const [tournament] = await tx.select({ settings: tournaments.settings }).from(tournaments).where(eq(tournaments.id, tournamentId)).limit(1);
  if (!tournament) throw new AppError(404, ERROR_CODES.NOT_FOUND);
  let refills: PendingRefill[] = [];
  let swaps: SwappedHead[] = [];
  try {
    await tx.transaction(async (sp) => {
      const dealt = await dealIntoQueues(sp, { tournamentId, announce: false });
      const swap = await swapBlockedQueueHeads(sp, { tournamentId, announce: false });
      throw new DryRun(dealt.assigned, swap.swapped);
    });
  } catch (err) {
    if (!(err instanceof DryRun)) throw err;
    refills = err.refills;
    swaps = err.swaps;
  }
  return { tapToConfirm: resolveTapToConfirm(tournament.settings), version: pendingVersion(refills, swaps), refills, swaps };
}

export interface ConfirmPendingResult {
  refills: PendingRefill[];
  swaps: SwappedHead[];
  called: CalledMatch[];
  affectedTableIds: string[];
}

/**
 * The admin confirms the pending refills and swaps (TAB-003 item 4): applies them all, as the automatic refill
 * would, with the admin as the actor of each per-match audit entry, plus one `queue.confirm_pending` entry.
 * `version` is the one `listPendingMoves` gave; if the moves differ now (a match ended, a queue was changed),
 * nothing is applied and 409 STALE_VERSION is returned, so the admin never confirms moves they did not see.
 * Events in this transaction: one `queue` event per table whose queue changed, one `match` event per call.
 */
export async function confirmPendingMoves(
  tx: DbTransaction,
  version: string,
  options: { tournamentId?: string; actorWho?: string } = {},
): Promise<ConfirmPendingResult> {
  const tournamentId = options.tournamentId ?? (await currentTournamentId(tx));
  const actorWho = options.actorWho ?? 'system';
  await lockTableQueues(tx, tournamentId);
  const [tournament] = await tx.select({ id: tournaments.id }).from(tournaments).where(eq(tournaments.id, tournamentId)).limit(1);
  if (!tournament) throw new AppError(404, ERROR_CODES.NOT_FOUND);
  const dealt = await dealIntoQueues(tx, { tournamentId, actorWho, announce: false });
  const swap = await swapBlockedQueueHeads(tx, { tournamentId, actorWho, announce: false });
  // A different list than the admin saw: the whole transaction is rolled back by the error.
  if (pendingVersion(dealt.assigned, swap.swapped) !== version) throw new AppError(409, ERROR_CODES.STALE_VERSION, 'version');
  const affectedTableIds = [...new Set([...dealt.affectedTableIds, ...swap.affectedTableIds])].sort();
  if (affectedTableIds.length > 0) await emitQueueChanged(tx, affectedTableIds);
  const { called } = await callCurrentMatches(tx, { tournamentId, actorWho });
  if (dealt.assigned.length > 0 || swap.swapped.length > 0) {
    await auditService.record(tx as unknown as Db, {
      who: actorWho,
      tournamentId,
      what: 'queue.confirm_pending',
      before: { version },
      after: { refills: dealt.assigned.length, swaps: swap.swapped.length, tableIds: affectedTableIds },
    });
  }
  return { refills: dealt.assigned, swaps: swap.swapped, called, affectedTableIds };
}

/**
 * Gives a table's waiting matches (scheduled or called) back to the pool: no table, no position, status
 * `scheduled` (a called match loses its call). A match in play stays. Run under the queue lock; a match
 * that changed under us (started, scored) is skipped. Audited per match, with the match id.
 */
async function releaseTableQueue(tx: DbTransaction, tableId: string, actorWho: string): Promise<string[]> {
  const waiting = await tx
    .select()
    .from(matches)
    .where(and(eq(matches.tableId, tableId), inArray(matches.status, ['scheduled', 'called'])));
  return releaseMatches(tx, waiting, actorWho);
}

/** Takes the given waiting matches off their tables, back to the pool, as `releaseTableQueue` says. Returns their ids. */
async function releaseMatches(tx: DbTransaction, waiting: readonly Match[], actorWho: string): Promise<string[]> {
  const released: string[] = [];
  for (const m of waiting) {
    const [row] = await tx
      .update(matches)
      .set({ tableId: null, queuePosition: null, status: 'scheduled', version: sql`${matches.version} + 1`, updatedAt: new Date() })
      .where(and(eq(matches.id, m.id), eq(matches.version, m.version), eq(matches.status, m.status)))
      .returning({ id: matches.id });
    if (!row) continue;
    released.push(m.id);
    await auditService.record(tx as unknown as Db, {
      who: actorWho,
      what: 'table.release_match',
      matchId: m.id,
      before: { tableId: m.tableId, queuePosition: m.queuePosition, status: m.status },
      after: { tableId: null, queuePosition: null, status: 'scheduled' },
    });
  }
  return released;
}

export const tablesService = {
  refillTableQueues,
  callCurrentMatches,
  lockTableQueues,
  endMatchAtTable,
  swapBlockedQueueHeads,

  async pendingMoves(db: Db, options: { tournamentId?: string } = {}): Promise<PendingMoves> {
    return await db.transaction((tx) => listPendingMoves(tx, options));
  },

  async confirmPending(db: Db, version: string, options: { tournamentId?: string; actorWho?: string } = {}): Promise<ConfirmPendingResult> {
    return await db.transaction((tx) => confirmPendingMoves(tx, version, options));
  },

  async endMatch(db: Db, matchId: string, options: { actorWho?: string } = {}): Promise<EndOfMatchResult> {
    return await db.transaction((tx) => endMatchAtTable(tx, matchId, options));
  },

  async callCurrent(db: Db, options: Parameters<typeof callCurrentMatches>[1] = {}): Promise<{ called: CalledMatch[] }> {
    return await db.transaction((tx) => callCurrentMatches(tx, options));
  },

  async dealQueues(db: Db, options: DealTableQueuesOptions = {}): Promise<DealTableQueuesResult> {
    return await db.transaction((tx) => refillTableQueues(tx, options));
  },

  async listTables(db: Db, tournamentIdInput?: string): Promise<Table[]> {
    const tournamentId = tournamentIdInput ?? (await currentTournamentId(db));
    // Natural order (#1094): "2" before "10".
    return sortTablesByLabel(await db.select().from(tables).where(eq(tables.tournamentId, tournamentId)));
  },

  async createTable(db: Db, input: CreateTableInput, actorWho = 'admin@tournaments.sk'): Promise<Table> {
    return await db.transaction(async (tx) => {
      const tournId = input.tournamentId || (await currentTournamentId(tx));
      await lockTableQueues(tx, tournId);
      const [tournament] = await tx.select({ id: tournaments.id }).from(tournaments).where(eq(tournaments.id, tournId)).limit(1);
      if (!tournament) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'tournamentId');
      const [countRow] = await tx.select({ count: count() }).from(tables).where(eq(tables.tournamentId, tournId));
      const currentCount = countRow?.count ?? 0;

      // TAB-001 item 1: at most MAX_TABLES tables.
      if (currentCount >= MAX_TABLES) {
        throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'tableCount');
      }

      const [created] = await tx.insert(tables).values({
        id: randomUUID(),
        tournamentId: tournId,
        label: input.label,
        status: input.status,
      }).returning();

      await auditService.record(tx as unknown as Db, {
        who: actorWho,
        tournamentId: tournId,
        what: 'table.create',
        before: {},
        after: created as unknown as Record<string, unknown>,
      });

      // A new empty table has room in its queue (TAB-003 AC1).
      await refillTableQueues(tx, { tournamentId: tournId, actorWho });

      // Return the row as it is after the refill (its event sequence may have moved).
      const [current] = await tx.select().from(tables).where(eq(tables.id, created.id)).limit(1);
      return current ?? created;
    });
  },

  async updateTable(db: Db, id: string, input: UpdateTableInput, actorWho = 'admin@tournaments.sk'): Promise<Table> {
    return await db.transaction(async (tx) => {
      // Lock order: the queue lock comes first, then everything is read. The one read before the lock
      // only learns the table's tournament id, which never changes; the table itself is read again below.
      const [found] = await tx.select({ tournamentId: tables.tournamentId }).from(tables).where(eq(tables.id, id)).limit(1);
      if (!found) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND);
      }

      // The table may have changed or been deleted while we waited for the lock.
      await lockTableQueues(tx, found.tournamentId);
      const [before] = await tx.select().from(tables).where(eq(tables.id, id)).limit(1);
      if (!before) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND);
      }

      // `free` cannot be set by hand from in_play. A table out of service with a match in play comes
      // back in service as in_play (TAB-001 item 2: back at any time), because the match is still there.
      let nextStatus: 'free' | 'in_play' | 'out_of_service' | undefined = input.status;
      if (input.status === 'free' && before.status !== 'free') {
        const playing = await tx
          .select({ id: matches.id })
          .from(matches)
          .where(and(eq(matches.tableId, id), eq(matches.status, 'in_play')))
          .limit(1);
        if (playing.length > 0) {
          if (before.status === 'in_play') throw new AppError(409, ERROR_CODES.INVALID_STATE, 'status');
          nextStatus = 'in_play';
        }
      }

      const updateData: Record<string, unknown> = {};
      if (input.label !== undefined) updateData.label = input.label;
      if (nextStatus !== undefined) updateData.status = nextStatus;

      await tx.update(tables).set(updateData).where(eq(tables.id, id));

      const [updated] = await tx.select().from(tables).where(eq(tables.id, id)).limit(1);

      await auditService.record(tx as unknown as Db, {
        who: actorWho,
        tournamentId: found.tournamentId,
        what: 'table.update',
        before: before as unknown as Record<string, unknown>,
        after: updated as unknown as Record<string, unknown>,
      });

      if (updated.label !== before.label || updated.status !== before.status) {
        await emitTableStatusChanged(tx, id);
      }

      // A table back in service has room in its queue (TAB-003 AC1).
      if (before.status === 'out_of_service' && updated.status !== 'out_of_service') {
        await refillTableQueues(tx, { tournamentId: updated.tournamentId, actorWho });
      }

      // A table taken out of service gives its waiting matches back to the pool, which deals them
      // again to the other tables (TAB-001 AC3); a match in play there stays and finishes.
      if (before.status !== 'out_of_service' && updated.status === 'out_of_service') {
        const released = await releaseTableQueue(tx, id, actorWho);
        const refill = await refillTableQueues(tx, { tournamentId: updated.tournamentId, actorWho, announce: false });
        // One `queue` event on every table whose queue changed: this one (if it had waiting matches)
        // and the tables that took the matches.
        const changed = [...new Set([...(released.length > 0 ? [id] : []), ...refill.affectedTableIds])].sort();
        if (changed.length > 0) await emitQueueChanged(tx, changed);
      }

      const [after] = await tx.select().from(tables).where(eq(tables.id, id)).limit(1);
      return after;
    });
  },

  async deleteTable(db: Db, id: string, actorWho = 'admin@tournaments.sk'): Promise<void> {
    return await db.transaction(async (tx) => {
      const [found] = await tx.select().from(tables).where(eq(tables.id, id)).limit(1);
      if (!found) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND);
      }
      await lockTableQueues(tx, found.tournamentId);
      const [table] = await tx.select().from(tables).where(eq(tables.id, id)).limit(1);
      if (!table) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND);
      }

      const [countRow] = await tx.select({ count: count() }).from(tables).where(eq(tables.tournamentId, table.tournamentId));
      const currentCount = countRow?.count ?? 0;

      // TAB-001 item 1: at least MIN_TABLES tables stay (2 since the owner request of 19 Dec 2026).
      if (currentCount <= MIN_TABLES) {
        throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'tableCount');
      }

      // Check if table has queued or live match (status in 'scheduled', 'called', 'in_play')
      const queuedOrLiveMatches = await tx.select().from(matches).where(
        eq(matches.tableId, id)
      );
      const activeMatch = queuedOrLiveMatches.some((m) => ['scheduled', 'called', 'in_play'].includes(m.status));
      if (activeMatch) {
        throw new AppError(409, ERROR_CODES.MATCH_LOCKED, 'tableId');
      }

      await tx.delete(tables).where(eq(tables.id, id));

      await auditService.record(tx as unknown as Db, {
        who: actorWho,
        tournamentId: table.tournamentId,
        what: 'table.delete',
        before: table as unknown as Record<string, unknown>,
        after: {},
      });

      // Its groups lost their table (the column is cleared by the foreign key) and get a new one (TAB-007 item 7).
      await refillTableQueues(tx, { tournamentId: table.tournamentId, actorWho });
    });
  },
};
