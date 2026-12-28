import { and, eq, inArray, or, sql, type SQLWrapper } from 'drizzle-orm';
import type { Db } from '../../lib/db.js';
import type { DbTransaction } from '../../lib/events.js';
import { AppError, ERROR_CODES, type ErrorCode } from '../../lib/errors.js';
import { auditService } from '../audit/service.js';
import { auditEntries } from '../audit/schema.js';
import { clearRepliesMentioning, createIdempotencyService, routeKey, type IdempotencyService } from '../idempotency/service.js';
import { groups, groupMemberships } from '../divisions/group-schema.js';
import { divisions } from '../divisions/schema.js';
import { lockDivisions } from '../divisions/service.js';
import { matches } from '../scoring/schema.js';
import { nextMatchVersion } from '../scoring/service.js';
import { lockTableQueues } from '../tables/service.js';
import { emitBracketChanged, emitQueueChanged, emitRefresh, emitStandingsChanged } from '../live/service.js';
import { playoffsService } from '../playoffs/service.js';
import { playerPoolOf, players } from './schema.js';
import { moveRefreshment } from '../buffet/service.js';
import { findPossibleDuplicates, lockRegistrations } from './service.js';
import { currentTournamentId } from '../../lib/current-tournament.js';

/** DIV-012 Default (#1317): a player stored in a division takes that division's phase. */
const divisionPhase = (divisionId: string) =>
  sql<number>`coalesce((SELECT ${divisions.phase} FROM ${divisions} WHERE ${divisions.id} = ${divisionId}), ${players.phase})`;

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

const UNPLAYED = ['scheduled', 'called'];
/** Replaces the removed player's own copies (before/after of an entry about him). Ids and counts stay elsewhere. */
const REMOVED_MARKER = '{"removedByMerge":true}';

/** The tournament's division ids, sorted. Structural only: no player, group or match is read this way. */
async function tournamentDivisionIds(tx: DbTransaction, tournamentId: string): Promise<string[]> {
  const rows = await tx.select({ id: divisions.id }).from(divisions).where(eq(divisions.tournamentId, tournamentId));
  return rows.map((d) => d.id).sort();
}

/**
 * Takes the division lock of every division of the tournament (sorted, via lockDivisions), again until
 * the list read after the locks is the one that was locked. Callers hold the registration lock first.
 */
export async function lockEveryDivision(tx: DbTransaction, tournamentId?: string): Promise<void> {
  const tid = tournamentId ?? (await currentTournamentId(tx));
  let divisionIds = await tournamentDivisionIds(tx, tid);
  for (;;) {
    await lockDivisions(tx as unknown as Db, divisionIds);
    const again = await tournamentDivisionIds(tx, tid);
    if (again.length === divisionIds.length && again.every((id, i) => id === divisionIds[i])) return;
    divisionIds = again;
  }
}

/**
 * REG-004 AC2: merges a duplicate into the kept player. The kept record's own data wins (the admin
 * can fix it with the edit form afterwards); the removed player's group membership and matches move
 * to the kept player, then the removed record, and with it the removed personal link, is deleted.
 * Only a possible duplicate (same name ignoring case and diacritics, same age and same sex) can be merged.
 *
 * LOCK ORDER (never reversed): 1. the registration lock; 2. the division locks of EVERY division of
 * the tournament (sorted, via lockDivisions as every other caller does); 3. the table-queue lock;
 * 4. the rows (both players, then their matches ordered by id). Nothing about a player, group or
 * match is read before the locks. The division list is the only read before them: it is read again
 * after the locks, and the locks are taken again until that list does not change (a division
 * created meanwhile is locked too). A division created between the two reads that is locked in the
 * second pass can, in a rare race with another writer, end in a deadlock (40P01): the transaction is
 * rolled back and a retry works.
 *
 * Why every division and not only the two players' own: (a) two players in the pool have no
 * division lock at all, yet movePlayersDivision and a start update player rows in their
 * own order while holding division locks; the merge locks rows in id order, so the two could wait
 * on each other. Holding all division locks makes the merge and every such writer exclusive, so
 * no row-order cycle can form. (b) lockDivisionGroupsAndGenerateFixtures inserts matches under its
 * division lock before it takes the queue lock; the merge, holding the same division lock, can no
 * longer be between "queue lock held" and "waiting for that division's rows" at the same time.
 *
 * Nothing is guessed: it refuses (409, a reason code and the ids of the matches in the way) when
 * either player has a match in play or under a live referee lock, when both are in a group (before
 * the groups lock the duplicate can be withdrawn first, DIV-009), when the removed player is in a
 * locked group, when the removed player has a final placing, when the two are in different divisions
 * and the removed one has a place or matches, when the kept player is not active while the removed
 * one is active or has a place or matches, or when a moved match would give the kept player a match
 * against himself, against the same opponent twice, or two matches in one round.
 */
export async function mergePlayers(
  db: Db,
  keepId: string,
  removeId: string,
  actorWho = 'admin@tournaments.sk',
  options: { requestId?: string; idempotency?: { service: IdempotencyService; route: string }; tournamentId?: string } = {},
): Promise<MergePlayersResult> {
  if (keepId === removeId) throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'removeId');

  return await db.transaction(async (tx) => {
    const t = tx as unknown as DbTransaction;
    await lockRegistrations(tx as unknown as Db);
    const merge = async (): Promise<MergePlayersResult> => {
      // Locks first: every division of the tournament, then the queue lock. See the LOCK ORDER note.
      const tournamentId = options.tournamentId ?? (await currentTournamentId(t));
      await lockEveryDivision(t, tournamentId);
      await lockTableQueues(t, tournamentId);

      // Rows last: both players in id order, then every match of either, in id order.
      // ADM-011 item 4: a player of another tournament is not found.
      const both = await t
        .select()
        .from(players)
        .where(and(inArray(players.id, [keepId, removeId]), eq(players.tournamentId, tournamentId)))
        .orderBy(players.id)
        .for('update');
      const keep = both.find((p) => p.id === keepId);
      const remove = both.find((p) => p.id === removeId);
      if (!keep) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'keepId');
      if (!remove) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'removeId');

      // REG-004 AC2: only a possible duplicate (same name ignoring case and diacritics, same age and same sex)
      // is merged. Any other pair is refused: a typo is fixed with the edit form first.
      const isPossibleDuplicate =
        (await findPossibleDuplicates(tx as unknown as Db, { name: keep.name, age: keep.age, sex: keep.sex }, tournamentId)).includes(removeId);
      if (!isPossibleDuplicate) throw new MergeRefusedError(ERROR_CODES.CONFLICT, 'NOT_A_DUPLICATE');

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
      const hasStake = !!removeMem || removeMatches.length > 0;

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
      // 3. A locked group keeps its membership (DIV-008): the removed player's place is not moved out of it.
      //    The kept player's own locked group stays as it is.
      if (removeMem?.grp.locked) throw new MergeRefusedError(ERROR_CODES.CONFLICT, 'GROUP_LOCKED');

      // 4. Different divisions are refused when the removed player brings a place or matches; a
      //    final placing of the removed player means his division is final (BRK-004).
      if (hasStake && keep.divisionId && remove.divisionId && keep.divisionId !== remove.divisionId) {
        throw new MergeRefusedError(ERROR_CODES.CONFLICT, 'DIVISIONS_DIFFER', removeMatches.map((m) => m.id));
      }
      // DIV-015 item 7: the kept player keeps their state, so a place in a category of the other pool cannot pass to them.
      if (hasStake && playerPoolOf(keep) !== playerPoolOf(remove)) {
        throw new MergeRefusedError(ERROR_CODES.CONFLICT, 'DIVISIONS_DIFFER', removeMatches.map((m) => m.id));
      }
      if (remove.finalPlacing !== null) throw new MergeRefusedError(ERROR_CODES.CONFLICT, 'FINAL_PLACING_SET');

      // 5. The kept player must stay in the event: never merge an active record into an inactive one,
      //    nor move a place or matches onto one.
      if (keep.status !== 'active' && (hasStake || remove.status === 'active')) {
        throw new MergeRefusedError(ERROR_CODES.CONFLICT, 'KEPT_PLAYER_NOT_ACTIVE');
      }

      // 6. A moved match must not give the kept player a match against himself, against the same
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
          await t.update(players).set({ divisionId: removeMem.grp.divisionId, divisionManual: true, phase: divisionPhase(removeMem.grp.divisionId), updatedAt: when }).where(eq(players.id, keepId));
        }
      } else if (!keep.divisionId && removeMatches.length > 0 && remove.divisionId) {
        await t.update(players).set({ divisionId: remove.divisionId, divisionManual: true, phase: divisionPhase(remove.divisionId), updatedAt: when }).where(eq(players.id, keepId));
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

      // ADM-021 Default: the kept record has the earlier arrival time of the two. A waiting or withdrawn kept record gets
      // none: accepting it later must not make the player present (item 4).
      const arrivalMoved = keep.status === 'active' && remove.arrivedAt !== null && (keep.arrivedAt === null || remove.arrivedAt < keep.arrivedAt);
      if (arrivalMoved) await t.update(players).set({ arrivedAt: remove.arrivedAt, updatedAt: when }).where(eq(players.id, keepId));

      // A division's tie draw holds player ids (divisions.tie_draw); a draw that names him is dropped.
      await t
        .update(divisions)
        .set({ tieDraw: null })
        .where(and(eq(divisions.tournamentId, tournamentId), sql`${divisions.tieDraw}::text like ${`%${removeId}%`}`));

      // A legacy seed draw in the unused column divisions.bracket_draw (BRK-004 item 4, retired by #1321) may hold ids:
      // one that names the removed record is dropped, as the tie draw above, so no stale id is left behind.
      await t
        .update(divisions)
        .set({ bracketDraw: null })
        .where(and(eq(divisions.tournamentId, tournamentId), sql`${divisions.bracketDraw}::text like ${`%${removeId}%`}`));

      // BUF-003 item 5: every serving of the removed record moves to the kept one.
      await moveRefreshment(t as unknown as Db, tournamentId, removeId, keepId);

      // Deleting the record also removes its personal-link hash: that link stops working.
      await t.delete(players).where(eq(players.id, removeId));

      // The kept record's flag is recomputed from the rows that are left. Another record the removed one
      // matched has the same name, age and sex as the kept one (the merge needs a possible duplicate), so it
      // matches the kept one too and its flag does not change.
      const flag = await recomputeDuplicateFlag(tx as unknown as Db, keepId, when);

      // Audit entries (PRV-004; full deletion is #372). An entry about the removed player keeps who/what/when
      // and the player moves to the kept record; its before/after copies become the marker. Any other entry
      // that holds the removed id (a bulk move, a division split) keeps its content, with that id replaced by
      // the kept id. Entries are selected by the id only, never by a name.
      const swapped = (col: SQLWrapper) => sql`replace(${col}::text, ${removeId}, ${keepId})`;
      const mentions = (col: SQLWrapper) => sql`strpos(${col}::text, ${removeId}) > 0`;
      await t
        .update(auditEntries)
        .set({
          playerId: sql`case when ${auditEntries.playerId} = ${removeId}::uuid then ${keepId}::uuid else ${auditEntries.playerId} end`,
          before: sql`case when ${auditEntries.before} is null then null when ${auditEntries.playerId} = ${removeId}::uuid then ${REMOVED_MARKER}::jsonb else cast(${swapped(auditEntries.before)} as jsonb) end`,
          after: sql`case when ${auditEntries.after} is null then null when ${auditEntries.playerId} = ${removeId}::uuid then ${REMOVED_MARKER}::jsonb else cast(${swapped(auditEntries.after)} as jsonb) end`,
        })
        .where(or(eq(auditEntries.playerId, removeId), mentions(auditEntries.before), mentions(auditEntries.after)));
      // Stored (encrypted) request replies that mention the removed id are opened and cleared; the row stays.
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
          // ADM-021 item 7: this merge changed the kept player's attendance.
          ...(arrivalMoved ? { arrived: true } : {}),
        },
      });

      // Live events (same transaction): tables that show a moved match refresh it; waiting matches also
      // refresh their queue; standings and the bracket refresh when their data moved.
      const tablesOf = (list: typeof removeMatches) => [...new Set(list.map((m) => m.tableId).filter((x): x is string => !!x))].sort();
      const movedTables = tablesOf(removeMatches);
      if (movedTables.length > 0) await emitRefresh(t, movedTables, 'match');
      const queued = tablesOf(removeMatches.filter((m) => UNPLAYED.includes(m.status)));
      if (queued.length > 0) await emitQueueChanged(t, queued);
      if (removeMem || removeMatches.some((m) => m.stage === 'group')) await emitStandingsChanged(t, { tournamentId: tournamentId });
      if (removeMatches.some((m) => m.stage !== 'group')) {
        // BRK-005/BRK-006: the bracket and its placings follow the moved matches before the refresh (#903).
        await playoffsService.advanceDecidedMatches(t, tournamentId);
        await emitBracketChanged(t, { tournamentId: tournamentId });
      }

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

/**
 * Recomputes REG-004's possible-duplicate flag of one record from the rows that are left (same name
 * ignoring case and diacritics, same age and same sex; a record without an age or a sex cannot be flagged, #725).
 */
export async function recomputeDuplicateFlag(tx: Db, id: string, when: Date): Promise<boolean> {
  const [p] = await tx
    .select({ name: players.name, age: players.age, sex: players.sex, isDuplicate: players.isDuplicate, tournamentId: players.tournamentId })
    .from(players)
    .where(eq(players.id, id));
  if (!p) return false;
  const others = (await findPossibleDuplicates(tx, { name: p.name, age: p.age, sex: p.sex }, p.tournamentId)).filter((x) => x !== id);
  const flag = others.length > 0;
  if (flag !== p.isDuplicate) await tx.update(players).set({ isDuplicate: flag, updatedAt: when }).where(eq(players.id, id));
  return flag;
}
