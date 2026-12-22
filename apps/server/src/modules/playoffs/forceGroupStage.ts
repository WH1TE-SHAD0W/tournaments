import { and, eq, inArray, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import type { DbTransaction } from '../../lib/events.js';
import { auditService } from '../audit/service.js';
import { divisions } from '../divisions/schema.js';
import { groups } from '../divisions/group-schema.js';
import { emitMatchFinished, emitQueueChanged, emitStandingsChanged } from '../live/service.js';
import { players } from '../registration/schema.js';
import { matches } from '../scoring/schema.js';
import {
  MatchBusyError,
  MatchConflictError,
  START_LOCK_TIMEOUT_MS,
  isLockTimeout,
  recordWalkoverInTx,
  runMatchMutation,
  updateMatchGuarded,
  type MatchMutationResult,
  type WalkoverResult,
} from '../scoring/service.js';
import { tables } from '../tables/schema.js';
import { endMatchAtTable, lockTableQueues } from '../tables/service.js';
import type { ForceCancelInput, ForceWalkoverInput } from './schemas.js';

/** The statuses of a group match that is not finished (the ones `groupStageState` counts as unfinished). */
const UNFINISHED = ['scheduled', 'called', 'in_play'] as const;
/** The statuses the admin may force: a match that has not started. A match in play is ended by its referee or a takeover. */
const FORCEABLE = ['scheduled', 'called'] as const;

const collatorSk = new Intl.Collator('sk', { numeric: true });

/**
 * One unplayed group match, for the admin (BRK-001 item 2). Names are admin-only data here; never age, sex or contact
 * details. `version` is what the walkover or the cancellation must send back. `forceable` is false for a match in play
 * (its referee finishes it, or the admin takes it over) and for any match while the division is not at `group_stage`.
 */
export interface UnplayedMatch {
  id: string;
  version: number;
  status: (typeof UNFINISHED)[number];
  round: number;
  groupId: string | null;
  groupName: string | null;
  tableLabel: string | null;
  playerA: { id: string; name: string; nickname: string | null };
  playerB: { id: string; name: string; nickname: string | null };
  forceable: boolean;
}

export interface UnplayedMatchesView {
  divisionId: string;
  stage: string;
  matches: UnplayedMatch[];
}

/**
 * BRK-001 item 2: the division's group matches that are not finished (scheduled, called or in play), by group name
 * (Slovak collation), round, then id. A division that does not exist is a 404. Reads only.
 */
export async function listUnplayedGroupMatches(db: Db, divisionId: string): Promise<UnplayedMatchesView> {
  const [division] = await db.select({ id: divisions.id, stage: divisions.stage }).from(divisions).where(eq(divisions.id, divisionId)).limit(1);
  if (!division) throw new AppError(404, ERROR_CODES.NOT_FOUND);
  const pa = alias(players, 'player_a');
  const pb = alias(players, 'player_b');
  const rows = await db
    .select({
      id: matches.id,
      version: matches.version,
      status: matches.status,
      round: matches.round,
      groupId: matches.groupId,
      groupName: groups.name,
      tableLabel: tables.label,
      playerAId: pa.id,
      playerAName: pa.name,
      playerANickname: pa.nickname,
      playerBId: pb.id,
      playerBName: pb.name,
      playerBNickname: pb.nickname,
    })
    .from(matches)
    .innerJoin(pa, eq(pa.id, matches.playerAId))
    .innerJoin(pb, eq(pb.id, matches.playerBId))
    .leftJoin(groups, eq(groups.id, matches.groupId))
    .leftJoin(tables, eq(tables.id, matches.tableId))
    .where(and(eq(matches.divisionId, divisionId), eq(matches.stage, 'group'), inArray(matches.status, [...UNFINISHED])));
  rows.sort(
    (x, y) => collatorSk.compare(x.groupName ?? '', y.groupName ?? '') || x.round - y.round || collatorSk.compare(x.id, y.id),
  );
  const open = division.stage === 'group_stage';
  return {
    divisionId: division.id,
    stage: division.stage,
    matches: rows.map((r) => ({
      id: r.id,
      version: r.version,
      status: r.status as UnplayedMatch['status'],
      round: r.round,
      groupId: r.groupId,
      groupName: r.groupName,
      tableLabel: r.tableLabel,
      playerA: { id: r.playerAId, name: r.playerAName, nickname: r.playerANickname },
      playerB: { id: r.playerBId, name: r.playerBName, nickname: r.playerBNickname },
      forceable: open && (FORCEABLE as readonly string[]).includes(r.status),
    })),
  };
}

/**
 * Locks the match row (`FOR UPDATE`, after the caller took the queue lock) and checks that it is a group match of this
 * division (else 404), that the division is at `group_stage`, that the version is the one sent, and that the match has
 * not started (else 409 with the match's current state, through `MatchConflictError`).
 */
async function lockForcedMatch(tx: DbTransaction, divisionId: string, matchId: string, version: number) {
  const [m] = await tx.select().from(matches).where(eq(matches.id, matchId)).for('update').limit(1);
  if (!m || m.divisionId !== divisionId || m.stage !== 'group') throw new AppError(404, ERROR_CODES.NOT_FOUND);
  const [div] = await tx
    .select({ stage: divisions.stage, tournamentId: divisions.tournamentId })
    .from(divisions)
    .where(eq(divisions.id, divisionId))
    .limit(1);
  if (!div) throw new AppError(404, ERROR_CODES.NOT_FOUND);
  if (m.version !== version) throw new MatchConflictError(m.id, ERROR_CODES.STALE_VERSION);
  if (div.stage !== 'group_stage' || !(FORCEABLE as readonly string[]).includes(m.status) || !m.playerAId || !m.playerBId) {
    throw new MatchConflictError(m.id, ERROR_CODES.INVALID_STATE);
  }
  return { m, tournamentId: div.tournamentId };
}

/** The tournament of the division (an unlocked read, only to know whose queue lock comes first). 404 when unknown. */
async function tournamentOf(db: Db, divisionId: string): Promise<string> {
  const [div] = await db.select({ tournamentId: divisions.tournamentId }).from(divisions).where(eq(divisions.id, divisionId)).limit(1);
  if (!div) throw new AppError(404, ERROR_CODES.NOT_FOUND);
  return div.tournamentId;
}

/**
 * One forced action in one transaction: the tournament's queue lock first (bounded by `START_LOCK_TIMEOUT_MS`; a busy
 * queue answers 503 SERVER_BUSY and writes nothing), then the match row. Lock order as walkover and finish.
 */
async function runForced<T>(db: Db, divisionId: string, mutate: (tx: DbTransaction) => Promise<T>): Promise<MatchMutationResult<T>> {
  const tournamentId = await tournamentOf(db, divisionId);
  try {
    return await runMatchMutation<T>(db, async (tx) => {
      await tx.execute(sql`SELECT set_config('lock_timeout', ${`${START_LOCK_TIMEOUT_MS}ms`}, true)`);
      await lockTableQueues(tx, tournamentId);
      return mutate(tx);
    });
  } catch (err) {
    if (isLockTimeout(err)) throw new MatchBusyError();
    throw err;
  }
}

/**
 * BRK-001 item 2: the admin records an unplayed group match as a walkover for side A or B. The walkover itself is the
 * scoring module's (`recordWalkoverInTx`, SCO-010 item 1, RUL-014 AC3): the flagged result, the table freed and the
 * queue moved on, the events in the same transaction and one audit entry `match.walkover` with the admin as actor.
 */
export async function forceWalkover(
  db: Db,
  divisionId: string,
  matchId: string,
  input: ForceWalkoverInput,
  actor: string,
): Promise<MatchMutationResult<WalkoverResult>> {
  return runForced(db, divisionId, async (tx) => {
    await lockForcedMatch(tx, divisionId, matchId, input.version);
    return recordWalkoverInTx(tx, matchId, { version: input.version, winner: input.winner, actor });
  });
}

export interface CancelResult {
  /** The raised version (PLT-001 AC3). */
  version: number;
  status: 'cancelled';
}

/**
 * BRK-001 item 2: the admin cancels an unplayed group match. It gets status `cancelled`, no winner and no lock holder,
 * and the raised version (one guarded UPDATE); a cancelled match never counts in the standings and counts as finished
 * for the group stage (`groupStageState`). Then, in the same transaction, as a walkover does: the table is freed and the
 * queue moves on (`endMatchAtTable`), the `match` and `queue` events on its table and a `standings` refresh (to every
 * table of the tournament when the match had no table), and one audit entry `match.cancel` with the match id and the
 * before/after states (no names).
 */
export async function forceCancel(
  db: Db,
  divisionId: string,
  matchId: string,
  input: ForceCancelInput,
  actor: string,
): Promise<MatchMutationResult<CancelResult>> {
  return runForced(db, divisionId, async (tx) => {
    const { m, tournamentId } = await lockForcedMatch(tx, divisionId, matchId, input.version);
    const updated = await updateMatchGuarded(tx, matchId, input.version, {
      status: 'cancelled',
      winnerId: null,
      lockDeviceId: null,
      lockExpiry: null,
    });
    const end = await endMatchAtTable(tx, matchId, { actorWho: actor });
    if (m.tableId) await emitMatchFinished(tx, m.tableId);
    if (m.tableId && !end.affectedTableIds.includes(m.tableId)) await emitQueueChanged(tx, m.tableId);
    await emitStandingsChanged(tx, m.tableId ? m.tableId : { tournamentId });
    await auditService.record(tx as unknown as Db, {
      who: actor,
      what: 'match.cancel',
      matchId,
      before: { version: m.version, status: m.status },
      after: { version: updated.version, status: 'cancelled', tableFreed: end.freed },
    });
    return { version: updated.version, status: 'cancelled' as const };
  });
}
