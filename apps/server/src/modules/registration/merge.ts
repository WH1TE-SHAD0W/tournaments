import { eq, inArray, or, sql } from 'drizzle-orm';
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
  | 'DIVISIONS_DIFFER'
  | 'KEPT_PLAYER_NOT_ACTIVE'
  | 'MATCH_CONFLICT'
  | 'NOT_A_DUPLICATE'
  | 'CHANGED_MEANWHILE';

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

export interface MergePlayersResult {
  keptId: string;
  removedId: string;
  movedMatches: number;
  movedMembership: boolean;
}

const TOURNAMENT_ID = 'current';
const UNPLAYED = ['scheduled', 'called'];

/** Same key as the divisions module's group lock (`lockDivisions` in divisions/service.ts). */
async function lockDivisionIds(tx: DbTransaction, ids: Iterable<string | null | undefined>): Promise<void> {
  for (const id of [...new Set([...ids].filter((d): d is string => !!d))].sort()) {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`division-groups:${id}`}))`);
  }
}

async function divisionIdsOf(tx: DbTransaction, keepId: string, removeId: string): Promise<string[]> {
  const ids = new Set<string>();
  const ps = await tx.select({ d: players.divisionId }).from(players).where(inArray(players.id, [keepId, removeId]));
  for (const p of ps) if (p.d) ids.add(p.d);
  const gs = await tx
    .select({ d: groups.divisionId })
    .from(groupMemberships)
    .innerJoin(groups, eq(groupMemberships.groupId, groups.id))
    .where(inArray(groupMemberships.playerId, [keepId, removeId]));
  for (const g of gs) ids.add(g.d);
  const ms = await tx
    .select({ d: matches.divisionId })
    .from(matches)
    .where(or(inArray(matches.playerAId, [keepId, removeId]), inArray(matches.playerBId, [keepId, removeId])));
  for (const m of ms) ids.add(m.d);
  return [...ids].sort();
}

/**
 * REG-004 AC2: merges a duplicate into the kept player. The kept record's own data wins (the admin
 * can fix it with the edit form afterwards); the removed player's group membership and matches move
 * to the kept player, then the removed record, and with it the removed personal link, is deleted.
 *
 * LOCK ORDER (never reversed): 1. the registration lock; 2. the division locks of EVERY division of
 * the tournament (sorted, as acceptDivisionSplit does); 3. the table-queue lock; 4. the rows (both
 * players, then their matches ordered by id). Everything is read again after the row locks; if the
 * divisions changed in between (a writer that holds no advisory lock), the merge is refused with
 * CHANGED_MEANWHILE so the admin can try again.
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
 * either player has a match in play or under a live referee lock, when both are in a group
 * (before the groups lock the duplicate can be withdrawn first, DIV-009; after it only withdrawn), when the divisions differ, when the kept player is not
 * active, or when a moved match would give the kept player a match against himself, against the same
 * opponent twice, or two matches in one round.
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

    // Every division lock of the tournament, sorted (as acceptDivisionSplit does), then the queue lock.
    // See the LOCK ORDER note on mergePlayers for why this closes both deadlocks.
    const planned = await divisionIdsOf(t, keepId, removeId);
    const allDivisions = await t.select({ id: divisions.id }).from(divisions).where(eq(divisions.tournamentId, TOURNAMENT_ID));
    await lockDivisionIds(t, allDivisions.map((d) => d.id));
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

    const seen = await divisionIdsOf(t, keepId, removeId);
    if (seen.some((d) => !planned.includes(d))) throw new MergeRefusedError(ERROR_CODES.CONFLICT, 'CHANGED_MEANWHILE');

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

    const hasStake = !!removeMem || removeMatches.length > 0;
    if (hasStake) {
      if (keep.status !== 'active') throw new MergeRefusedError(ERROR_CODES.CONFLICT, 'KEPT_PLAYER_NOT_ACTIVE');
      if (keep.divisionId && remove.divisionId && keep.divisionId !== remove.divisionId) {
        throw new MergeRefusedError(ERROR_CODES.CONFLICT, 'DIVISIONS_DIFFER', removeMatches.map((m) => m.id));
      }
    }

    // 3. A moved match must not give the kept player a match against himself, against the same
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
    // Deleting the record also removes its personal-link hash: that link stops working.
    await t.delete(players).where(eq(players.id, removeId));

    // The possible-duplicate flag of the kept record is recomputed from the data that is left.
    // REG-004 compares name and age: a record without an age (#725) cannot be flagged.
    const stillMatching =
      keep.age === null
        ? []
        : (await findPossibleDuplicates(tx as unknown as Db, { name: keep.name, age: keep.age })).filter((id) => id !== keepId);
    const flag = stillMatching.length > 0;
    if (flag !== keep.isDuplicate) {
      await t.update(players).set({ isDuplicate: flag, updatedAt: when }).where(eq(players.id, keepId));
    }

    // The removed record's personal data must not outlive it (PRV-004 is the full deletion, #372):
    // audit entries about that player keep who/what/when but lose their before/after copies and
    // now point at the kept player; stored (encrypted) request replies that mention the removed id are
    // opened and cleared by clearRepliesMentioning (the row stays, so the request id is not reused).
    await t
      .update(auditEntries)
      .set({
        playerId: keepId,
        before: sql`case when ${auditEntries.before} is null then null else '{"removedByMerge":true}'::jsonb end`,
        after: sql`case when ${auditEntries.after} is null then null else '{"removedByMerge":true}'::jsonb end`,
      })
      .where(eq(auditEntries.playerId, removeId));
    await clearRepliesMentioning(tx as unknown as Db, removeId);

    await auditService.record(tx as unknown as Db, {
      who: actorWho,
      what: 'player.merge',
      playerId: keepId,
      before: { removedPlayerId: removeId, removedMatchCount: removeMatches.length },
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

    return { keptId: keepId, removedId: removeId, movedMatches: removeMatches.length, movedMembership: !!removeMem };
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
