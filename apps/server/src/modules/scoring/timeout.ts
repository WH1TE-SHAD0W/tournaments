import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { currentServer, type MatchScoreState } from '@tournaments/rules';
import type { Db } from '../../lib/db.js';
import { ERROR_CODES } from '../../lib/errors.js';
import { events, type DbTransaction } from '../../lib/events.js';
import { auditService } from '../audit/service.js';
import { deviceIdSchema } from './device-id.js';
import { isLockTimeout, loadLiveMatch, lockExpirySql } from './live-guard.js';
import { liveMatchStates } from './live-schema.js';
import { MatchBusyError } from './lock-constants.js';
import { MatchConflictError, matchVersionSchema, runMatchMutation, runStoredMatchMutation, type StoredReplyScope } from './match-version.js';
import { matches } from './schema.js';

/** The countdown of a timeout (SCO-009 AC1, Product Spec §7.1): one minute from its start. */
export const TIMEOUT_DURATION_MS = 60_000;

/** Body of `POST /matches/:id/timeout/start` and `/timeout/cancel` (SCO-009, PLT-001 AC1). Same shape as an undo. */
export const timeoutBodySchema = z.object({
  version: matchVersionSchema,
  seq: z.number().int().min(1).max(2147483647),
  deviceId: deviceIdSchema,
});
export type TimeoutInput = z.infer<typeof timeoutBodySchema>;

export type TimeoutAction = 'start' | 'cancel';

/** The reply: the sequence number and the end time of the countdown (null once cancelled). No names, no device id. */
export interface TimeoutReply {
  seq: number;
  timeoutEndsAt: string | null;
}

/**
 * Starts or cancels the one-minute timeout of a match (SCO-009 AC2 and AC3, LIV-001, PLT-001).
 *
 * Locks, guards and order: the same as a tap (`loadLiveMatch`), so the device must hold the lock, the version must be
 * the match's and `seq` must be the next one; a timeout is a live action and takes its sequence number like a tap.
 * Refusals are 409 with the state and change nothing: a start while a countdown still runs, and a cancel when no
 * countdown is set (both INVALID_STATE). An expired countdown that was never cancelled is no longer running, so a
 * new start is allowed and a cancel clears it.
 *
 * The end time is `now + 60 s` from the SERVER's clock (`options.now`, default: the current time), and it is stored
 * only in the live row (`live_match_states.timeout_end`); the score event carries it to the table's channel. A start or
 * a cancel renews the lock like a tap, does not raise the version, and writes one audit entry (`timeout.start` or
 * `timeout.cancel`, with the match id; a timeout is not a point, so the tap's no-audit rule does not apply).
 */
export async function applyTimeout(
  db: Db,
  matchId: string,
  action: TimeoutAction,
  input: TimeoutInput,
  options: { now?: Date; stored?: StoredReplyScope } = {},
) {
  // The reply commits with the change when the route passes its stored-reply scope (PLT-001 AC2, #362 pattern).
  const mutate = async (tx: DbTransaction): Promise<{ timeout: TimeoutReply }> => {
    const { m, before, tableId } = await loadLiveMatch(tx, matchId, input);
    const now = options.now ?? new Date();
    const previous = m.timeout_end === null ? null : new Date(m.timeout_end);
    const running = previous !== null && previous.getTime() > now.getTime();

    let timeoutEnd: Date | null;
    if (action === 'start') {
      if (running) throw new MatchConflictError(matchId, ERROR_CODES.INVALID_STATE);
      timeoutEnd = new Date(now.getTime() + TIMEOUT_DURATION_MS);
    } else {
      if (previous === null) throw new MatchConflictError(matchId, ERROR_CODES.INVALID_STATE);
      timeoutEnd = null;
    }

    await tx
      .update(liveMatchStates)
      .set({ timeoutEnd, lastTapSeq: input.seq, updatedAt: now })
      .where(eq(liveMatchStates.matchId, matchId));
    await tx.update(matches).set({ lockExpiry: lockExpirySql() }).where(eq(matches.id, matchId));

    const wins = (s: MatchScoreState): [number, number] => [
      s.sets.filter((x) => x.player1Points > x.player2Points).length,
      s.sets.filter((x) => x.player2Points > x.player1Points).length,
    ];
    const points: [number, number] = [before.player1CurrentPoints, before.player2CurrentPoints];
    const timeoutEndsAt = timeoutEnd ? timeoutEnd.toISOString() : null;
    await events.emit(tx as DbTransaction, tableId, {
      kind: 'score',
      match: matchId,
      sets: wins(before),
      points,
      server: currentServer(before) === 1 ? 'A' : 'B',
      setIndex: before.setIndex,
      timeoutEndsAt,
    });

    await auditService.record(tx as unknown as Db, {
      who: `referee: ${m.referee_name ?? ''} (${input.deviceId})`,
      what: action === 'start' ? 'timeout.start' : 'timeout.cancel',
      matchId,
      before: { timeoutEndsAt: previous ? previous.toISOString() : null },
      after: { timeoutEndsAt },
    });

    // The body of the HTTP answer: a repeat of the request id replays exactly these bytes (PLT-001 AC2).
    return { timeout: { seq: input.seq, timeoutEndsAt } };
  };

  try {
    return options.stored ? await runStoredMatchMutation(db, options.stored, mutate) : await runMatchMutation(db, mutate);
  } catch (err) {
    if (isLockTimeout(err)) throw new MatchBusyError();
    throw err;
  }
}
