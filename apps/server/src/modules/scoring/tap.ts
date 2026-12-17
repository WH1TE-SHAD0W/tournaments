import { sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  addPoint,
  currentServer,
  confirmSet,
  isMatchWon,
  isSetFinished,
  type MatchScoreState,
} from '@tournaments/rules';
import type { Db } from '../../lib/db.js';
import { ERROR_CODES } from '../../lib/errors.js';
import { events, type DbTransaction } from '../../lib/events.js';
import { deviceIdSchema } from './device-id.js';
import { MatchConflictError, matchVersionSchema, runMatchMutation, runStoredMatchMutation, type StoredReplyScope } from './match-version.js';
import { MatchBusyError } from './lock-constants.js';
import { isLockTimeout, loadLiveMatch, lockExpirySql } from './live-guard.js';
import { setHistoryOf } from './undo-history.js';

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

/**
 * Applies one tap (SCO-005 AC3, LIV-001, LIV-003 AC1 to AC4) in one transaction with its score event.
 *
 * Locks: the match row and its live row (`FOR UPDATE OF m, l`, see `loadLiveMatch`), never the tournament queue lock or a division lock, so ten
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
export async function applyTap(db: Db, matchId: string, input: TapInput, options: { now?: Date; stored?: StoredReplyScope } = {}) {
  // With `stored` (the route) the reply commits with the tap (LIV-003 AC3, #362); without it (direct callers) it is not stored.
  const mutate = async (tx: DbTransaction): Promise<{ tap: TapResult }> => {
    const { m, before, tableId } = await loadLiveMatch(tx, matchId, input);
    const now = options.now ?? new Date();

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
               last_tap_seq = ${input.seq}, undo_history = ${JSON.stringify({ pointHistory: after.pointHistory ?? [], setPointHistory: setHistoryOf(before) })}::jsonb,
               updated_at = ${now.toISOString()}::timestamptz
         where match_id = ${matchId})
      update matches set lock_expiry = ${lockExpirySql()}
       where id = ${matchId}`);

    const wins = (s: MatchScoreState): [number, number] => [
      s.sets.filter((x) => x.player1Points > x.player2Points).length,
      s.sets.filter((x) => x.player2Points > x.player1Points).length,
    ];
    const server = currentServer(after) === 1 ? 'A' : 'B';
    const sets = wins(after);
    const points: [number, number] = [after.player1CurrentPoints, after.player2CurrentPoints];
    await events.emit(tx as DbTransaction, tableId, {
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
    // The body of the HTTP answer: a repeat of the request id replays exactly these bytes (PLT-001 AC2).
    return {
      tap: {
        seq: input.seq,
        version: m.version,
        currentSet: after.setIndex + 1,
        points,
        sets,
        server,
        setFinished,
        matchWon,
      },
    };
  };
  try {
    return options.stored ? await runStoredMatchMutation(db, options.stored, mutate) : await runMatchMutation(db, mutate);
  } catch (err) {
    if (isLockTimeout(err)) throw new MatchBusyError();
    throw err;
  }
}
