import { and, eq, inArray } from 'drizzle-orm';
import { checkQueueChange } from '@tournaments/rules';
import type { QueueChange, QueueChangeRefusal, QueuedMatch, QueueTable } from '@tournaments/rules';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import type { DbTransaction } from '../../lib/events.js';
import { auditService } from '../audit/service.js';
import { emitQueueChanged } from '../live/service.js';
import { divisions } from '../divisions/schema.js';
import { matches, type Match } from '../scoring/schema.js';
import {
  MatchConflictError,
  nextMatchVersion,
  runMatchMutation,
  updateMatchGuarded,
  type MatchMutationResult,
} from '../scoring/service.js';
import { tables } from './schema.js';
import { lockTableQueues, refillTableQueues } from './service.js';
import type { QueueChangeInput } from './validation.js';
import { currentTournamentId } from '../../lib/current-tournament.js';

/** What a refused change tells the admin: codes and opaque ids only, never prose or names (TAB-004 AC2). */
export type QueueChangeReason =
  | { code: 'player_clash'; playerId: string; matchId: string; clashingMatchId: string }
  | { code: 'match_in_play'; matchId: string }
  | { code: 'table_out_of_service'; tableId: string }
  | { code: 'group_started'; groupId: string };

/** A 409 that carries the reason of a refused queue change. */
export class QueueChangeRefusedError extends AppError {
  constructor(readonly reason: QueueChangeReason) {
    super(409, ERROR_CODES.CONFLICT);
    this.name = 'QueueChangeRefusedError';
  }
}

export interface QueueChangeResult {
  /** False when the change left every queue as it was (nothing was written, no event was sent). */
  changed: boolean;
  affectedTableIds: string[];
  /** The matches whose table, position or status changed, as they are now. */
  matches: Array<{ id: string; tableId: string | null; queuePosition: number | null; status: Match['status']; version: number }>;
}

const UNQUEUED_TABLE = '\u0000unqueued';

function toQueued(m: Match): QueuedMatch {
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
  };
}

function refusal(reason: QueueChangeRefusal): AppError {
  switch (reason.code) {
    case 'player_clash':
      return new QueueChangeRefusedError({
        code: 'player_clash',
        playerId: reason.playerKey, // the key is the player id
        matchId: reason.matchId,
        clashingMatchId: reason.clashingMatchId,
      });
    case 'match_in_play':
      return new QueueChangeRefusedError({ code: 'match_in_play', matchId: reason.matchId });
    case 'unknown_match':
    case 'unknown_table':
      return new AppError(404, ERROR_CODES.NOT_FOUND);
    case 'position_out_of_range':
      return new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'toIndex');
    case 'same_match':
      return new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'otherMatchId');
  }
}

/**
 * Moves, reorders or swaps queued matches (TAB-004 AC1 to AC3). The double-booking decision is
 * `checkQueueChange` in packages/rules; this reads the queues, calls it and writes the result.
 *
 * Order of work in one transaction: queue lock first, then reads; every named match's version is
 * checked (`updateMatchGuarded`); the changed queues are renumbered (matches that only shift
 * get their version raised, but keep `updated_at`, which starts a called match's no-show timer);
 * a source queue that fell below its depth is refilled, and every table's new first match is called (a
 * `match` event per call, by the refill); one `queue` event goes to every affected table, including those
 * the refill touched; one audit entry names the match.
 *
 * Defaults (see docs/specs/tables.md TAB-004): a manual move may make a queue longer than its depth
 * (depth limits only automatic dealing); a called match keeps its call only as the first match of its
 * queue (a moved one then restarts its no-show timer, SCO-011 AC1), otherwise it becomes `scheduled`.
 * The refill calls the new first match of any table, moved or not.
 */
export async function changeQueue(
  db: Db,
  input: QueueChangeInput,
  actorWho = 'admin@tournaments.sk',
  tournamentId?: string,
): Promise<MatchMutationResult<QueueChangeResult>> {
  return runMatchMutation(db, async (tx) => applyChange(tx, input, actorWho, tournamentId ?? (await currentTournamentId(tx))));
}

async function applyChange(
  tx: DbTransaction,
  input: QueueChangeInput,
  actorWho: string,
  tournamentId: string,
): Promise<QueueChangeResult> {
  await lockTableQueues(tx, tournamentId);

  const tableRows = (await tx.select().from(tables).where(eq(tables.tournamentId, tournamentId))).sort((a, b) =>
    a.id.localeCompare(b.id),
  );
  const tableIds = tableRows.map((t) => t.id);
  const statusOf = new Map(tableRows.map((t) => [t.id, t.status]));

  const named: Array<{ id: string; version: number }> = [{ id: input.matchId, version: input.version }];
  if (input.kind === 'swap') named.push({ id: input.otherMatchId, version: input.otherVersion });

  const onTables = tableIds.length
    ? await tx
        .select()
        .from(matches)
        .where(and(inArray(matches.tableId, tableIds), inArray(matches.status, ['scheduled', 'called', 'in_play'])))
    : [];
  const byId = new Map(onTables.map((m) => [m.id, m]));
  for (const n of named) {
    if (byId.has(n.id)) continue;
    // ADM-011 item 4: a match of another tournament is unknown here, so its state is never answered.
    const [found] = await tx
      .select({ match: matches })
      .from(matches)
      .innerJoin(divisions, eq(divisions.id, matches.divisionId))
      .where(and(eq(matches.id, n.id), eq(divisions.tournamentId, tournamentId)))
      .limit(1);
    if (!found) throw new AppError(404, ERROR_CODES.NOT_FOUND);
    byId.set(found.match.id, found.match);
  }

  for (const n of named) {
    const m = byId.get(n.id) as Match;
    if (m.version !== n.version) throw new MatchConflictError(m.id, ERROR_CODES.STALE_VERSION);
    if (m.status === 'in_play') throw new QueueChangeRefusedError({ code: 'match_in_play', matchId: m.id });
    if (m.status !== 'scheduled' && m.status !== 'called') throw new AppError(409, ERROR_CODES.INVALID_STATE, 'matchId');
  }
  // Both players must be known: a match still waiting for a player cannot be placed or checked.
  for (const n of named) {
    const m = byId.get(n.id) as Match;
    if (!m.playerAId || !m.playerBId) {
      throw new AppError(409, ERROR_CODES.INVALID_STATE, n.id === input.matchId ? 'matchId' : 'otherMatchId');
    }
  }
  const first = byId.get(input.matchId) as Match;
  const second = input.kind === 'swap' ? (byId.get(input.otherMatchId) as Match) : undefined;
  if (input.kind !== 'move' && first.tableId === null) throw new AppError(409, ERROR_CODES.INVALID_STATE, 'matchId');
  if (second && second.tableId === null) throw new AppError(409, ERROR_CODES.INVALID_STATE, 'otherMatchId');

  // Out-of-service tables take no matches by a move or swap (TAB-001 AC3).
  const outOfService = (id: string | null) => id !== null && statusOf.get(id) === 'out_of_service';
  if (input.kind === 'move' && outOfService(input.toTableId) && input.toTableId !== first.tableId) {
    throw new QueueChangeRefusedError({ code: 'table_out_of_service', tableId: input.toTableId });
  }
  if (second && first.tableId !== second.tableId) {
    for (const t of [first.tableId, second.tableId]) {
      if (outOfService(t)) throw new QueueChangeRefusedError({ code: 'table_out_of_service', tableId: t as string });
    }
  }

  // The queues as the rules package expects them: in play, then waiting matches by position.
  const queues: QueueTable[] = tableRows.map((t) => {
    const here = onTables.filter((m) => m.tableId === t.id);
    const inPlay = here.find((m) => m.status === 'in_play');
    const queue = here
      .filter((m) => m.status !== 'in_play')
      .sort((a, b) => (a.queuePosition ?? Number.MAX_SAFE_INTEGER) - (b.queuePosition ?? Number.MAX_SAFE_INTEGER) || a.id.localeCompare(b.id));
    return { tableId: t.id, ...(inPlay ? { inPlay: toQueued(inPlay) } : {}), queue: queue.map(toQueued) };
  });

  // A match with no table yet sits in a placeholder queue far beyond every real slot (behind filler
  // matches nobody plays in), so it creates no overlap before the change and the rules check judges
  // only where it lands.
  if (input.kind === 'move' && first.tableId === null) {
    const longest = Math.max(0, ...queues.map((q) => q.queue.length));
    const fillers: QueuedMatch[] = Array.from({ length: longest + 3 }, (_, i) => ({
      matchId: `\u0000filler:${i}`, divisionId: '', groupId: '', roundIndex: 0, matchIndex: 0,
      player1: 0, player2: 0, player1Key: `\u0000filler:${i}:a`, player2Key: `\u0000filler:${i}:b`,
    }));
    queues.push({ tableId: UNQUEUED_TABLE, queue: [...fillers, toQueued(first)] });
  }

  const change: QueueChange =
    input.kind === 'move'
      ? { kind: 'move', matchId: input.matchId, toTableId: input.toTableId, toIndex: input.toIndex }
      : input.kind === 'reorder'
        ? { kind: 'reorder', matchId: input.matchId, toIndex: input.toIndex }
        : { kind: 'swap', matchId: input.matchId, otherMatchId: input.otherMatchId };
  const checked = checkQueueChange(queues, change);
  if (!checked.ok) throw refusal(checked.reason);

  // Which real queues changed. A queue is rewritten only when the change altered its order or its
  // contents; its positions then run on from the queue's lowest existing position (or after the match in
  // play), so a queue that started at 2 keeps counting from 2 and an untouched queue is never rewritten.
  const target = new Map<string, { tableId: string; queuePosition: number; index: number }>();
  const affected: string[] = [];
  for (const after of checked.queues) {
    if (after.tableId === UNQUEUED_TABLE) continue;
    const before = queues.find((q) => q.tableId === after.tableId) as QueueTable;
    const beforeIds = before.queue.map((m) => m.matchId);
    const afterIds = after.queue.map((m) => m.matchId);
    if (beforeIds.length === afterIds.length && beforeIds.every((id, i) => id === afterIds[i])) continue;
    affected.push(after.tableId);
    const existing = beforeIds.map((id) => (byId.get(id) as Match).queuePosition).filter((p): p is number => p !== null);
    const inPlayPos = before.inPlay ? (byId.get(before.inPlay.matchId) as Match).queuePosition : null;
    const start = existing.length > 0 ? Math.min(...existing) : (inPlayPos ?? 0) + 1;
    afterIds.forEach((id, i) => target.set(id, { tableId: after.tableId, queuePosition: start + i, index: i }));
  }
  if (affected.length === 0) return { changed: false, affectedTableIds: [], matches: [] };

  // A called match keeps its call only as the first match of its queue (TAB-005 AC1: only a table's
  // current match is called); one moved or pushed behind another becomes `scheduled` again.
  const inPlayAt = (tableId: string) => queues.find((q) => q.tableId === tableId)?.inPlay !== undefined;
  const statusAfter = (m: Match, tableId: string, index: number): Match['status'] =>
    m.status === 'called' && (index > 0 || inPlayAt(tableId)) ? 'scheduled' : m.status;

  const written: QueueChangeResult['matches'] = [];
  const namedIds = new Set(named.map((n) => n.id));
  const record = (row: Match) =>
    written.push({ id: row.id, tableId: row.tableId, queuePosition: row.queuePosition, status: row.status, version: row.version });

  // Positions have no unique index, so updating one row at a time cannot trip over a swap. A named
  // match restarts a called match's no-show timer (updated_at) when it moves, as SCO-011 AC1 says.
  for (const n of named) {
    const m = byId.get(n.id) as Match;
    const t = target.get(n.id) as { tableId: string; queuePosition: number; index: number };
    record(await updateMatchGuarded(tx, n.id, n.version, { tableId: t.tableId, queuePosition: t.queuePosition, status: statusAfter(m, t.tableId, t.index) }));
  }
  for (const [id, t] of target) {
    if (namedIds.has(id)) continue;
    const m = byId.get(id) as Match;
    const status = statusAfter(m, t.tableId, t.index);
    if (m.tableId === t.tableId && m.queuePosition === t.queuePosition && m.status === status) continue;
    // Shifted only: raise the version, keep updated_at (a called match's no-show timer runs from it).
    // Guarded by version and status, so a match that changed under us (started, scored) is a 409.
    const [row] = await tx
      .update(matches)
      .set({ queuePosition: t.queuePosition, status, version: nextMatchVersion })
      .where(and(eq(matches.id, id), eq(matches.version, m.version), eq(matches.status, m.status)))
      .returning();
    if (!row) throw new MatchConflictError(id, ERROR_CODES.STALE_VERSION);
    record(row);
  }

  // One audit entry per named match, as the admin's own change was made (before the refill, which may
  // swap or call further matches; those have their own entries), so the log filter by match finds a
  // swap from either side.
  for (const n of named) {
    const m = byId.get(n.id) as Match;
    const w = written.find((x) => x.id === n.id) as QueueChangeResult['matches'][number];
    await auditService.record(tx as unknown as Db, {
      who: actorWho,
      what: `queue.${input.kind}`,
      matchId: n.id,
      before: { tableId: m.tableId, queuePosition: m.queuePosition, status: m.status },
      after: {
        tableId: w.tableId,
        queuePosition: w.queuePosition,
        status: w.status,
        ...(input.kind === 'swap' ? { swappedWith: n.id === input.matchId ? input.otherMatchId : input.matchId } : {}),
      },
    });
  }

  // A source queue below its depth takes the next match; the moved match already has its table, so it
  // is never dealt again, and nothing already queued is removed or reordered. The matches the admin
  // named are never used as the ready match of a swap, so the refill cannot undo the change.
  const refill = await refillTableQueues(tx, { tournamentId, actorWho, announce: false, keepMatchIds: [...namedIds] });

  // The answer shows every match the change, the deal, the swap and the calls wrote, as it is now.
  const touched = new Set<string>(written.map((x) => x.id));
  for (const a of refill.assigned) touched.add(a.matchId);
  for (const sw of refill.swapped ?? []) { touched.add(sw.blockedMatchId); touched.add(sw.readyMatchId); }
  for (const c of refill.called ?? []) touched.add(c.matchId);
  const finalRows = await tx.select().from(matches).where(inArray(matches.id, [...touched]));
  const finalById = new Map(finalRows.map((r) => [r.id, r]));
  const order = [...touched];
  const answer: QueueChangeResult['matches'] = order.flatMap((id) => {
    const r = finalById.get(id);
    return r ? [{ id: r.id, tableId: r.tableId, queuePosition: r.queuePosition, status: r.status, version: r.version }] : [];
  });

  // One sorted batch: every table the change, the deal or the swap touched gets exactly one `queue` event.
  const affectedTableIds = [...new Set([...affected, ...refill.affectedTableIds])].sort();
  await emitQueueChanged(tx, affectedTableIds);

  return { changed: true, affectedTableIds, matches: answer };
}

export const queueChangeService = { changeQueue };
