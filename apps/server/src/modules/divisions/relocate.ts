import { and, eq, inArray, or } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { Db } from '../../lib/db.js';
import type { DbTransaction } from '../../lib/events.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import { auditService } from '../audit/service.js';
import { players } from '../registration/schema.js';
import { matches } from '../scoring/schema.js';
import { nextMatchVersion, recordWalkoverOnNewMatchInTx, resolveMatchBestOf } from '../scoring/service.js';
import { emitQueueChanged, emitStandingsChanged } from '../live/service.js';
import { lockTableQueues, refillTableQueues } from '../tables/service.js';
import { divisions } from './schema.js';
import { groups, groupMemberships } from './group-schema.js';

/** Matches that have started or finished (a walkover win included): a player who has one cannot move (DIV-003 AC2). */
const PLAYED_STATUSES = ['in_play', 'completed', 'walkover', 'retired'] as const;
const UNPLAYED_STATUSES = ['scheduled', 'called'] as const;

export interface RelocateRequest {
  playerId: string;
  targetDivisionId: string;
  /** Required when the target division has started (DIV-003 Default, DIV-014 item 3). */
  targetGroupId?: string;
}

export interface RelocateResult {
  unevenWarning?: string;
  removedMatches: number;
  createdMatches: number;
}

interface Pending {
  tournamentId: string;
  /** Lowest waiting queue position of each table before anything was removed. */
  lowest: Map<string, number>;
  touchedTables: Set<string>;
  divisionIds: Set<string>;
  removed: number;
  created: number;
  /** New matches against a withdrawn member, written at once as walkovers (DIV-009 AC2): never queued. */
  walkedOver: number;
}

/** True when this move needs the relocation path: the source or the target division has locked groups. */
export async function needsRelocation(tx: DbTransaction, playerDivisionId: string | null, targetDivisionId: string): Promise<boolean> {
  const ids = [...new Set([playerDivisionId, targetDivisionId].filter((d): d is string => !!d))];
  const rows = await tx.select({ id: groups.id }).from(groups).where(and(inArray(groups.divisionId, ids), eq(groups.locked, true))).limit(1);
  return rows.length > 0;
}

/**
 * Moves players who have not played after the groups locked (DIV-003 AC2, DIV-008 AC3): from a locked
 * group to another group or division, and from the pool or an unlocked division into a locked one.
 * Only the moved player's unplayed matches change; every other match keeps its id, table, status,
 * round, best-of and result.
 *
 * Locking, in this order everywhere in the server: 1. the division locks (sorted), taken by the
 * caller; 2. `lockTableQueues` of the tournament, before any match or table row (the referee start
 * takes it first too, then the match row); 3. the rows of the matches of the groups involved, ordered
 * by id. Everything is read only after these, so a referee start at the same time either finishes
 * first (the move is refused) or waits and then finds the match gone.
 *
 * All players are moved first; then the queues that lost matches are closed up, refilled and
 * announced once, so every affected table gets one event.
 *
 * A `called` match has not been played, so it does not stop the move; it is deleted like a scheduled one.
 */
export async function relocatePlayersAfterLock(
  tx: DbTransaction,
  reqs: readonly RelocateRequest[],
  actorWho: string,
): Promise<RelocateResult> {
  if (reqs.length === 0) return { removedMatches: 0, createdMatches: 0 };
  const [first] = await tx.select().from(divisions).where(eq(divisions.id, reqs[0].targetDivisionId)).limit(1);
  if (!first) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'targetDivisionId');
  await lockTableQueues(tx, first.tournamentId);

  const pending: Pending = { tournamentId: first.tournamentId, lowest: new Map(), touchedTables: new Set(), divisionIds: new Set(), removed: 0, created: 0, walkedOver: 0 };
  for (const req of reqs) await relocateOne(tx, req, actorWho, pending);
  await settleQueues(tx, pending, actorWho);

  // Uneven sizes are allowed with a warning (DIV-007 AC2).
  const sizeRows = await tx
    .select({ groupId: groupMemberships.groupId })
    .from(groupMemberships)
    .innerJoin(groups, eq(groupMemberships.groupId, groups.id))
    .where(inArray(groups.divisionId, [...pending.divisionIds]));
  const sizes = new Map<string, number>();
  for (const r of sizeRows) sizes.set(r.groupId, (sizes.get(r.groupId) ?? 0) + 1);
  const all = [...sizes.values()];
  const unevenWarning = all.length > 0 && (Math.max(...all) - Math.min(...all) > 1 || Math.min(...all) < 3) ? 'UNEVEN_GROUP_SIZES' : undefined;

  return { unevenWarning, removedMatches: pending.removed, createdMatches: pending.created };
}

/** After every player has moved: closes up the queues that lost matches, refills them and announces each table once. */
async function settleQueues(tx: DbTransaction, pending: Pending, actorWho: string): Promise<void> {
  // Close up the queues that lost matches: the waiting matches are numbered from the table's lowest
  // waiting position; only rows that shift are written, with a raised version and an untouched
  // updated_at (a called match's no-show timer runs from it).
  for (const tableId of [...pending.touchedTables].sort()) {
    const waiting = await tx
      .select()
      .from(matches)
      .where(and(eq(matches.tableId, tableId), inArray(matches.status, [...UNPLAYED_STATUSES])))
      .orderBy(matches.queuePosition, matches.id);
    const start = pending.lowest.get(tableId) ?? 1;
    for (const [i, m] of waiting.entries()) {
      if (m.queuePosition !== start + i) {
        await tx.update(matches).set({ queuePosition: start + i, version: nextMatchVersion }).where(eq(matches.id, m.id));
      }
    }
  }

  // The walkovers of the new matches changed the standings; one refresh for the relocation, before the refill.
  if (pending.walkedOver > 0) await emitStandingsChanged(tx, { tournamentId: pending.tournamentId });
  const dealt = await refillTableQueues(tx, { tournamentId: pending.tournamentId, actorWho });
  const quiet = [...pending.touchedTables].filter((t) => !dealt.affectedTableIds.includes(t)).sort();
  if (quiet.length > 0) await emitQueueChanged(tx, quiet);
}

/**
 * ADM-022 items 3 and 4 (#1669): takes a player out of their category and group because they change pool. After the lock
 * their unplayed matches are deleted, as for a move by hand (DIV-003). Refused (409 `INVALID_STATE`, the caller's field)
 * once they have played, when their locked group's category is past the group matches, or when that group would keep
 * fewer than 2 players. The caller holds every division lock, the queue lock and the player row, and writes the
 * player's division and the audit entry.
 */
export async function leaveCategory(
  tx: DbTransaction,
  playerId: string,
  tournamentId: string,
  field: string,
  actorWho: string,
): Promise<{ groupId: string | null; removedMatches: number }> {
  const refuse = () => new AppError(409, ERROR_CODES.INVALID_STATE, field);
  const places = await tx
    .select({ id: groupMemberships.id, groupId: groups.id, locked: groups.locked, divisionId: groups.divisionId, stage: divisions.stage })
    .from(groupMemberships)
    .innerJoin(groups, eq(groupMemberships.groupId, groups.id))
    .innerJoin(divisions, eq(groups.divisionId, divisions.id))
    .where(eq(groupMemberships.playerId, playerId));
  const locked = places.filter((p) => p.locked);
  if (locked.some((p) => p.stage !== 'group_stage')) throw refuse();
  if (locked.length > 0) {
    // The match rows before they are read, in id order: a referee start at the same time finishes first or finds them gone.
    await tx.select({ id: matches.id }).from(matches).where(inArray(matches.groupId, locked.map((p) => p.groupId))).orderBy(matches.id).for('update');
  }
  if (await hasPlayed(tx, playerId)) throw refuse();
  for (const p of locked) {
    const left = await tx.select({ id: groupMemberships.id }).from(groupMemberships).where(eq(groupMemberships.groupId, p.groupId));
    if (left.length - 1 < 2) throw refuse();
  }
  if (places.length > 0) await tx.delete(groupMemberships).where(inArray(groupMemberships.id, places.map((p) => p.id)));

  const pending: Pending = { tournamentId, lowest: new Map(), touchedTables: new Set(), divisionIds: new Set(places.map((p) => p.divisionId)), removed: 0, created: 0, walkedOver: 0 };
  const removed = await deleteUnplayedMatches(tx, playerId, pending);
  if (locked.length > 0) {
    // The locked group is public (DSH-004): the open standings lose the player too.
    await emitStandingsChanged(tx, { tournamentId });
    await settleQueues(tx, pending, actorWho);
  }
  return { groupId: places[0]?.groupId ?? null, removedMatches: removed.length };
}

/** Any started or finished match of the player (a walkover included), read under the locks. */
async function hasPlayed(tx: DbTransaction, playerId: string): Promise<boolean> {
  const [played] = await tx
    .select({ id: matches.id })
    .from(matches)
    .where(and(or(eq(matches.playerAId, playerId), eq(matches.playerBId, playerId)), inArray(matches.status, [...PLAYED_STATUSES])))
    .limit(1);
  return played !== undefined;
}

/** Deletes the player's unplayed group matches, noting the tables they waited at for `settleQueues`. */
async function deleteUnplayedMatches(tx: DbTransaction, playerId: string, pending: Pending): Promise<Array<typeof matches.$inferSelect>> {
  const mine = await tx
    .select()
    .from(matches)
    .where(and(eq(matches.stage, 'group'), inArray(matches.status, [...UNPLAYED_STATUSES]), or(eq(matches.playerAId, playerId), eq(matches.playerBId, playerId))));
  for (const m of mine) {
    if (m.tableId && !pending.lowest.has(m.tableId)) {
      const waiting = await tx
        .select({ pos: matches.queuePosition })
        .from(matches)
        .where(and(eq(matches.tableId, m.tableId), inArray(matches.status, [...UNPLAYED_STATUSES])));
      pending.lowest.set(m.tableId, Math.min(...waiting.map((w) => w.pos ?? Number.MAX_SAFE_INTEGER)));
    }
    if (m.tableId) pending.touchedTables.add(m.tableId);
  }
  if (mine.length > 0) await tx.delete(matches).where(inArray(matches.id, mine.map((m) => m.id)));
  return mine;
}

/** The single-player form used by /move. */
export async function relocatePlayerAfterLock(tx: DbTransaction, req: RelocateRequest, actorWho: string): Promise<RelocateResult> {
  return relocatePlayersAfterLock(tx, [req], actorWho);
}

async function relocateOne(tx: DbTransaction, req: RelocateRequest, actorWho: string, pending: Pending): Promise<void> {
  const [tdiv] = await tx.select().from(divisions).where(eq(divisions.id, req.targetDivisionId)).limit(1);
  if (!tdiv) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'targetDivisionId');

  const [player] = await tx.select().from(players).where(eq(players.id, req.playerId)).limit(1);
  if (!player) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'playerId');
  const srcDivisionId = player.divisionId;

  const [src] = srcDivisionId
    ? await tx
        .select({ mem: groupMemberships, grp: groups })
        .from(groupMemberships)
        .innerJoin(groups, eq(groupMemberships.groupId, groups.id))
        .where(and(eq(groupMemberships.playerId, player.id), eq(groups.divisionId, srcDivisionId)))
        .limit(1)
    : [];
  const [sdiv] = srcDivisionId ? await tx.select().from(divisions).where(eq(divisions.id, srcDivisionId)).limit(1) : [];
  const srcLocked = !!src && src.grp.locked;
  if (srcLocked && sdiv?.stage !== 'group_stage') throw new AppError(409, ERROR_CODES.MATCH_LOCKED, 'playerId');
  // A player who is not active (withdrawn, waitlist, pending) cannot be moved out of a locked group either:
  // his remaining matches are a withdrawal matter (DIV-009 AC2), not a move.
  if (srcLocked && player.status !== 'active') throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'playerId');

  // Target group: required, and used, whenever the target division has started. In stage `started` its groups are not
  // locked yet, so the player only gets a place there and no match (DIV-014 item 3).
  const targetGroups = await tx.select().from(groups).where(eq(groups.divisionId, tdiv.id));
  let tgroup: (typeof targetGroups)[number] | undefined;
  if (req.targetGroupId !== undefined) {
    tgroup = targetGroups.find((g) => g.id === req.targetGroupId);
    if (!tgroup) {
      const [other] = await tx.select({ id: groups.id }).from(groups).where(eq(groups.id, req.targetGroupId)).limit(1);
      throw other ? new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'targetGroupId') : new AppError(404, ERROR_CODES.NOT_FOUND, 'targetGroupId');
    }
    if (!tgroup.locked && tdiv.stage !== 'started') throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'targetGroupId');
    if (tgroup.locked && tdiv.stage !== 'group_stage') throw new AppError(409, ERROR_CODES.MATCH_LOCKED, 'targetGroupId');
  } else if (tdiv.stage === 'started' || targetGroups.some((g) => g.locked)) {
    throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'targetGroupId');
  }
  if (src && tgroup && src.grp.id === tgroup.id) throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'targetGroupId');
  // Only an active player may be moved into a group.
  if (tgroup && player.status !== 'active') throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'playerId');

  const involvedGroupIds = [src?.grp.id, tgroup?.id].filter((id): id is string => !!id).sort();
  if (involvedGroupIds.length > 0) {
    await tx.select({ id: matches.id }).from(matches).where(inArray(matches.groupId, involvedGroupIds)).orderBy(matches.id).for('update');
  }

  // Played check, under the locks: any started or finished match of this player stops the move.
  if (await hasPlayed(tx, player.id)) throw new AppError(409, ERROR_CODES.MATCH_LOCKED, 'playerId');

  // A locked group left with fewer than two players could never play a match.
  if (srcLocked) {
    const left = await tx.select({ id: groupMemberships.id }).from(groupMemberships).where(eq(groupMemberships.groupId, (src as NonNullable<typeof src>).grp.id));
    if (left.length - 1 < 2) throw new AppError(409, ERROR_CODES.INVALID_STATE, 'groupSize');
  }

  // Membership and division.
  if (src) {
    if (tgroup && src.grp.divisionId === tgroup.divisionId) {
      await tx.update(groupMemberships).set({ groupId: tgroup.id, position: await nextPosition(tx, tgroup.id), updatedAt: new Date() }).where(eq(groupMemberships.id, src.mem.id));
    } else {
      await tx.delete(groupMemberships).where(eq(groupMemberships.id, src.mem.id));
    }
  }
  if (tgroup && !(src && src.grp.divisionId === tgroup.divisionId)) {
    await tx.insert(groupMemberships).values({
      id: randomUUID(),
      groupId: tgroup.id,
      playerId: player.id,
      position: await nextPosition(tx, tgroup.id),
      pinned: false,
      preAssigned: false,
    });
  }
  if (srcDivisionId !== tdiv.id) {
    const updatedRows = await tx
      .update(players)
      .set({ divisionId: tdiv.id, divisionManual: true, phase: tdiv.phase, updatedAt: new Date() }) // DIV-012 Default (#1317)
      .where(eq(players.id, player.id))
      .returning({ id: players.id });
    if (updatedRows.length !== 1) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'playerId');
  }

  // Delete only this player's unplayed matches (they sit in the locked source group, if any).
  const mine = await deleteUnplayedMatches(tx, player.id, pending);

  // Insert only the new matches of this player against the members of the target group. The round of
  // each is the lowest round in which neither of the two has a match, otherwise a new round after the
  // last one (in an odd group these are the byes).
  let created = 0;
  if (tgroup?.locked) {
    const others = (await tx.select({ playerId: groupMemberships.playerId }).from(groupMemberships).where(eq(groupMemberships.groupId, tgroup.id))).map((r) => r.playerId).filter((id) => id !== player.id);
    // A member already withdrawn keeps his place in the locked group: the match against him is given to the moved
    // player as a walkover at once (DIV-009 AC2, RUL-014), not scheduled.
    const withdrawnOthers = new Set(
      others.length === 0 ? [] : (await tx.select({ id: players.id }).from(players).where(and(inArray(players.id, others), eq(players.status, 'withdrawn')))).map((r) => r.id),
    );
    const existing = await tx.select().from(matches).where(and(eq(matches.groupId, tgroup.id), eq(matches.stage, 'group')));
    const busyRounds = new Map<string, Set<number>>();
    const mark = (pid: string | null, round: number) => {
      if (!pid) return;
      busyRounds.set(pid, (busyRounds.get(pid) ?? new Set()).add(round));
    };
    let lastRound = 0;
    for (const m of existing) {
      if (m.status === 'cancelled') continue;
      mark(m.playerAId, m.round);
      mark(m.playerBId, m.round);
      lastRound = Math.max(lastRound, m.round);
    }
    for (const other of others) {
      let round = 1;
      while (busyRounds.get(player.id)?.has(round) || busyRounds.get(other)?.has(round)) round++;
      if (round > lastRound) lastRound = round;
      mark(player.id, round);
      mark(other, round);
      const matchId = randomUUID();
      await tx.insert(matches).values({
        id: matchId,
        divisionId: tgroup.divisionId,
        groupId: tgroup.id,
        stage: 'group',
        round,
        playerAId: player.id,
        playerBId: other,
        status: 'scheduled',
        bestOf: await resolveMatchBestOf(tx as unknown as Db, tgroup.divisionId, 'group', round),
      });
      if (withdrawnOthers.has(other)) {
        await recordWalkoverOnNewMatchInTx(tx, matchId, 'A', actorWho);
        pending.walkedOver += 1;
      }
      created++;
    }
  }

  pending.removed += mine.length;
  pending.created += created;
  for (const d of [srcDivisionId, tdiv.id]) if (d) pending.divisionIds.add(d);

  await auditService.record(tx as unknown as Db, {
    who: actorWho,
    what: 'division.move_player_after_lock',
    playerId: player.id,
    before: { divisionId: srcDivisionId, groupId: src?.grp.id ?? null, removedMatchIds: mine.map((m) => m.id).sort() },
    after: {
      divisionId: tdiv.id,
      groupId: tgroup?.id ?? null,
      removedMatches: mine.length,
      createdMatches: created,
      tableIds: [...new Set(mine.map((m) => m.tableId).filter((t): t is string => !!t))].sort(),
    },
  });
}

async function nextPosition(tx: DbTransaction, groupId: string): Promise<number> {
  const rows = await tx.select({ position: groupMemberships.position }).from(groupMemberships).where(eq(groupMemberships.groupId, groupId));
  return rows.reduce((m, r) => Math.max(m, r.position), 0) + 1;
}
