import { and, eq, inArray, or, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { bergerRounds } from '@tournaments/rules';
import type { Db } from '../../lib/db.js';
import type { DbTransaction } from '../../lib/events.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import { auditService } from '../audit/service.js';
import { players } from '../registration/schema.js';
import { matches } from '../scoring/schema.js';
import { resolveMatchBestOf } from '../scoring/service.js';
import { emitQueueChanged } from '../live/service.js';
import { lockTableQueues, refillTableQueues } from '../tables/service.js';
import { divisions } from './schema.js';
import { groups, groupMemberships } from './group-schema.js';

/** Matches that have started or finished: a player who has one cannot move (DIV-003 AC2). */
const PLAYED_STATUSES = ['in_play', 'completed', 'walkover', 'retired'] as const;
/** Matches that are still to be played: regenerated when a group's members change (DIV-008 AC3). */
const UNPLAYED_STATUSES = ['scheduled', 'called'] as const;

export interface RelocateRequest {
  playerId: string;
  targetDivisionId: string;
  /** Required when the target division's groups are locked. */
  targetGroupId?: string;
  /** Sets `divisionManual` (an admin move). */
  manual: boolean;
}

export interface RelocateResult {
  unevenWarning?: string;
  removedMatches: number;
  createdMatches: number;
}

async function regenerateGroupFixtures(tx: DbTransaction, groupId: string, divisionId: string) {
  const rows = await tx.select().from(matches).where(and(eq(matches.groupId, groupId), eq(matches.stage, 'group')));
  const unplayed = rows.filter((m) => (UNPLAYED_STATUSES as readonly string[]).includes(m.status));
  const keptPairs = new Set(
    rows
      .filter((m) => !(UNPLAYED_STATUSES as readonly string[]).includes(m.status) && m.status !== 'cancelled' && m.playerAId && m.playerBId)
      .map((m) => [m.playerAId, m.playerBId].sort().join('|')),
  );
  if (unplayed.length > 0) {
    await tx.delete(matches).where(inArray(matches.id, unplayed.map((m) => m.id)));
  }

  const members = await tx
    .select({ playerId: groupMemberships.playerId })
    .from(groupMemberships)
    .where(eq(groupMemberships.groupId, groupId))
    .orderBy(groupMemberships.position);
  const playerIds = members.map((m) => m.playerId);

  let created = 0;
  if (playerIds.length >= 2) {
    // The new schedule is the full Berger schedule (RUL-004) of the new member list, so the remaining
    // matches carry the round of that schedule; pairs that were already played keep their own rows
    // and rounds and are skipped. Dealing never puts a player on two tables at once: the queue deal
    // counts the player's matches in play and in queues (RUL-012).
    const rounds = bergerRounds(playerIds.length);
    for (let r = 0; r < rounds.length; r++) {
      for (const pair of rounds[r]) {
        const a = playerIds[pair[0] - 1];
        const b = playerIds[pair[1] - 1];
        if (!a || !b || keptPairs.has([a, b].sort().join('|'))) continue;
        await tx.insert(matches).values({
          id: randomUUID(),
          divisionId,
          groupId,
          stage: 'group',
          round: r + 1,
          playerAId: a,
          playerBId: b,
          status: 'scheduled',
          bestOf: await resolveMatchBestOf(tx as unknown as Db, divisionId, 'group', r + 1),
        });
        created++;
      }
    }
  }
  return { removed: unplayed, created };
}

/**
 * Moves a player who has not played after the groups locked, to another group of the same division or
 * to another division (DIV-003 AC2, DIV-008 AC3), and regenerates only the unplayed fixtures of the
 * groups involved.
 *
 * Locking, in this order everywhere in the server: 1. the division locks (sorted), taken by the caller;
 * 2. `lockTableQueues` of the tournament, before any match or table row (its comment requires it, and
 * the referee start takes it first too, then the match row); 3. the rows of the matches of the groups
 * involved, ordered by id. Everything is read only after these, so a referee start at the same time
 * either finishes first (the move is refused) or waits and then finds the match gone.
 *
 * A `called` match has not been played, so it does not stop the move; it is regenerated like a
 * scheduled one. Played, in-play and cancelled rows are never touched.
 */
export async function relocatePlayerAfterLock(
  tx: DbTransaction,
  req: RelocateRequest,
  actorWho: string,
): Promise<RelocateResult> {
  const [tdiv] = await tx.select().from(divisions).where(eq(divisions.id, req.targetDivisionId)).limit(1);
  if (!tdiv) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'targetDivisionId');

  await lockTableQueues(tx, tdiv.tournamentId);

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

  if (src && sdiv?.stage !== 'group_stage') throw new AppError(409, ERROR_CODES.MATCH_LOCKED, 'playerId');

  // Target group.
  const targetGroups = await tx.select().from(groups).where(eq(groups.divisionId, tdiv.id));
  let tgroup: (typeof targetGroups)[number] | undefined;
  if (req.targetGroupId !== undefined) {
    tgroup = targetGroups.find((g) => g.id === req.targetGroupId);
    if (!tgroup) {
      const [other] = await tx.select({ id: groups.id }).from(groups).where(eq(groups.id, req.targetGroupId)).limit(1);
      throw other ? new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'targetGroupId') : new AppError(404, ERROR_CODES.NOT_FOUND, 'targetGroupId');
    }
    if (!tgroup.locked) throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'targetGroupId');
    if (tdiv.stage !== 'group_stage') throw new AppError(409, ERROR_CODES.MATCH_LOCKED, 'targetGroupId');
  } else if (targetGroups.some((g) => g.locked)) {
    throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'targetGroupId');
  }
  if (src && tgroup && src.grp.id === tgroup.id) throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'targetGroupId');
  if (srcDivisionId === tdiv.id && !tgroup) return { removedMatches: 0, createdMatches: 0 };

  const involvedGroupIds = [src?.grp.id, tgroup?.id].filter((id): id is string => !!id).sort();
  if (involvedGroupIds.length > 0) {
    await tx.select({ id: matches.id }).from(matches).where(inArray(matches.groupId, involvedGroupIds)).orderBy(matches.id).for('update');
  }

  // Played check, under the locks: any started or finished match of this player stops the move.
  const [played] = await tx
    .select({ id: matches.id })
    .from(matches)
    .where(and(or(eq(matches.playerAId, player.id), eq(matches.playerBId, player.id)), inArray(matches.status, [...PLAYED_STATUSES])))
    .limit(1);
  if (played) throw new AppError(409, ERROR_CODES.MATCH_LOCKED, 'playerId');

  // A group left with fewer than two players could never play a match.
  if (src) {
    const left = await tx.select({ id: groupMemberships.id }).from(groupMemberships).where(eq(groupMemberships.groupId, src.grp.id));
    if (left.length - 1 < 2) throw new AppError(409, ERROR_CODES.INVALID_STATE, 'groupSize');
  }

  // Membership and division.
  if (src) {
    if (tgroup && src.grp.divisionId === tgroup.divisionId) {
      const pos = await nextPosition(tx, tgroup.id);
      await tx.update(groupMemberships).set({ groupId: tgroup.id, position: pos, updatedAt: new Date() }).where(eq(groupMemberships.id, src.mem.id));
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
      .set({ divisionId: tdiv.id, divisionManual: req.manual, updatedAt: new Date() })
      .where(eq(players.id, player.id))
      .returning({ id: players.id });
    if (updatedRows.length !== 1) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'playerId');
  }

  // Regenerate the unplayed fixtures of the groups involved only.
  const touchedTables = new Set<string>();
  let removedMatches = 0;
  let createdMatches = 0;
  for (const g of [src?.grp, tgroup].filter((x): x is NonNullable<typeof x> => !!x)) {
    const r = await regenerateGroupFixtures(tx, g.id, g.divisionId);
    removedMatches += r.removed.length;
    createdMatches += r.created;
    for (const m of r.removed) if (m.tableId) touchedTables.add(m.tableId);
  }

  // Close the gaps of the queues that lost matches: the queue positions of the rest run 1..k again.
  for (const tableId of [...touchedTables].sort()) {
    const onTable = await tx
      .select()
      .from(matches)
      .where(and(eq(matches.tableId, tableId), inArray(matches.status, ['scheduled', 'called', 'in_play'])))
      .orderBy(matches.queuePosition, matches.id);
    for (const [i, m] of onTable.entries()) {
      if (m.status !== 'in_play' && m.queuePosition !== i + 1) {
        await tx.update(matches).set({ queuePosition: i + 1, version: sql`${matches.version} + 1`, updatedAt: new Date() }).where(eq(matches.id, m.id));
      }
    }
  }

  // Deal again in this transaction; the deal emits one event per table it fills, the others get one here.
  const dealt = await refillTableQueues(tx, { tournamentId: tdiv.tournamentId, actorWho });
  const quiet = [...touchedTables].filter((t) => !dealt.affectedTableIds.includes(t)).sort();
  if (quiet.length > 0) await emitQueueChanged(tx, quiet);

  // Uneven sizes are allowed with a warning (DIV-007 AC2).
  const sizeRows = await tx
    .select({ groupId: groupMemberships.groupId, divisionId: groups.divisionId })
    .from(groupMemberships)
    .innerJoin(groups, eq(groupMemberships.groupId, groups.id))
    .where(inArray(groups.divisionId, [...new Set([srcDivisionId, tdiv.id].filter((d): d is string => !!d))]));
  const sizes = new Map<string, number>();
  for (const r of sizeRows) sizes.set(r.groupId, (sizes.get(r.groupId) ?? 0) + 1);
  const all = [...sizes.values()];
  const unevenWarning = all.length > 0 && (Math.max(...all) - Math.min(...all) > 1 || Math.min(...all) < 3) ? 'UNEVEN_GROUP_SIZES' : undefined;

  await auditService.record(tx as unknown as Db, {
    who: actorWho,
    what: 'division.move_player_after_lock',
    playerId: player.id,
    before: { divisionId: srcDivisionId, groupId: src?.grp.id ?? null },
    after: {
      divisionId: tdiv.id,
      groupId: tgroup?.id ?? null,
      removedMatches,
      createdMatches,
      tableIds: [...touchedTables].sort(),
    },
  });

  return { unevenWarning, removedMatches, createdMatches };
}

async function nextPosition(tx: DbTransaction, groupId: string): Promise<number> {
  const rows = await tx.select({ position: groupMemberships.position }).from(groupMemberships).where(eq(groupMemberships.groupId, groupId));
  return rows.reduce((m, r) => Math.max(m, r.position), 0) + 1;
}
