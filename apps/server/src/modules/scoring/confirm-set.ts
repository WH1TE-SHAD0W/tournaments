import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { confirmSet, currentServer, isMatchWon } from '@tournaments/rules';
import type { Db } from '../../lib/db.js';
import { ERROR_CODES } from '../../lib/errors.js';
import { events, type DbTransaction } from '../../lib/events.js';
import { auditService } from '../audit/service.js';
import { deviceIdSchema } from './device-id.js';
import { isLockTimeout, loadLiveMatch } from './live-guard.js';
import { setHistoryOf } from './undo-history.js';
import { liveMatchStates } from './live-schema.js';
import { MatchConflictError, matchVersionSchema, runMatchMutation, updateMatchGuarded } from './match-version.js';
import { games } from './schema.js';
import { MATCH_LOCK_TTL_MS, MatchBusyError } from './start-match.js';

/** Body of `POST /matches/:id/confirm-set` (SCO-006 AC2). The request id travels in the `x-request-id` header. */
export const confirmSetBodySchema = z.object({
  version: matchVersionSchema,
  seq: z.number().int().min(1).max(2147483647),
  deviceId: deviceIdSchema,
});
export type ConfirmSetInput = z.infer<typeof confirmSetBodySchema>;

/** The reply of a confirmed set; no names and no device id (the idempotency table stores it). */
export interface ConfirmSetResult {
  seq: number;
  /** The raised version: the next tap must carry it. */
  version: number;
  set: { index: number; pointsA: number; pointsB: number; startedAt: string | null; endedAt: string };
  /** Sets won so far, this one included. */
  sets: [number, number];
  /** True when this set won the match: no next set is opened; the phone now asks to finish the match (SCO-007). */
  matchWon: boolean;
  /** The set that was opened, or null when the match is won. */
  next: { currentSet: number; points: [number, number]; server: 'A' | 'B' } | null;
}

/**
 * Confirms a finished set (SCO-006 AC2, LIV-007 AC1, SCO-014 AC1): writes the set's Game row (points, the
 * start stamped when the set opened, the end stamped now, both by the server's clock), opens the next set, writes
 * the audit entry and sends the score event, all in one transaction.
 *
 * Same guard as a tap (`loadLiveMatch`): in play, this device holds the lock, the version, `seq` is the next
 * sequence number; a confirm takes the sequence number like a tap, so a late tap or a second confirm with an old
 * seq is refused. Only when the rules say the current score is a finished set (`confirmSet`; otherwise
 * 409 INVALID_STATE). A repeated or concurrent confirm stores one set: the second sees the raised
 * version/sequence under the same row locks.
 *
 * VERSION RULE (for confirm, undo and finish, #363 #365 #339): the version rises when persistent match data
 * changes (a Game row is written or reopened, status, winner, lock holder, table, name); it does NOT rise for a
 * change that only moves the live row and is ordered by the sequence number (a tap, the undo of a point).
 * So: confirm set raises it by one (through `updateMatchGuarded`), undo that reopens a confirmed set raises it,
 * undo of a point does not, finishing the match raises it. The reply carries the new version.
 *
 * If this set wins the match, no next set is opened: the Game row is stored, the live row keeps the final score
 * (so a tap is still refused), and the reply says `matchWon: true`, `next: null`. Ending the match is another call.
 * Change of ends in the deciding set: packages/rules has no rule for it, so nothing is decided here.
 */
export async function confirmSetForMatch(db: Db, matchId: string, input: ConfirmSetInput, options: { now?: Date } = {}) {
  try {
    return await runMatchMutation<ConfirmSetResult>(db, async (tx) => {
      const { m, before, tableId } = await loadLiveMatch(tx, matchId, input);
      const now = options.now ?? new Date();

      let after;
      try {
        after = confirmSet(before);
      } catch {
        throw new MatchConflictError(matchId, ERROR_CODES.INVALID_STATE);
      }
      const matchWon = isMatchWon(after);
      // Keep the order of the points of every confirmed set, so undo can reopen a set exactly (RUL-003). The rules
      // (#750) fill `setPointHistory` in `confirmSet`; with an older rules package we append it here. An unknown
      // earlier set is an empty entry.
      const fromRules = setHistoryOf(after);
      const nextSetHistory =
        fromRules.length === after.sets.length
          ? fromRules
          : [...Array.from({ length: before.sets.length }, (_, i) => setHistoryOf(before)[i] ?? []), before.pointHistory ? [...before.pointHistory] : []];
      const finished = before.player1CurrentPoints;
      const finishedB = before.player2CurrentPoints;
      const index = m.current_set;

      const updated = await updateMatchGuarded(tx, matchId, input.version, {
        lockExpiry: new Date(now.getTime() + MATCH_LOCK_TTL_MS),
      });

      const [row] = await tx
        .update(games)
        .set({ pointsA: finished, pointsB: finishedB, endedAt: now, updatedAt: now })
        .where(and(eq(games.matchId, matchId), eq(games.index, index)))
        .returning({ startedAt: games.startedAt });
      let startedAt: Date | null = row?.startedAt ?? null;
      if (!row) {
        await tx.insert(games).values({ id: randomUUID(), matchId, index, pointsA: finished, pointsB: finishedB, endedAt: now });
        startedAt = null;
      }

      const wins: [number, number] = [
        after.sets.filter((x) => x.player1Points > x.player2Points).length,
        after.sets.filter((x) => x.player2Points > x.player1Points).length,
      ];
      const server = currentServer(after) === 1 ? 'A' : 'B';

      if (matchWon) {
        await tx
          .update(liveMatchStates)
          .set({ lastTapSeq: input.seq, undoHistory: { pointHistory: before.pointHistory ? [...before.pointHistory] : [], setPointHistory: setHistoryOf(before) }, updatedAt: now })
          .where(eq(liveMatchStates.matchId, matchId));
      } else {
        await tx.insert(games).values({ id: randomUUID(), matchId, index: index + 1, startedAt: now });
        await tx
          .update(liveMatchStates)
          .set({ currentSet: index + 1, pointsA: 0, pointsB: 0, undoHistory: { pointHistory: [], setPointHistory: nextSetHistory }, timeoutEnd: null, lastTapSeq: input.seq, updatedAt: now })
          .where(eq(liveMatchStates.matchId, matchId));
      }

      await events.emit(tx as DbTransaction, tableId, {
        kind: 'score',
        match: matchId,
        sets: wins,
        points: matchWon ? [finished, finishedB] : [0, 0],
        server,
        setIndex: matchWon ? index - 1 : index,
        timeoutEndsAt: null,
      });

      await auditService.record(tx as unknown as Db, {
        who: `referee: ${m.referee_name ?? ''} (${input.deviceId})`,
        what: 'set.finish',
        matchId,
        before: { version: m.version, currentSet: index, points: [finished, finishedB] },
        after: { version: updated.version, setStored: index, sets: wins, matchWon },
      });

      return {
        seq: input.seq,
        version: updated.version,
        set: { index, pointsA: finished, pointsB: finishedB, startedAt: startedAt ? startedAt.toISOString() : null, endedAt: now.toISOString() },
        sets: wins,
        matchWon,
        next: matchWon ? null : { currentSet: index + 1, points: [0, 0], server },
      };
    });
  } catch (err) {
    if (isLockTimeout(err)) throw new MatchBusyError();
    throw err;
  }
}
