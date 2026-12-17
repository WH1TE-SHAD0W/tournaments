import { and, eq, inArray, or, sql } from 'drizzle-orm';
import type { Db } from '../../lib/db.js';
import type { DbTransaction } from '../../lib/events.js';
import { AppError, ERROR_CODES, type ErrorCode } from '../../lib/errors.js';
import { auditService } from '../audit/service.js';
import { auditEntries } from '../audit/schema.js';
import { clearRepliesMentioning, createIdempotencyService, routeKey, type IdempotencyService } from '../idempotency/service.js';
import { groups, groupMemberships } from '../divisions/group-schema.js';
import { divisions } from '../divisions/schema.js';
import { matches } from '../scoring/schema.js';
import { nextMatchVersion } from '../scoring/service.js';
import { lockTableQueues } from '../tables/service.js';
import { emitBracketChanged, emitQueueChanged, emitRefresh, emitStandingsChanged } from '../live/service.js';
import { players } from './schema.js';
import { findPossibleDuplicates, lockRegistrations } from './service.js';

/** Why a merge was refused (REG-004 AC2); `matchIds` are the matches that stand in the way. */
export type MergeRefusalReason =
  | 'PLAYER_IN_PLAY'
  | 'BOTH_IN_GROUPS'
  | 'GROUP_LOCKED'
  | 'DIVISIONS_DIFFER'
  | 'FINAL_PLACING_SET'
  | 'KEPT_PLAYER_NOT_ACTIVE'
  | 'MATCH_CONFLICT'
  | 'NOT_A_DUPLICATE';

export class MergeRefusedError extends AppError {
  readonly reason: MergeRefusalReason;
  readonly matchIds: string[];

  constructor(code: ErrorCode, reason: MergeRefusalReason, matchIds: string[] = []) {
    super(409, code);
    this.name = 'MergeRefusedError';
    this.reason = reason;
    this.matchIds = [...new Set(matchIds)].sort();
  }
}

/** The answer: only what the admin screen shows (no removed id, no names). */
export interface MergePlayersResult {
  keptId: string;
  movedMatches: number;
  movedMembership: boolean;
}

const TOURNAMENT_ID = 'current';
const UNPLAYED = ['scheduled', 'called'];
/** Marker that replaces the removed player's copies in audit entries (ids and counts only are kept). */
const REMOVED_MARKER = '{"removedByMerge":true}';

/** Same key as the divisions module's group lock (`lockDivisions` in divisions/service.ts). */
async function lockDivisionIds(tx: DbTransaction, ids: readonly string[]): Promise<void> {
  for (const id of ids) {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`division-groups:${id}`}))`);
  }
}

/** The tournament's division ids, sorted. Structural only: no player, group or match is read this way. */
async function tournamentDivisionIds(tx: DbTransaction): Promise<string[]> {
  const rows = await tx.select({ id: divisions.id }).from(divisions).where(eq(divisions.tournamentId, TOURNAMENT_ID));
  return rows.map((d) => d.id).sort();
}

/**
 * Recomputes REG-004's possible-duplicate flag of one record from the rows that are left (same name
 * ignoring case and diacritics, and same age; a record without an age cannot be flagged, #725).
 */
async function recomputeDuplicateFlag(tx: Db, id: string, when: Date): Promise<boolean> {
  const [p] = await tx.select({ name: players.name, age: players.age, isDuplicate: players.isDuplicate }).from(players).where(eq(players.id, id));
  if (!p) return false;
  const others = p.age === null ? [] : (await findPossibleDuplicates(tx, { name: p.name, age: p.age })).filter((x) => x !== id);
  const flag = others.length > 0;
  if (flag !== p.isDuplicate) await tx.update(players).set({ isDuplicate: flag, updatedAt: when }).where(eq(players.id, id));
  return flag;
}

/**
 * REG-004 AC2: merges a duplicate into the kept player. The kept record's own data wins (the admin
 * can fix it with the edit form afterwards); the removed player's group membership and matches move
 * to the kept player, then the removed record, and with it the removed personal link, is deleted.
 *
 * LOCK ORDER (never reversed): 1. the registration lock; 2. the division locks of EVERY division of
 * the tournament (sorted, as acceptDivisionSplit does); 3. the table-queue lock; 4. the rows (both
 * players, then their matches ordered by id). Nothing about a player, group or match is read before
 * the locks. The division list is the only read before them: it is read again after the locks, and
 * the locks are taken again until that list does not change (a division created meanwhile is locked too).
 *
 * Why every division and not only the two players' own: (a) two players in the pool have no
 * division lock at all, yet movePlayersDivision and acceptDivisionSplit update player rows in their
 * own order while holding division locks; the merge locks rows in id order, so the two could wait
 * on each other. Holding all division locks makes the merge and every such writer exclusive, so
 * no row-order cycle can form. (b) lockDivisionGroupsAndGenerateFixtures inserts matches under its
 * division lock before it takes the queue lock; the merge, holding the same division lock, can no
 * longer be between "queue lock held" and "waiting for that division's rows" at the same time.
 *
 * Nothing is guessed: it refuses (409, a reason code and the ids of the matches in the way) when
 * either player has a match in play or under a live referee lock, when both are in a group (before
 * the groups lock the duplicate can be withdrawn first, DIV-009), when either is in a locked group,
 * when the divisions differ, when either has a final placing, when the kept player is not active
 * (and the other has a place or matches), or when a moved match would give the kept player a match
 * against himself, against the same opponent twice, or two matches in one round.
 */
export async function mergePlayers(
  db: Db,
  keepId: string,
  removeId: string,
  actorWho = 'admin@tournaments.sk',
  options: { requestId?: string; confirmDifferent?: boolean; idempotency?: { service: IdempotencyService; route: string } } = {},
): Promise<MergePlayersResult> {
  if (keepId === removeId) throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'removeId');

  return await db.transaction(async (tx) => {
    const t = tx as unknown as DbTransaction;
    await lockRegistrations(tx as unknown as Db);
    const merge = async (): Promise<MergePlayersResult> => {
      // Locks first: every division of the tournament, then the queue lock. See the LOCK ORDER note.
      let divisionIds = await tournamentDivisionIds(t);
      for (;;) {
        await lockDivisionIds(t, divisionIds);
        const again = await tournamentDivisionIds(t);
        if (again.length === divisionIds.length && again.every((id, i) => id === divisionIds[i])) break;
        divisionIds = again;
      }
      await lockTableQueues(t, TOURNAMENT_ID);

      // Rows last: both players in id order, then every match of either, in id order.
      const both = await t.select().from(players).where(inArray(players.id, [keepId, removeId])).orderBy(players.id).for('update');
      const keep = both.find((p) => p.id === keepId);
      const remove = both.find((p) => p.id === removeId);
      if (!keep) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'keepId');
      if (!remove) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'removeId');

      // REG-004 AC2: two records that are not a possible duplicate (same name, ignoring case and
      // diacritics, and same age) are merged only when the admin says so; the deletion cannot be undone.
      const confirmedDifferent = options.confirmDifferent === true;
      const isPossibleDuplicate =
        keep.age !== null && (await findPossibleDuplicates(tx as unknown as Db, { name: keep.name, age: keep.age })).includes(removeId);
      if (!isPossibleDuplicate && !confirmedDifferent) throw new MergeRefusedError(ERROR_CODES.CONFLICT, 'NOT_A_DUPLICATE');

      const involved = await t
        .select()
        .from(matches)
        .where(or(inArray(matches.playerAId, [keepId, removeId]), inArray(matches.playerBId, [keepId, removeId])))
        .orderBy(matches.id)
        .for('update');
      const memberships = await t
        .select({ mem: groupMemberships, grp: groups })
        .from(groupMemberships)
        .innerJoin(groups, eq(groupMemberships.groupId, groups.id))
        .where(inArray(groupMemberships.playerId, [keepId, removeId]));
      const keepMem = memberships.find((m) => m.mem.playerId === keepId);
      const removeMem = memberships.find((m) => m.mem.playerId === removeId);

      const involves = (m: (typeof involved)[number], id: string) => m.playerAId === id || m.playerBId === id;
      const keepMatches = involved.filter((m) => involves(m, keepId));
      const removeMatches = involved.filter((m) => involves(m, removeId));

      // 1. Nobody in play, and no live referee lock (SCO-002).
      const now = Date.now();
      const live = involved.filter((m) => m.status === 'in_play' || (m.lockDeviceId && m.lockExpiry && m.lockExpiry.getTime() > now));
      if (live.length > 0) throw new MergeRefusedError(ERROR_CODES.MATCH_ALREADY_LIVE, 'PLAYER_IN_PLAY', live.map((m) => m.id));

      // 2. Two group members cannot become one (the group would hold him twice and he would meet himself).
      if (keepMem && removeMem) {
        throw new MergeRefusedError(
          ERROR_CODES.CONFLICT,
          'BOTH_IN_GROUPS',
          involved.filter((m) => involves(m, keepId) && involves(m, removeId)).map((m) => m.id),
        );
      }
      // 3. After the groups lock a group player can only be withdrawn (DIV-009), never merged.
      if (memberships.some((m) => m.grp.locked)) throw new MergeRefusedError(ERROR_CODES.CONFLICT, 'GROUP_LOCKED');

      // 4. Different divisions are never merged; a placing means the division is final (BRK-004).
      if (keep.divisionId && remove.divisionId && keep.divisionId !== remove.divisionId) {
        throw new MergeRefusedError(ERROR_CODES.CONFLICT, 'DIVISIONS_DIFFER', removeMatches.map((m) => m.id));
      }
      if (keep.finalPlacing !== null || remove.finalPlacing !== null) throw new MergeRefusedError(ERROR_CODES.CONFLICT, 'FINAL_PLACING_SET');

      const hasStake = !!removeMem || removeMatches.length > 0;
      if (hasStake && keep.status !== 'active') throw new MergeRefusedError(ERROR_CODES.CONFLICT, 'KEPT_PLAYER_NOT_ACTIVE');

      // 5. A moved match must not give the kept player a match against himself, against the same
      //    opponent twice, or two matches in one round of one stage.
      const conflicting = new Set<string>();
      const otherOf = (m: (typeof involved)[number], id: string) => (m.playerAId === id ? m.playerBId : m.playerAId);
      for (const rm of removeMatches) {
        const opponent = otherOf(rm, removeId);
        if (opponent === keepId) {
          conflicting.add(rm.id);
          continue;
        }
        for (const km of keepMatches) {
          if (km.id === rm.id) continue;
          const sameSlot = km.divisionId === rm.divisionId && km.stage === rm.stage;
          const sameOpponent = opponent !== null && otherOf(km, keepId) === opponent && (km.groupId ?? null) === (rm.groupId ?? null);
          if (sameSlot && (sameOpponent || km.round === rm.round)) {
            conflicting.add(rm.id);
            conflicting.add(km.id);
          }
        }
      }
      if (conflicting.size > 0) throw new MergeRefusedError(ERROR_CODES.CONFLICT, 'MATCH_CONFLICT', [...conflicting]);

      // The other records this one was a possible duplicate of: their flags are recomputed after the delete.
      const pairIds =
        remove.age === null
          ? []
          : (await findPossibleDuplicates(tx as unknown as Db, { name: remove.name, age: remove.age })).filter((id) => id !== removeId && id !== keepId);

      // ---- apply ----
      const when = new Date();
      if (removeMem) {
        await t.update(groupMemberships).set({ playerId: keepId, updatedAt: when }).where(eq(groupMemberships.id, removeMem.mem.id));
        if (!keep.divisionId) {
          await t.update(players).set({ divisionId: removeMem.grp.divisionId, divisionManual: true, updatedAt: when }).where(eq(players.id, keepId));
        }
      } else if (!keep.divisionId && removeMatches.length > 0 && remove.divisionId) {
        await t.update(players).set({ divisionId: remove.divisionId, divisionManual: true, updatedAt: when }).where(eq(players.id, keepId));
      }

      for (const m of removeMatches) {
        await t
          .update(matches)
          .set({
            playerAId: m.playerAId === removeId ? keepId : m.playerAId,
            playerBId: m.playerBId === removeId ? keepId : m.playerBId,
            winnerId: m.winnerId === removeId ? keepId : m.winnerId,
            // Not updatedAt: it starts the no-show timer of a called match (SCO-011).
            version: nextMatchVersion,
          })
          .where(eq(matches.id, m.id));
      }

      // A division's tie draw holds player ids (divisions.tie_draw); the draw is dropped, not guessed again.
      await t
        .update(divisions)
        .set({ tieDraw: null })
        .where(and(eq(divisions.tournamentId, TOURNAMENT_ID), sql`${divisions.tieDraw}::text like ${`%${removeId}%`}`));

      // Deleting the record also removes its personal-link hash: that link stops working.
      await t.delete(players).where(eq(players.id, removeId));

      const flag = await recomputeDuplicateFlag(tx as unknown as Db, keepId, when);
      for (const id of pairIds) await recomputeDuplicateFlag(tx as unknown as Db, id, when);

      // The removed record's personal data must not outlive it (PRV-004 is the full deletion, #372):
      // audit entries about that player (or naming its id in their copies) keep who/what/when, lose
      // their before/after copies, and the ones about it point at the kept player. Stored (encrypted)
      // request replies that mention the removed id are opened and cleared by clearRepliesMentioning
      // (the row stays, so the request id is not reused).
      const pattern = `%${removeId}%`;
      await t
        .update(auditEntries)
        .set({
          playerId: sql`case when ${auditEntries.playerId} = ${removeId}::uuid then ${keepId}::uuid else ${auditEntries.playerId} end`,
          before: sql`case when ${auditEntries.before} is null then null when ${auditEntries.playerId} = ${removeId}::uuid or ${auditEntries.before}::text like ${pattern} then ${REMOVED_MARKER}::jsonb else ${auditEntries.before} end`,
          after: sql`case when ${auditEntries.after} is null then null when ${auditEntries.playerId} = ${removeId}::uuid or ${auditEntries.after}::text like ${pattern} then ${REMOVED_MARKER}::jsonb else ${auditEntries.after} end`,
        })
        .where(or(eq(auditEntries.playerId, removeId), sql`${auditEntries.before}::text like ${pattern}`, sql`${auditEntries.after}::text like ${pattern}`));
      await clearRepliesMentioning(tx as unknown as Db, removeId);

      await auditService.record(tx as unknown as Db, {
        who: actorWho,
        what: 'player.merge',
        playerId: keepId,
        // No removed id here: nothing keeps a link to the deleted record (PRV-004).
        before: { removedMatchCount: removeMatches.length },
        after: {
          keptPlayerId: keepId,
          movedMatchIds: removeMatches.map((m) => m.id).sort(),
          movedMembership: !!removeMem,
          isDuplicate: flag,
          ...(confirmedDifferent && !isPossibleDuplicate ? { confirmedDifferent: true } : {}),
        },
      });

      // Live events (same transaction): tables that show a moved match refresh it; waiting matches also
      // refresh their queue; standings and the bracket refresh when their data moved.
      const tablesOf = (list: typeof removeMatches) => [...new Set(list.map((m) => m.tableId).filter((x): x is string => !!x))].sort();
      const movedTables = tablesOf(removeMatches);
      if (movedTables.length > 0) await emitRefresh(t, movedTables, 'match');
      const queued = tablesOf(removeMatches.filter((m) => UNPLAYED.includes(m.status)));
      if (queued.length > 0) await emitQueueChanged(t, queued);
      if (removeMem || removeMatches.some((m) => m.stage === 'group')) await emitStandingsChanged(t, { tournamentId: TOURNAMENT_ID });
      if (removeMatches.some((m) => m.stage !== 'group')) await emitBracketChanged(t, { tournamentId: TOURNAMENT_ID });

      return { keptId: keepId, movedMatches: removeMatches.length, movedMembership: !!removeMem };
    };

    if (!options.requestId) return merge();
    // The reply is stored in this transaction after the registration lock (checkAndStore, only `tx`).
    // Fallback for direct callers (tests, scripts): this service polls up to 30 seconds for a claim
    // while the registration lock above is held, so routes MUST pass the middleware's own service.
    const service = options.idempotency?.service ?? createIdempotencyService(db);
    const route = options.idempotency?.route ?? routeKey('POST', '/api/admin/players/merge');
    const out = await service.checkAndStore(options.requestId, route, async () => ({ status: 200, body: await merge() }), tx as unknown as Db);
    return out.body as MergePlayersResult;
  });
}
