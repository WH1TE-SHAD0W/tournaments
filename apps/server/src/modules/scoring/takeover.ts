import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import { events, type DbTransaction } from '../../lib/events.js';
import { auditService } from '../audit/service.js';
import { deviceIdSchema } from './device-id.js';
import { isLockTimeout, lockExpirySql } from './live-guard.js';
import { MatchConflictError, matchVersionSchema, readRefereeMatchStateIn, runMatchMutation, updateMatchGuarded, type RefereeMatchState } from './match-version.js';
import { MatchBusyError, START_LOCK_TIMEOUT_MS } from './lock-constants.js';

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

/**
 * Body of `POST /api/admin/matches/:id/takeover` (SCO-004 AC3). The admin has no device of their own, so the
 * console sends the id of the device that will score from now on. No confirmation and no typed name: the admin
 * can always take over, and the referee name on the match is kept.
 */
export const adminTakeoverBodySchema = z.object({
  version: matchVersionSchema,
  deviceId: deviceIdSchema,
});
export type AdminTakeoverInput = z.infer<typeof adminTakeoverBodySchema>;

/** The reply is the referee-safe state of the match (no names, no device ids): the new device continues from `live.lastTapSeq`. */
export interface TakeoverResult {
  version: number;
  match: RefereeMatchState;
}

type Actor = { kind: 'referee'; refereeName: string; confirmed: boolean } | { kind: 'admin'; email: string };

interface TakeoverArgs {
  version: number;
  deviceId: string;
  actor: Actor;
}

/**
 * Moves the lock of a match in play to the calling device (SCO-004 AC2, AC3, AC4).
 *
 * Locks, in this order: the match row, then its live row, both `FOR UPDATE` in one statement (the same order and
 * statement shape as `loadLiveMatch`; no queue lock, the queues do not change). A tap or confirm of the old device
 * (a tap, a confirm or an undo) that arrives while the takeover runs waits for these locks: it is applied before the takeover (and the new
 * referee's reply, read after the locks, already shows it) or refused after it with MATCH_LOCKED and the state.
 * Two takeovers at the same moment are serialised the same way: the second one finds another holder and a new
 * version and is refused (STALE_VERSION).
 *
 * Checks, each a 409 with the current state: the match is `in_play` (INVALID_STATE); the calling device does not hold
 * the lock already (INVALID_STATE); for a referee, the lock is expired by the database's clock or `confirmed` is true
 * (MATCH_LOCKED otherwise: the phone shows the confirmation screen); the version equals the match's (STALE_VERSION).
 * An admin needs neither the confirmation nor an expired lock. Then one guarded update moves the lock (device,
 * expiry 2 minutes from the database's time; a referee also sets the typed name) and raises the version, so the old
 * device's next tap, with the old device id, is refused. The undo history stays in the live row, so the new holder
 * can undo the last point. One audit entry with both device ids; names only in `who`.
 * A referee takeover changes the referee name that public screens show (SCO-003 AC3, DSH-007 AC2, LIV-002 AC2), so it
 * also sends a `refresh` event (`what: 'match'`) on the table's channel in the same transaction. An admin takeover
 * changes no name and sends none; the score never changes, so no score event either.
 */
async function takeOver(db: Db, matchId: string, args: TakeoverArgs, options: { lockTimeoutMs?: number }) {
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
      // The holder cannot take over from itself while its lock is live. An expired lock of its own is simply renewed by its next accepted live action (tap, confirm, undo).
      if (m.lock_device_id === args.deviceId && !m.lock_expired) throw new MatchConflictError(matchId, ERROR_CODES.INVALID_STATE);
      if (args.actor.kind === 'referee' && !m.lock_expired && !args.actor.confirmed) {
        throw new MatchConflictError(matchId, ERROR_CODES.MATCH_LOCKED);
      }
      if (m.version !== args.version) throw new MatchConflictError(matchId, ERROR_CODES.STALE_VERSION);

      const changes = args.actor.kind === 'referee'
        ? { refereeName: args.actor.refereeName, lockDeviceId: args.deviceId, lockExpiry: lockExpirySql() }
        : { lockDeviceId: args.deviceId, lockExpiry: lockExpirySql() };
      const updated = await updateMatchGuarded(tx, matchId, args.version, changes);

      const who = args.actor.kind === 'referee'
        ? `referee: ${args.actor.refereeName} (${args.deviceId})`
        : `admin: ${args.actor.email}`;
      await auditService.record(tx as unknown as Db, {
        who,
        what: 'match.takeover',
        matchId,
        before: { version: m.version, lockDeviceId: m.lock_device_id, lockExpired: m.lock_expired },
        after: args.actor.kind === 'referee'
          ? { version: updated.version, lockDeviceId: args.deviceId, by: 'referee', confirmed: args.actor.confirmed }
          : { version: updated.version, lockDeviceId: args.deviceId, by: 'admin' },
      });

      if (args.actor.kind === 'referee') {
        // The referee name is on the public screens: tell the table's channel (same transaction, LIV-002 AC2).
        await events.emit(tx as DbTransaction, m.table_id, { kind: 'refresh', what: 'match' });
      }

      const match = await readRefereeMatchStateIn(tx as DbTransaction, matchId);
      return { version: updated.version, match: match! };
    });
  } catch (err) {
    if (isLockTimeout(err)) throw new MatchBusyError();
    throw err;
  }
}

/** A referee takes over the match from their phone (SCO-004 AC1, AC2, AC4). */
export async function takeOverMatch(db: Db, matchId: string, input: TakeoverInput, options: { lockTimeoutMs?: number } = {}) {
  return takeOver(db, matchId, {
    version: input.version,
    deviceId: input.deviceId,
    actor: { kind: 'referee', refereeName: input.refereeName, confirmed: input.confirmed },
  }, options);
}

/** The admin takes over the match whatever the lock state (SCO-004 AC3). `email` is the signed-in admin (ADM-005). */
export async function takeOverMatchAsAdmin(db: Db, matchId: string, input: AdminTakeoverInput & { email: string }, options: { lockTimeoutMs?: number } = {}) {
  return takeOver(db, matchId, {
    version: input.version,
    deviceId: input.deviceId,
    actor: { kind: 'admin', email: input.email },
  }, options);
}
