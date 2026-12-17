import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import type { DbTransaction } from '../../lib/events.js';
import { auditService } from '../audit/service.js';
import { deviceIdSchema } from './device-id.js';
import { isLockTimeout, lockExpirySql } from './live-guard.js';
import { MatchConflictError, matchVersionSchema, readRefereeMatchStateIn, runMatchMutation, updateMatchGuarded, type RefereeMatchState } from './match-version.js';
import { MatchBusyError, START_LOCK_TIMEOUT_MS } from './start-match.js';

/**
 * Body of `POST /matches/:id/takeover` (SCO-004 AC2). The request id travels in the `x-request-id` header.
 * `confirmed` is true after the new referee passed the confirmation screen; an expired lock needs no confirmation.
 */
export const takeoverBodySchema = z.object({
  version: matchVersionSchema,
  refereeName: z.string().trim().min(1).max(40),
  confirmed: z.boolean(),
  deviceId: deviceIdSchema,
});
export type TakeoverInput = z.infer<typeof takeoverBodySchema>;

/** The reply is the referee-safe state of the match (no names, no device ids): the new device continues from `live.lastTapSeq`. */
export interface TakeoverResult {
  version: number;
  match: RefereeMatchState;
}

/**
 * Moves the lock of a match in play to the calling device (SCO-004 AC2, AC4).
 *
 * Locks, in this order: the match row, then its live row, both `FOR UPDATE` in one statement (the same order and
 * statement shape as `loadLiveMatch`; no queue lock, the queues do not change). A tap or confirm of the old device
 * that arrives while the takeover runs waits for these locks: it is applied before the takeover (and the new
 * referee's reply, read after the locks, already shows it) or refused after it with MATCH_LOCKED and the state.
 * Two takeovers at the same moment are serialised the same way: the second one finds another holder and a new
 * version and is refused (STALE_VERSION).
 *
 * Checks, each a 409 with the current state: the match is `in_play` (INVALID_STATE); the calling device does not hold
 * the lock already (INVALID_STATE); the lock is expired by the database's clock or `confirmed` is true
 * (MATCH_LOCKED otherwise: the phone shows the confirmation screen); the version equals the match's (STALE_VERSION).
 * Then one guarded update moves the lock (device, typed name, expiry 2 minutes from the database's time) and raises
 * the version, so the old device's next tap, with the old device id, is refused. The undo history stays in the live
 * row, so the new referee can undo the last point. One audit entry with both device ids; names only in `who`. No
 * live event: the lock holder and the referee name are in no public view and the score did not change.
 *
 * The admin takeover (SCO-004 AC3) is a separate route behind the admin session and is not part of this function.
 */
export async function takeOverMatch(db: Db, matchId: string, input: TakeoverInput, options: { lockTimeoutMs?: number } = {}) {
  try {
    return await runMatchMutation<TakeoverResult>(db, async (tx) => {
      await tx.execute(sql`SELECT set_config('lock_timeout', ${`${options.lockTimeoutMs ?? START_LOCK_TIMEOUT_MS}ms`}, true)`);
      const read = await tx.execute(sql`
        select m.status, m.table_id, m.version, m.lock_device_id,
               (m.lock_expiry is null or m.lock_expiry <= clock_timestamp()) as lock_expired
        from matches m join live_match_states l on l.match_id = m.id
        where m.id = ${matchId} for update of m, l`);
      const m = read.rows[0] as unknown as
        | { status: string; table_id: string | null; version: number; lock_device_id: string | null; lock_expired: boolean }
        | undefined;
      if (!m) {
        const known = await tx.execute(sql`select 1 from matches where id = ${matchId}`);
        if (known.rows.length === 0) throw new AppError(404, ERROR_CODES.NOT_FOUND);
        throw new MatchConflictError(matchId, ERROR_CODES.INVALID_STATE);
      }
      if (m.status !== 'in_play' || !m.table_id) throw new MatchConflictError(matchId, ERROR_CODES.INVALID_STATE);
      if (m.lock_device_id === input.deviceId) throw new MatchConflictError(matchId, ERROR_CODES.INVALID_STATE);
      if (!m.lock_expired && !input.confirmed) throw new MatchConflictError(matchId, ERROR_CODES.MATCH_LOCKED);

      const updated = await updateMatchGuarded(tx, matchId, input.version, {
        refereeName: input.refereeName,
        lockDeviceId: input.deviceId,
        lockExpiry: lockExpirySql(),
      });

      await auditService.record(tx as unknown as Db, {
        who: `referee: ${input.refereeName} (${input.deviceId})`,
        what: 'match.takeover',
        matchId,
        before: { version: m.version, lockDeviceId: m.lock_device_id, lockExpired: m.lock_expired },
        after: { version: updated.version, lockDeviceId: input.deviceId, confirmed: input.confirmed },
      });

      const match = await readRefereeMatchStateIn(tx as DbTransaction, matchId);
      return { version: updated.version, match: match! };
    });
  } catch (err) {
    if (isLockTimeout(err)) throw new MatchBusyError();
    throw err;
  }
}
