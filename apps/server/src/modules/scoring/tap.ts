import { and, asc, eq, isNotNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  addPoint,
  createMatchScoreState,
  currentServer,
  confirmSet,
  isMatchWon,
  isSetFinished,
  type BestOf,
  type MatchScoreState,
} from '@tournaments/rules';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import { events, type DbTransaction } from '../../lib/events.js';
import { deviceIdSchema } from './device-id.js';
import { games } from './schema.js';
import { MatchConflictError, matchVersionSchema, runMatchMutation } from './match-version.js';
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

interface TapRow {
  status: string;
  table_id: string | null;
  lock_device_id: string | null;
  version: number;
  best_of: number;
  current_set: number;
  points_a: number;
  points_b: number;
  first_server: 'A' | 'B';
  /** A raw `tx.execute` returns timestamps as strings, not Date objects. */
  timeout_end: string | null;
  last_tap_seq: number;
  undo_history: unknown;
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
 * Locks: the match row and its live row (`FOR UPDATE OF m, l`), never the tournament queue lock or a division lock, so ten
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
      // One round trip reads everything: the match row and its live row, both locked (`FOR UPDATE OF m, l`:
      // the only locks a tap takes) and the finished sets. The live row MUST be locked too: a joined row
      // that is not locked is read from the statement's old snapshot, so a second writer that waited for
      // the match row would still see the previous `last_tap_seq` and apply the same tap again.
      const read = await tx.execute(sql`
        select m.status, m.table_id, m.lock_device_id, m.version, m.best_of,
               l.current_set, l.points_a, l.points_b, l.first_server, l.timeout_end,
               l.last_tap_seq, l.undo_history
        from matches m join live_match_states l on l.match_id = m.id
        where m.id = ${matchId} for update of m, l`);
      const m = read.rows[0] as unknown as TapRow | undefined;
      if (!m) {
        // No row: unknown match (404) or a match without a live row, i.e. not started (409).
        const known = await tx.execute(sql`select 1 from matches where id = ${matchId}`);
        if (known.rows.length === 0) throw new AppError(404, ERROR_CODES.NOT_FOUND);
        throw new MatchConflictError(matchId, ERROR_CODES.INVALID_STATE);
      }
      const now = options.now ?? new Date();

      if (m.status !== 'in_play' || !m.table_id) throw new MatchConflictError(matchId, ERROR_CODES.INVALID_STATE);
      if (m.lock_device_id !== input.deviceId) throw new MatchConflictError(matchId, ERROR_CODES.MATCH_LOCKED);
      if (m.version !== input.version) throw new MatchConflictError(matchId, ERROR_CODES.STALE_VERSION);
      if (m.best_of !== 3 && m.best_of !== 5 && m.best_of !== 7) throw new MatchConflictError(matchId, ERROR_CODES.INVALID_STATE);
      if (input.seq !== m.last_tap_seq + 1) throw new MatchConflictError(matchId, ERROR_CODES.CONFLICT);

      // The finished sets are read in a second statement, after the locks above are held, so they cannot be stale.
      const done = await tx
        .select({ a: games.pointsA, b: games.pointsB })
        .from(games)
        .where(and(eq(games.matchId, matchId), isNotNull(games.endedAt)))
        .orderBy(asc(games.index));
      const history = Array.isArray(m.undo_history) ? (m.undo_history as (1 | 2)[]) : [];
      const base = createMatchScoreState(m.best_of as BestOf, m.first_server === 'A' ? 1 : 2);
      const before: MatchScoreState = {
        ...base,
        sets: done.map((g) => ({ player1Points: g.a, player2Points: g.b })),
        player1CurrentPoints: m.points_a,
        player2CurrentPoints: m.points_b,
        setIndex: m.current_set - 1,
        pointHistory: history,
      };

      let after: MatchScoreState;
      try {
        after = addPoint(before, input.player === 'A' ? 1 : 2);
      } catch {
        throw new MatchConflictError(matchId, ERROR_CODES.INVALID_STATE);
      }

      // One statement: the live row and the lock expiry (a tap keeps the lock alive, SCO-004 AC1). The version
      // is not raised.
      await tx.execute(sql`
        with l as (
          update live_match_states
             set points_a = ${after.player1CurrentPoints}, points_b = ${after.player2CurrentPoints},
                 last_tap_seq = ${input.seq}, undo_history = ${JSON.stringify(after.pointHistory ?? [])}::jsonb,
                 updated_at = ${now.toISOString()}::timestamptz
           where match_id = ${matchId})
        update matches set lock_expiry = ${new Date(now.getTime() + MATCH_LOCK_TTL_MS).toISOString()}::timestamptz
         where id = ${matchId}`);

      const wins = (s: MatchScoreState): [number, number] => [
        s.sets.filter((x) => x.player1Points > x.player2Points).length,
        s.sets.filter((x) => x.player2Points > x.player1Points).length,
      ];
      const server = currentServer(after) === 1 ? 'A' : 'B';
      const sets = wins(after);
      const points: [number, number] = [after.player1CurrentPoints, after.player2CurrentPoints];
      await events.emit(tx as DbTransaction, m.table_id, {
        kind: 'score',
        match: matchId,
        sets,
        points,
        server,
        setIndex: after.setIndex,
        timeoutEndsAt: m.timeout_end ? new Date(m.timeout_end).toISOString() : null,
      });

      // The set is finished: would confirming it win the match? The rules decide (confirmSet, isMatchWon).
      const setFinished = isSetFinished(points[0], points[1]);
      const matchWon = setFinished && isMatchWon(confirmSet(after));
      return {
        seq: input.seq,
        version: m.version,
        currentSet: after.setIndex + 1,
        points,
        sets,
        server,
        setFinished,
        matchWon,
      };
    });
  } catch (err) {
    if (isTimeout(err)) throw new MatchBusyError();
    throw err;
  }
}
