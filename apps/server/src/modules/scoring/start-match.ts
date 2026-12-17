import { randomUUID } from 'node:crypto';
import { and, eq, ne, or, inArray, sql } from 'drizzle-orm';
import { createMatchScoreState, type BestOf } from '@tournaments/rules';
import { z } from 'zod';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import { events, type DbTransaction } from '../../lib/events.js';
import { auditService } from '../audit/service.js';
import { divisions } from '../divisions/schema.js';
import { tables } from '../tables/schema.js';
import { deviceIdSchema } from './device-id.js';
import { liveMatchStates } from './live-schema.js';
import {
  MatchConflictError,
  matchVersionSchema,
  readRefereeMatchState,
  runMatchMutation,
  updateMatchGuarded,
  type RefereeMatchState,
} from './match-version.js';
import { games, matches } from './schema.js';

/** The lock lasts 2 minutes without a tap from the locking device (SCO-004 AC1). */
export const MATCH_LOCK_TTL_MS = 2 * 60 * 1000;

/** Body of `POST /matches/:id/start` (SCO-003 AC1). The request id travels in the `x-request-id` header. */
export const startMatchBodySchema = z.object({
  version: matchVersionSchema,
  refereeName: z.string().trim().min(1).max(40),
  firstServer: z.enum(['A', 'B']),
  deviceId: deviceIdSchema,
});
export type StartMatchInput = z.infer<typeof startMatchBodySchema>;

/**
 * Starts a match for a referee device (SCO-003 AC1 to AC3).
 *
 * Who may be started: a `called` match, or a queued (`scheduled`) one that is on a table, in a division
 * that is started, with both players known. SCO-002 lists both and TAB-005 only says the head of a queue
 * becomes `called`; it does not forbid starting a queued match (RUL-013 swaps a blocked head). Refused
 * with 409 INVALID_STATE: no table, a table out of service, a table that already has a match in play, a
 * player who is in play in another match (RUL-012 AC3), a finished or cancelled match, an unstarted division.
 * An already live match is 409 MATCH_ALREADY_LIVE, whatever the version (the lock is checked first, then
 * the version). Every refusal carries the current referee-safe state (match-version.ts).
 */
export async function startMatch(
  db: Db,
  matchId: string,
  input: StartMatchInput,
  options: { now?: Date } = {},
) {
  const now = options.now ?? new Date();
  const result = await runMatchMutation(db, async (tx) => {
    // Lock order: 1. the start-match advisory lock (serialises every start, so the player and table
    // checks below cannot interleave with another start), 2. the match row. Read only after both.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('start-match'))`);
    const [m] = await tx.select().from(matches).where(eq(matches.id, matchId)).for('update').limit(1);
    if (!m) throw new AppError(404, ERROR_CODES.NOT_FOUND);

    if (m.status === 'in_play') throw new MatchConflictError(matchId, ERROR_CODES.MATCH_ALREADY_LIVE);
    if (m.version !== input.version) throw new MatchConflictError(matchId, ERROR_CODES.STALE_VERSION);
    if (!['called', 'scheduled'].includes(m.status) || !m.tableId || !m.playerAId || !m.playerBId) {
      throw new MatchConflictError(matchId, ERROR_CODES.INVALID_STATE);
    }
    if (m.bestOf !== 3 && m.bestOf !== 5 && m.bestOf !== 7) {
      throw new MatchConflictError(matchId, ERROR_CODES.INVALID_STATE);
    }

    const [div] = await tx.select({ stage: divisions.stage }).from(divisions).where(eq(divisions.id, m.divisionId)).limit(1);
    const [tbl] = await tx.select({ status: tables.status }).from(tables).where(eq(tables.id, m.tableId)).limit(1);
    if (!div || !['group_stage', 'playoffs'].includes(div.stage) || !tbl || tbl.status === 'out_of_service') {
      throw new MatchConflictError(matchId, ERROR_CODES.INVALID_STATE);
    }

    const [busy] = await tx
      .select({ id: matches.id })
      .from(matches)
      .where(
        and(
          eq(matches.status, 'in_play'),
          ne(matches.id, matchId),
          or(
            eq(matches.tableId, m.tableId),
            inArray(matches.playerAId, [m.playerAId, m.playerBId]),
            inArray(matches.playerBId, [m.playerAId, m.playerBId]),
          ),
        ),
      )
      .limit(1);
    if (busy) throw new MatchConflictError(matchId, ERROR_CODES.INVALID_STATE);

    // The format was stamped on the match from its division when it was created (DIV-010 AC3);
    // the initial state (first set, 0:0, first server) comes from the rules package.
    const initial = createMatchScoreState(m.bestOf as BestOf, input.firstServer === 'A' ? 1 : 2);

    // The one atomic update: lock device, expiry, status, referee name and version together.
    const updated = await updateMatchGuarded(tx, matchId, input.version, {
      status: 'in_play',
      refereeName: input.refereeName,
      lockDeviceId: input.deviceId,
      lockExpiry: new Date(now.getTime() + MATCH_LOCK_TTL_MS),
    });

    await tx
      .insert(liveMatchStates)
      .values({
        matchId,
        currentSet: initial.setIndex + 1,
        pointsA: initial.player1CurrentPoints,
        pointsB: initial.player2CurrentPoints,
        firstServer: input.firstServer,
        timeoutEnd: null,
        lastTapSeq: 0,
        undoHistory: null,
      })
      .onConflictDoUpdate({
        target: liveMatchStates.matchId,
        set: {
          currentSet: 1, pointsA: 0, pointsB: 0, firstServer: input.firstServer,
          timeoutEnd: null, lastTapSeq: 0, undoHistory: null, updatedAt: now,
        },
      });

    // The server stamps the first set's start (docs/04-live-system.md "Timers").
    const [first] = await tx.select({ id: games.id }).from(games).where(and(eq(games.matchId, matchId), eq(games.index, 1))).limit(1);
    if (first) {
      await tx.update(games).set({ pointsA: 0, pointsB: 0, startedAt: now, endedAt: null, updatedAt: now }).where(eq(games.id, first.id));
    } else {
      await tx.insert(games).values({ id: randomUUID(), matchId, index: 1, startedAt: now });
    }

    await tx.update(tables).set({ status: 'in_play' }).where(eq(tables.id, m.tableId));

    // One event on the table's channel with the next seq, in this transaction (LIV-001).
    await events.emit(tx as DbTransaction, m.tableId, { kind: 'refresh', what: 'match' });

    // ADM-005 AC1: "referee" with the typed name and the device id. Admin-only; never in logs or in the reply.
    await auditService.record(tx as unknown as Db, {
      who: `referee: ${input.refereeName} (${input.deviceId})`,
      what: 'match.start',
      matchId,
      before: { status: m.status, version: m.version },
      after: { status: 'in_play', version: updated.version, firstServer: input.firstServer },
    });

    return updated.id;
  });

  if (!result.ok) return result;
  // The reply holds the referee-safe state only: no referee name, no device id (it is stored by the idempotency table).
  const match = (await readRefereeMatchState(db, matchId)) as RefereeMatchState;
  return { ok: true as const, value: { match } };
}
