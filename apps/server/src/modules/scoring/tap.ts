import { and, asc, eq, isNotNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  addPoint,
  createMatchScoreState,
  currentServer,
  isMatchWon,
  isSetFinished,
  type BestOf,
  type MatchScoreState,
} from '@tournaments/rules';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import { events, type DbTransaction } from '../../lib/events.js';
import { deviceIdSchema } from './device-id.js';
import { liveMatchStates } from './live-schema.js';
import { MatchConflictError, matchVersionSchema, runMatchMutation } from './match-version.js';
import { games, matches } from './schema.js';
import { MatchBusyError, MATCH_LOCK_TTL_MS, START_LOCK_TIMEOUT_MS } from './start-match.js';

/** Body of `POST /matches/:id/tap` (SCO-005, LIV-003 AC1). The request id travels in the `x-request-id` header. */
export const tapBodySchema = z.object({
  version: matchVersionSchema,
  seq: z.number().int().min(1).max(2147483647),
  player: z.enum(['A', 'B']),
  deviceId: deviceIdSchema,
});
export type TapInput = z.infer<typeof tapBodySchema>;

/** The reply of an applied tap: only what the phone needs to redraw; no names, no device id. */
export interface TapResult {
  seq: number;
  version: number;
  currentSet: number;
  points: [number, number];
  sets: [number, number];
  server: 'A' | 'B';
  /** The current set reached a finished score: the phone asks "Finish this set?" (SCO-006). */
  setFinished: boolean;
  /** A player has the sets needed: the phone asks to finish the match (SCO-007). */
  matchWon: boolean;
}

function isTimeout(err: unknown): boolean {
  for (let e = err as { code?: string; cause?: unknown } | undefined, i = 0; e && i < 4; e = e.cause as typeof e, i++) {
    if (e.code === '55P03') return true;
  }
  return false;
}

/**
 * Applies one tap (SCO-005 AC3, LIV-001, LIV-003 AC1 to AC4) in one transaction with its score event.
 *
 * Locks: only the match row (`FOR UPDATE`), never the tournament queue lock or a division lock, so ten
 * referees never wait for each other; the table's event sequence row is written last, by `emit`
 * (order everywhere: queue lock, match row, table row).
 *
 * Checks, in this order, each a 409 with the current state: the match is `in_play` (INVALID_STATE);
 * this device holds the lock (MATCH_LOCKED; an expired lock still held by the same device is renewed,
 * another device must take over, SCO-004); the version equals the match's (STALE_VERSION; a tap does
 * NOT raise it, the sequence number orders taps); `seq` is the next one, `lastTapSeq + 1` (CONFLICT; an old
 * or repeated seq with a new request id lands here too); the rules accept the point (INVALID_STATE:
 * set finished or match won; confirming a set or the match is another endpoint). The point itself is decided by
 * `addPoint` in packages/rules; the server only loads and stores the state. A finished set is stored
 * when the referee confirms it (SCO-006 AC2), not here. No audit entry per tap: LIV-001 AC3 forbids
 * keeping points anywhere else, and an entry per point would be a point history.
 */
export async function applyTap(db: Db, matchId: string, input: TapInput, options: { now?: Date } = {}) {
  try {
    return await runMatchMutation<TapResult>(db, async (tx) => {
      await tx.execute(sql`SELECT set_config('lock_timeout', ${`${START_LOCK_TIMEOUT_MS}ms`}, true)`);
      const [m] = await tx.select().from(matches).where(eq(matches.id, matchId)).for('update').limit(1);
      if (!m) throw new AppError(404, ERROR_CODES.NOT_FOUND);
      const now = options.now ?? new Date();

      if (m.status !== 'in_play' || !m.tableId) throw new MatchConflictError(matchId, ERROR_CODES.INVALID_STATE);
      if (m.lockDeviceId !== input.deviceId) throw new MatchConflictError(matchId, ERROR_CODES.MATCH_LOCKED);
      if (m.version !== input.version) throw new MatchConflictError(matchId, ERROR_CODES.STALE_VERSION);
      if (m.bestOf !== 3 && m.bestOf !== 5 && m.bestOf !== 7) throw new MatchConflictError(matchId, ERROR_CODES.INVALID_STATE);

      const [live] = await tx.select().from(liveMatchStates).where(eq(liveMatchStates.matchId, matchId)).limit(1);
      if (!live) throw new MatchConflictError(matchId, ERROR_CODES.INVALID_STATE);
      if (input.seq !== live.lastTapSeq + 1) throw new MatchConflictError(matchId, ERROR_CODES.CONFLICT);

      const done = await tx
        .select({ pointsA: games.pointsA, pointsB: games.pointsB })
        .from(games)
        .where(and(eq(games.matchId, matchId), isNotNull(games.endedAt)))
        .orderBy(asc(games.index));
      const history = Array.isArray(live.undoHistory) ? (live.undoHistory as (1 | 2)[]) : [];
      const base = createMatchScoreState(m.bestOf as BestOf, live.firstServer === 'A' ? 1 : 2);
      const before: MatchScoreState = {
        ...base,
        sets: done.map((g) => ({ player1Points: g.pointsA, player2Points: g.pointsB })),
        player1CurrentPoints: live.pointsA,
        player2CurrentPoints: live.pointsB,
        setIndex: live.currentSet - 1,
        pointHistory: history,
      };

      let after: MatchScoreState;
      try {
        after = addPoint(before, input.player === 'A' ? 1 : 2);
      } catch {
        throw new MatchConflictError(matchId, ERROR_CODES.INVALID_STATE);
      }

      await tx
        .update(liveMatchStates)
        .set({
          pointsA: after.player1CurrentPoints,
          pointsB: after.player2CurrentPoints,
          lastTapSeq: input.seq,
          undoHistory: after.pointHistory ?? [],
          updatedAt: now,
        })
        .where(eq(liveMatchStates.matchId, matchId));
      // A tap keeps the lock alive (SCO-004 AC1); the version is not raised.
      await tx.update(matches).set({ lockExpiry: new Date(now.getTime() + MATCH_LOCK_TTL_MS) }).where(eq(matches.id, matchId));

      const wins = (s: MatchScoreState): [number, number] => [
        s.sets.filter((x) => x.player1Points > x.player2Points).length,
        s.sets.filter((x) => x.player2Points > x.player1Points).length,
      ];
      const server = currentServer(after) === 1 ? 'A' : 'B';
      const sets = wins(after);
      const points: [number, number] = [after.player1CurrentPoints, after.player2CurrentPoints];
      await events.emit(tx as DbTransaction, m.tableId, {
        kind: 'score',
        match: matchId,
        sets,
        points,
        server,
        setIndex: after.setIndex,
        timeoutEndsAt: live.timeoutEnd ? live.timeoutEnd.toISOString() : null,
      });

      return {
        seq: input.seq,
        version: m.version,
        currentSet: after.setIndex + 1,
        points,
        sets,
        server,
        setFinished: isSetFinished(points[0], points[1]),
        matchWon: isMatchWon(after) || false,
      };
    });
  } catch (err) {
    if (isTimeout(err)) throw new MatchBusyError();
    throw err;
  }
}
