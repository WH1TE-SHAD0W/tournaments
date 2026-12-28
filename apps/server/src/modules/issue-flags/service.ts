import { poolDivisionName } from '@tournaments/rules';
import { alias } from 'drizzle-orm/pg-core';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import { auditService } from '../audit/service.js';
import { divisions } from '../divisions/schema.js';
import { emitRefresh } from '../live/service.js';
import { players } from '../registration/schema.js';
import { deviceIdSchema } from '../scoring/service.js';
import { isLockTimeout } from '../scoring/live-guard.js';
import { MatchBusyError, START_LOCK_TIMEOUT_MS } from '../scoring/lock-constants.js';
import { issueFlags, matches } from '../scoring/schema.js';
import { lockTableQueues } from '../tables/service.js';
import { tables } from '../tables/schema.js';
import { currentTournamentId } from '../../lib/current-tournament.js';

/** The fixed list of kinds (SCO-010 item 3): there is no free text. Stored as text. */
export const ISSUE_FLAG_KINDS = ['injury', 'dispute', 'table_problem'] as const;
export type IssueFlagKind = (typeof ISSUE_FLAG_KINDS)[number];

/**
 * Statuses a referee can still see on the match list (SCO-002): a flag on a match that is over (completed,
 * walkover, retired, cancelled) would reach nobody on the phone, so it is refused.
 */
export const FLAGGABLE_MATCH_STATUSES = ['scheduled', 'called', 'in_play'] as const;

/**
 * Body of the referee's flag request (like tap, undo and confirm: the device id is in the body, the request
 * id in the `x-request-id` header). No note, no free text beyond the referee's name.
 */
export const raiseFlagBodySchema = z.object({
  kind: z.enum(ISSUE_FLAG_KINDS),
  /** The typed referee name, like the one saved on a started match. */
  refereeName: z.string().trim().min(1).max(40),
  deviceId: deviceIdSchema,
  /** Optional: when sent it must be the table the match is on. */
  tableId: z.string().min(1).max(64).optional(),
});
export type RaiseFlagInput = z.infer<typeof raiseFlagBodySchema>;

/** What the referee gets back: never the name (a stored reply would keep it). */
export interface RaisedFlag {
  id: string;
  kind: IssueFlagKind;
  matchId: string;
  tableId: string | null;
  createdAt: string;
  /** True when an open flag of this kind already existed for the match; nothing new was written. */
  alreadyOpen: boolean;
}

/** What the admin gets for one open flag (TAB-006 item 2). The match is given in a usable form: names, division, and where it is NOW. */
export interface OpenFlag {
  id: string;
  kind: IssueFlagKind;
  refereeName: string;
  /** The table the flag was raised on (kept even when the match has moved since). */
  tableId: string | null;
  tableLabel: string | null;
  matchId: string | null;
  /** Null when the match was deleted (the flag keeps its own table and name). */
  match: {
    stage: string;
    round: number;
    status: string;
    divisionName: string | null;
    playerA: string | null;
    playerB: string | null;
    /** REG-008 item 6: each player's nickname beside the real name; null when none. */
    nicknameA: string | null;
    nicknameB: string | null;
    /** The match's current table, which may differ from the flag's table. */
    tableId: string | null;
    tableLabel: string | null;
  } | null;
  createdAt: string;
}

/**
 * A referee flags an issue on a match (SCO-010 items 3 and 4).
 *
 * Checks: the match exists (404); its status is one the referee still sees (scheduled, called, in play), else
 * 409 INVALID_STATE (field `matchId`); a sent `tableId` is the match's table (409, field `tableId`). A second
 * open flag of the same kind on the same match writes nothing and returns the first. There is no rate limit:
 * the open-flag rule caps a match at three open flags, and the route needs a referee session.
 *
 * Lock order (the same as start, see `startMatch`): 1. the tournament's queue lock (`lockTableQueues`, the
 * tournament found by an unlocked read of match -> division), 2. the match row `FOR UPDATE`. The table row is
 * not locked here: the event sequence update on the table comes last, after the queue lock and the match, so
 * the flag cannot close a cycle with a start or an end that takes a table before its queued matches. The
 * match lock also serialises two flags of the same kind, so the "one open flag" check cannot race. A lock that
 * is not free in time (`START_LOCK_TIMEOUT_MS`) becomes `MatchBusyError` (503 SERVER_BUSY, retryable) with
 * nothing written.
 *
 * Audit (ADM-005): `who` is "referee" with the typed name and the device id, as for start, tap, undo and
 * confirm; the entry holds the match id and the flag id, the kind and the table, never a note. The name is
 * stored on the flag itself (`issue_flags.referee_name`) and shown to the admin only.
 */
export async function raiseFlag(
  db: Db,
  matchId: string,
  input: RaiseFlagInput,
  options: { lockTimeoutMs?: number } = {},
): Promise<RaisedFlag> {
  // Unlocked read, only to find the tournament whose queue lock to take (match -> division -> tournament).
  const [scope] = await db
    .select({ tournamentId: divisions.tournamentId })
    .from(matches)
    .innerJoin(divisions, eq(divisions.id, matches.divisionId))
    .where(eq(matches.id, matchId))
    .limit(1);
  if (!scope) throw new AppError(404, ERROR_CODES.NOT_FOUND);
  const timeoutMs = Math.max(1, Math.floor(options.lockTimeoutMs ?? START_LOCK_TIMEOUT_MS));

  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('lock_timeout', ${`${timeoutMs}ms`}, true)`);
      await lockTableQueues(tx, scope.tournamentId);
      const [match] = await tx.select().from(matches).where(eq(matches.id, matchId)).for('update').limit(1);
      if (!match) throw new AppError(404, ERROR_CODES.NOT_FOUND);
      if (!(FLAGGABLE_MATCH_STATUSES as readonly string[]).includes(match.status)) {
        throw new AppError(409, ERROR_CODES.INVALID_STATE, 'matchId');
      }
      if (input.tableId !== undefined && input.tableId !== match.tableId) {
        throw new AppError(409, ERROR_CODES.INVALID_STATE, 'tableId');
      }

      const [open] = await tx
        .select()
        .from(issueFlags)
        .where(and(eq(issueFlags.matchId, matchId), eq(issueFlags.kind, input.kind), isNull(issueFlags.resolvedAt)))
        .limit(1);
      if (open) {
        return { id: open.id, kind: open.kind, matchId, tableId: open.tableId, createdAt: open.createdAt.toISOString(), alreadyOpen: true };
      }

      const [flag] = await tx
        .insert(issueFlags)
        .values({ kind: input.kind, refereeName: input.refereeName, tableId: match.tableId, matchId })
        .returning();
      await auditService.record(tx as unknown as Db, {
        who: `referee: ${input.refereeName} (${input.deviceId})`,
        what: 'flag.raise',
        matchId,
        before: undefined,
        after: { flagId: flag.id, kind: flag.kind, tableId: flag.tableId },
      });
      await emitFlagChanged(tx as unknown as Db, match.tableId, scope.tournamentId);
      return { id: flag.id, kind: flag.kind, matchId, tableId: flag.tableId, createdAt: flag.createdAt.toISOString(), alreadyOpen: false };
    });
  } catch (err) {
    if (isLockTimeout(err)) throw new MatchBusyError();
    throw err;
  }
}

/**
 * The refresh for a flag change: the table the flag is on, or, when there is none (never had one, or the table
 * was deleted), every table of the tournament, so the control room refetches whatever the match now shows.
 * No name travels in it.
 */
async function emitFlagChanged(tx: Db, tableId: string | null, tournamentId: string): Promise<void> {
  if (tableId) {
    await emitRefresh(tx as never, tableId, 'table');
    return;
  }
  await emitRefresh(tx as never, { tournamentId }, 'table');
}

/** The open flags for the control room: unresolved, oldest first. Every join is a left join, so a flag whose match or table was deleted (set null by the foreign key) still lists. */
/**
 * The open flags (TAB-006 item 2), oldest first. With `tournamentId` only that tournament's flags (ADM-011
 * item 3): a flag belongs to its match's division's tournament, or to its table's when it names no match.
 */
export async function listOpenFlags(db: Db, tournamentId?: string): Promise<OpenFlag[]> {
  const playerA = alias(players, 'player_a');
  const playerB = alias(players, 'player_b');
  const matchTable = alias(tables, 'match_table');
  const rows = await db
    .select({
      id: issueFlags.id,
      kind: issueFlags.kind,
      refereeName: issueFlags.refereeName,
      tableId: issueFlags.tableId,
      tableLabel: tables.label,
      matchId: issueFlags.matchId,
      createdAt: issueFlags.createdAt,
      stage: matches.stage,
      round: matches.round,
      status: matches.status,
      divisionName: divisions.name,
      divisionPool: divisions.pool,
      playerA: playerA.name,
      playerB: playerB.name,
      nicknameA: playerA.nickname,
      nicknameB: playerB.nickname,
      matchTableId: matches.tableId,
      matchTableLabel: matchTable.label,
    })
    .from(issueFlags)
    .leftJoin(tables, eq(tables.id, issueFlags.tableId))
    .leftJoin(matches, eq(matches.id, issueFlags.matchId))
    .leftJoin(divisions, eq(divisions.id, matches.divisionId))
    .leftJoin(playerA, eq(playerA.id, matches.playerAId))
    .leftJoin(playerB, eq(playerB.id, matches.playerBId))
    .leftJoin(matchTable, eq(matchTable.id, matches.tableId))
    .where(
      tournamentId === undefined
        ? isNull(issueFlags.resolvedAt)
        : and(isNull(issueFlags.resolvedAt), sql`COALESCE(${divisions.tournamentId}, ${tables.tournamentId}) = ${tournamentId}`),
    )
    .orderBy(asc(issueFlags.createdAt), asc(issueFlags.id));
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    refereeName: r.refereeName,
    tableId: r.tableId,
    tableLabel: r.tableLabel,
    matchId: r.matchId,
    match: r.matchId && r.status
      ? {
          stage: r.stage!,
          round: r.round!,
          status: r.status,
          divisionName: r.divisionName === null ? null : poolDivisionName(r.divisionName, r.divisionPool ?? 'regular'),
          playerA: r.playerA,
          playerB: r.playerB,
          nicknameA: r.nicknameA,
          nicknameB: r.nicknameB,
          tableId: r.matchTableId,
          tableLabel: r.matchTableLabel,
        }
      : null,
    createdAt: r.createdAt.toISOString(),
  }));
}

export interface ResolvedFlag {
  id: string;
  /** False when the flag was already resolved: nothing was written, no event sent. */
  changed: boolean;
}

/**
 * The admin marks a flag resolved (TAB-006 item 2). Lock order as for a raise: the tournament's queue lock
 * first (found by an unlocked read of the flag's match, else its table, else the tournament), then the match
 * row if the match still exists, then the flag row, then the table refresh. One conditional update
 * (`resolved_at IS NULL`) decides between two admins at once, so exactly one writes the audit entry and sends
 * the event; the other gets `changed: false`. Unknown flag: 404. A lock not free in time: `MatchBusyError`.
 */
export async function resolveFlag(
  db: Db,
  flagId: string,
  actorWho: string,
  options: { lockTimeoutMs?: number } = {},
): Promise<ResolvedFlag> {
  const [flag] = await db
    .select({ matchId: issueFlags.matchId, tableId: issueFlags.tableId })
    .from(issueFlags)
    .where(eq(issueFlags.id, flagId))
    .limit(1);
  if (!flag) throw new AppError(404, ERROR_CODES.NOT_FOUND);
  const tournamentId = await tournamentOfFlag(db, flag.matchId, flag.tableId);
  const timeoutMs = Math.max(1, Math.floor(options.lockTimeoutMs ?? START_LOCK_TIMEOUT_MS));

  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('lock_timeout', ${`${timeoutMs}ms`}, true)`);
      await lockTableQueues(tx, tournamentId);
      if (flag.matchId) {
        await tx.select({ id: matches.id }).from(matches).where(eq(matches.id, flag.matchId)).for('update').limit(1);
      }
      const [done] = await tx
        .update(issueFlags)
        .set({ resolvedAt: new Date() })
        .where(and(eq(issueFlags.id, flagId), isNull(issueFlags.resolvedAt)))
        .returning();
      if (!done) {
        const [exists] = await tx.select({ id: issueFlags.id }).from(issueFlags).where(eq(issueFlags.id, flagId)).limit(1);
        if (!exists) throw new AppError(404, ERROR_CODES.NOT_FOUND);
        return { id: flagId, changed: false };
      }
      await auditService.record(tx as unknown as Db, {
        who: actorWho,
        tournamentId,
        what: 'flag.resolve',
        matchId: done.matchId ?? undefined,
        after: { flagId, kind: done.kind, tableId: done.tableId },
      });
      await emitFlagChanged(tx as unknown as Db, done.tableId, tournamentId);
      return { id: flagId, changed: true };
    });
  } catch (err) {
    if (isLockTimeout(err)) throw new MatchBusyError();
    throw err;
  }
}

/**
 * The tournament whose queue lock a flag change takes. Unlocked reads, only to choose the lock: the flag's match
 * (match -> division -> tournament), else its table, else the one tournament there is. Falls back to the
 * `current` tournament id `lockTableQueues` uses by default when no row exists.
 */
async function tournamentOfFlag(db: Db, matchId: string | null, tableId: string | null): Promise<string> {
  if (matchId) {
    const [m] = await db
      .select({ tournamentId: divisions.tournamentId })
      .from(matches)
      .innerJoin(divisions, eq(divisions.id, matches.divisionId))
      .where(eq(matches.id, matchId))
      .limit(1);
    if (m) return m.tournamentId;
  }
  if (tableId) {
    const [t] = await db.select({ tournamentId: tables.tournamentId }).from(tables).where(eq(tables.id, tableId)).limit(1);
    if (t) return t.tournamentId;
  }
  return await currentTournamentId(db);
}
