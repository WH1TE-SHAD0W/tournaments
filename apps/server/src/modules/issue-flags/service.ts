import { and, asc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import { auditService } from '../audit/service.js';
import { divisions } from '../divisions/schema.js';
import { emitRefresh } from '../live/service.js';
import { createRateLimitService } from '../rate-limit/service.js';
import { issueFlags, matches } from '../scoring/schema.js';
import { tables } from '../tables/schema.js';

/** The fixed list of kinds (SCO-010 item 3): there is no free text. Stored as text. */
export const ISSUE_FLAG_KINDS = ['injury', 'dispute', 'table_problem'] as const;
export type IssueFlagKind = (typeof ISSUE_FLAG_KINDS)[number];

/** Body of the referee's flag request. The request id travels in the `x-request-id` header. */
export const raiseFlagBodySchema = z.object({
  kind: z.enum(ISSUE_FLAG_KINDS),
  /** The typed referee name, like the one saved on a started match. */
  refereeName: z.string().trim().min(1).max(40),
  /** Optional: when sent it must be the table the match is on. */
  tableId: z.string().min(1).max(64).optional(),
});
export type RaiseFlagInput = z.infer<typeof raiseFlagBodySchema>;

/** One phone (device id, else IP) may raise 10 flags in 10 minutes; one match 3 in 10 minutes. */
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

/** What the admin gets: the open flags, oldest first, with the referee's name (TAB-006 item 2). */
export interface OpenFlag {
  id: string;
  kind: IssueFlagKind;
  refereeName: string;
  tableId: string | null;
  tableLabel: string | null;
  matchId: string | null;
  createdAt: string;
}

/**
 * A referee flags an issue on a match (SCO-010 items 3 and 4).
 *
 * Checks: the match exists (404), a sent `tableId` is the match's table (409 INVALID_STATE, field
 * `tableId`), a rate limit per phone and per match (429 RATE_LIMITED). Lock order: the match row, then
 * its table row (shared locks), the same order as a match that ends, so a flag raised while the match
 * ends cannot deadlock with it; the queue lock is not needed (no queue changes). A second open flag of
 * the same kind on the same match writes nothing and returns the first.
 *
 * Where the referee's name is stored: `issue_flags.referee_name` only (plus `matches.referee_name` that
 * the start of the match already wrote). It is NOT in the audit entry (who is `referee`), not in the
 * live event, and not in the answer, so neither the stored idempotent reply nor the audit log holds it.
 * Delete-a-player clean-up does not need to touch it; a referee has no record.
 */
export async function raiseFlag(
  db: Db,
  matchId: string,
  input: RaiseFlagInput,
  phoneKey: string,
): Promise<RaisedFlag> {
  const phone = await limiter.hit(db, `issue-flag:phone:${phoneKey}`, FLAG_LIMIT_PER_PHONE, FLAG_LIMIT_WINDOW_MS);
  const perMatch = await limiter.hit(db, `issue-flag:match:${matchId}`, FLAG_LIMIT_PER_MATCH, FLAG_LIMIT_WINDOW_MS);
  if (!phone.allowed || !perMatch.allowed) throw new AppError(429, ERROR_CODES.RATE_LIMITED);

  return await db.transaction(async (tx) => {
    const [match] = await tx.select().from(matches).where(eq(matches.id, matchId)).for('share').limit(1);
    if (!match) throw new AppError(404, ERROR_CODES.NOT_FOUND);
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
      who: 'referee',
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

/** The open flags for the control room: unresolved, oldest first. */
export async function listOpenFlags(db: Db): Promise<OpenFlag[]> {
  const rows = await db
    .select({
      id: issueFlags.id,
      kind: issueFlags.kind,
      refereeName: issueFlags.refereeName,
      tableId: issueFlags.tableId,
      tableLabel: tables.label,
      matchId: issueFlags.matchId,
      createdAt: issueFlags.createdAt,
    })
    .from(issueFlags)
    .leftJoin(tables, eq(tables.id, issueFlags.tableId))
    .where(isNull(issueFlags.resolvedAt))
    .orderBy(asc(issueFlags.createdAt), asc(issueFlags.id));
  return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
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
