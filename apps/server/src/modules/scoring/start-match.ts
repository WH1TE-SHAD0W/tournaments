import { lockExpirySql } from './live-guard.js';
import { randomUUID } from 'node:crypto';
import { and, eq, inArray, ne, or, sql } from 'drizzle-orm';
import { createMatchScoreState, type BestOf } from '@tournaments/rules';
import { z } from 'zod';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import { events, type DbTransaction } from '../../lib/events.js';
import { auditService } from '../audit/service.js';
import { divisions } from '../divisions/schema.js';
import { tables } from '../tables/schema.js';
import { lockTableQueues, refillTableQueues } from '../tables/service.js';
import { deviceIdSchema } from './device-id.js';
import { liveMatchStates } from './live-schema.js';
import {
  MatchConflictError,
  matchVersionSchema,
  nextMatchVersion,
  readRefereeMatchStateIn,
  runMatchMutation,
  updateMatchGuarded,
} from './match-version.js';
import { findInPlayConflict } from './play-conflicts.js';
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

/** How long a start waits for the queue lock before it gives up with a retryable error. */
export const START_LOCK_TIMEOUT_MS = 3000;

/** 503 SERVER_BUSY: the locks were not free in time (Postgres 55P03). Nothing was changed; the phone may retry. */
export class MatchBusyError extends AppError {
  constructor() {
    super(503, ERROR_CODES.SERVER_BUSY);
    this.name = 'MatchBusyError';
  }
}

function isLockTimeout(err: unknown): boolean {
  for (let e = err as { code?: string; cause?: unknown } | undefined, i = 0; e && i < 4; e = e.cause as typeof e, i++) {
    if (e.code === '55P03') return true;
  }
  return false;
}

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
 *
 * If the started match is not the table's `called` head, the head goes back to `scheduled` (its table is
 * busy, so its no-show timer must not run). The same for a match of either player that is called at another
 * table (the player is busy now; that table gets a `match` event). The started match leaves its queue place; the rest keeps its
 * positions, and the queues are refilled in the same transaction (TAB-003 AC1).
 *
 * Throws `MatchBusyError` when the locks cannot be taken within `lockTimeoutMs`; nothing was changed.
 */
export async function startMatch(
  db: Db,
  matchId: string,
  input: StartMatchInput,
  options: { now?: Date; lockTimeoutMs?: number } = {},
) {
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
    return await runMatchMutation(db, async (tx) => {
      await tx.execute(sql`SELECT set_config('lock_timeout', ${`${timeoutMs}ms`}, true)`);
      // Lock order (same as modules/tables, see lockTableQueues): 1. the tournament's queue lock, taken
      // before any table row is touched (an admin marking a table out of service takes it too, so the two
      // cannot overwrite each other); 2. the match row. Only then read anything and decide. The queue lock
      // also serialises all starts, so the player and table checks cannot interleave with another start.
      await lockTableQueues(tx, scope.tournamentId);
      const now = options.now ?? new Date();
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
      if (await findInPlayConflict(tx, m)) throw new MatchConflictError(matchId, ERROR_CODES.INVALID_STATE);

      // The format was stamped on the match from its division when it was created (DIV-010 AC3);
      // the initial state (first set, 0:0, first server) comes from the rules package.
      const initial = createMatchScoreState(m.bestOf as BestOf, input.firstServer === 'A' ? 1 : 2);

      // Old scores of a restarted match go into the audit entry, then its sets are cleared.
      const oldGames = await tx.select().from(games).where(eq(games.matchId, matchId));
      const [oldLive] = await tx.select().from(liveMatchStates).where(eq(liveMatchStates.matchId, matchId)).limit(1);
      await tx.delete(games).where(eq(games.matchId, matchId));

      // The one atomic update: lock device, expiry, status, referee name and version together.
      const updated = await updateMatchGuarded(tx, matchId, input.version, {
        status: 'in_play',
        refereeName: input.refereeName,
        lockDeviceId: input.deviceId,
        lockExpiry: lockExpirySql(),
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
      await tx.insert(games).values({ id: randomUUID(), matchId, index: 1, startedAt: now });

      await tx.update(tables).set({ status: 'in_play' }).where(eq(tables.id, m.tableId));

      // Take back every other call that this start makes pointless: the called head of this table (its table is
      // busy) and a match of either player that is called at another table (the player is busy now). Back to
      // `scheduled`, so its no-show timer stops; version raised, audited.
      const heads = await tx
        .select({ id: matches.id, version: matches.version, tableId: matches.tableId })
        .from(matches)
        .where(
          and(
            eq(matches.status, 'called'),
            ne(matches.id, matchId),
            or(
              eq(matches.tableId, m.tableId),
              inArray(matches.playerAId, [m.playerAId, m.playerBId]),
              inArray(matches.playerBId, [m.playerAId, m.playerBId]),
            ),
          ),
        );
      const otherTables = new Set<string>();
      for (const h of heads) {
        if (h.tableId && h.tableId !== m.tableId) otherTables.add(h.tableId);
        const [back] = await tx
          .update(matches)
          .set({ status: 'scheduled', version: nextMatchVersion, updatedAt: now })
          .where(eq(matches.id, h.id))
          .returning({ version: matches.version });
        await auditService.record(tx as unknown as Db, {
          who: 'system',
          what: 'match.uncall',
          matchId: h.id,
          before: { status: 'called', version: h.version },
          after: { status: 'scheduled', version: back.version },
        });
      }

      // The started match left its queue place: refill the queues now (TAB-003 AC1; audited as `system`).
      // The started table gets `match` (a match started) and `queue` (its queue changed), LIV-002 AC2, AC3;
      // the refill already sends `queue` for every table it dealt into, so the started table gets a manual
      // `queue` only when the refill did not touch it. Other touched tables get the refill's `queue`.
      await events.emit(tx as DbTransaction, m.tableId, { kind: 'refresh', what: 'match' });
      const refill = await refillTableQueues(tx as DbTransaction, { tournamentId: scope.tournamentId });
      if (!refill.affectedTableIds.includes(m.tableId)) {
        await events.emit(tx as DbTransaction, m.tableId, { kind: 'refresh', what: 'queue' });
      }
      // A call taken back at another table changes what that table shows: `match` for each such table (sorted,
      // so concurrent starts take the table rows in one order).
      for (const t of [...otherTables].sort()) {
        await events.emit(tx as DbTransaction, t, { kind: 'refresh', what: 'match' });
      }

      // ADM-005 AC1: "referee" with the typed name and the device id. Admin-only; never in logs or in the reply.
      await auditService.record(tx as unknown as Db, {
        who: `referee: ${input.refereeName} (${input.deviceId})`,
        what: 'match.start',
        matchId,
        before: {
          status: m.status,
          version: m.version,
          games: oldGames.map((g) => ({ index: g.index, pointsA: g.pointsA, pointsB: g.pointsB })),
          live: oldLive ? { currentSet: oldLive.currentSet, pointsA: oldLive.pointsA, pointsB: oldLive.pointsB } : null,
        },
        after: { status: 'in_play', version: updated.version, firstServer: input.firstServer },
      });

      // The reply holds the referee-safe state only: no referee name, no device id (the idempotency table stores it).
      const match = await readRefereeMatchStateIn(tx as unknown as Db, matchId);
      if (!match) throw new AppError(404, ERROR_CODES.NOT_FOUND);
      return { match };
    });
  } catch (err) {
    if (isLockTimeout(err)) throw new MatchBusyError();
    throw err;
  }
}
