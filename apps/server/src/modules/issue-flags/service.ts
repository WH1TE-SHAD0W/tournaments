import { alias } from 'drizzle-orm/pg-core';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import { auditService } from '../audit/service.js';
import { divisions } from '../divisions/schema.js';
import { emitRefresh } from '../live/service.js';
import { players } from '../registration/schema.js';
import { createRateLimitService } from '../rate-limit/service.js';
import { deviceIdSchema } from '../scoring/device-id.js';
import { issueFlags, matches } from '../scoring/schema.js';
import { tables } from '../tables/schema.js';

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

/** One phone (device id) may raise 10 flags in 10 minutes; one match 3 in 10 minutes. */
export const FLAG_LIMIT_PER_PHONE = 10;
export const FLAG_LIMIT_PER_MATCH = 3;
export const FLAG_LIMIT_WINDOW_MS = 10 * 60 * 1000;

const limiter = createRateLimitService();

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

/** What the admin gets for one open flag (TAB-006 item 2). The match is given in a usable form: names and division. */
export interface OpenFlag {
  id: string;
  kind: IssueFlagKind;
  refereeName: string;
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
  } | null;
  createdAt: string;
}

/**
 * A referee flags an issue on a match (SCO-010 items 3 and 4).
 *
 * Checks: the match exists (404); its status is one the referee still sees (scheduled, called, in play), else
 * 409 INVALID_STATE (field `matchId`); a sent `tableId` is the match's table (409, field `tableId`); a rate
 * limit per phone and per match (429 RATE_LIMITED). Lock order: the match row (`FOR SHARE`), then its table
 * row (shared), the same order as the other mutations (match, then table); the queue lock is not needed (no
 * queue changes) and the flag never waits for one, so it cannot close a cycle with a match that ends. A
 * second open flag of the same kind on the same match writes nothing and returns the first.
 *
 * Audit (ADM-005): `who` is "referee" with the typed name and the device id, as for start, tap, undo and
 * confirm; the entry holds the match id and the flag id, the kind and the table, never a note. The name is
 * stored on the flag itself (`issue_flags.referee_name`) and shown to the admin only.
 */
export async function raiseFlag(db: Db, matchId: string, input: RaiseFlagInput): Promise<RaisedFlag> {
  const phone = await limiter.hit(db, `issue-flag:phone:${input.deviceId}`, FLAG_LIMIT_PER_PHONE, FLAG_LIMIT_WINDOW_MS);
  const perMatch = await limiter.hit(db, `issue-flag:match:${matchId}`, FLAG_LIMIT_PER_MATCH, FLAG_LIMIT_WINDOW_MS);
  if (!phone.allowed || !perMatch.allowed) throw new AppError(429, ERROR_CODES.RATE_LIMITED);

  return await db.transaction(async (tx) => {
    const [match] = await tx.select().from(matches).where(eq(matches.id, matchId)).for('share').limit(1);
    if (!match) throw new AppError(404, ERROR_CODES.NOT_FOUND);
    if (!(FLAGGABLE_MATCH_STATUSES as readonly string[]).includes(match.status)) {
      throw new AppError(409, ERROR_CODES.INVALID_STATE, 'matchId');
    }
    if (input.tableId !== undefined && input.tableId !== match.tableId) {
      throw new AppError(409, ERROR_CODES.INVALID_STATE, 'tableId');
    }
    if (match.tableId) await tx.select({ id: tables.id }).from(tables).where(eq(tables.id, match.tableId)).for('share');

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
    await emitFlagChanged(tx as unknown as Db, match.tableId, match.divisionId);
    return { id: flag.id, kind: flag.kind, matchId, tableId: flag.tableId, createdAt: flag.createdAt.toISOString(), alreadyOpen: false };
  });
}

/** A `table` refresh on the match's table (the control room refetches); no name travels in it. */
async function emitFlagChanged(tx: Db, tableId: string | null, divisionId: string | null): Promise<void> {
  if (tableId) {
    await emitRefresh(tx as never, tableId, 'table');
    return;
  }
  if (!divisionId) return;
  const [d] = await tx.select({ tournamentId: divisions.tournamentId }).from(divisions).where(eq(divisions.id, divisionId)).limit(1);
  if (d) await emitRefresh(tx as never, { tournamentId: d.tournamentId }, 'table');
}

/**
 * The open flags for the control room: unresolved, oldest first. Every join is a left join, so a flag whose
 * match or table was deleted (set null by the foreign key) still lists, with nulls where the row is gone.
 */
export async function listOpenFlags(db: Db): Promise<OpenFlag[]> {
  const playerA = alias(players, 'player_a');
  const playerB = alias(players, 'player_b');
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
      playerA: playerA.name,
      playerB: playerB.name,
    })
    .from(issueFlags)
    .leftJoin(tables, eq(tables.id, issueFlags.tableId))
    .leftJoin(matches, eq(matches.id, issueFlags.matchId))
    .leftJoin(divisions, eq(divisions.id, matches.divisionId))
    .leftJoin(playerA, eq(playerA.id, matches.playerAId))
    .leftJoin(playerB, eq(playerB.id, matches.playerBId))
    .where(isNull(issueFlags.resolvedAt))
    .orderBy(asc(issueFlags.createdAt), asc(issueFlags.id));
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    refereeName: r.refereeName,
    tableId: r.tableId,
    tableLabel: r.tableLabel,
    matchId: r.matchId,
    match: r.matchId && r.status
      ? { stage: r.stage!, round: r.round!, status: r.status, divisionName: r.divisionName, playerA: r.playerA, playerB: r.playerB }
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
 * The admin marks a flag resolved (TAB-006 item 2). Idempotent and safe for two admins at once: one
 * conditional update (`resolved_at IS NULL`) decides, so exactly one of them writes the audit entry and
 * sends the event; the other gets `changed: false`. Unknown flag: 404.
 */
export async function resolveFlag(db: Db, flagId: string, actorWho: string): Promise<ResolvedFlag> {
  return await db.transaction(async (tx) => {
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
      what: 'flag.resolve',
      matchId: done.matchId ?? undefined,
      after: { flagId, kind: done.kind, tableId: done.tableId },
    });
    let divisionId: string | null = null;
    if (done.matchId) {
      const [m] = await tx.select({ divisionId: matches.divisionId }).from(matches).where(eq(matches.id, done.matchId)).limit(1);
      divisionId = m?.divisionId ?? null;
    }
    await emitFlagChanged(tx as unknown as Db, done.tableId, divisionId);
    return { id: flagId, changed: true };
  });
}
