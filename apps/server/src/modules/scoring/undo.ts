import { randomUUID } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import {
  currentServer,
  confirmSet,
  isMatchWon,
  isSetFinished,
  tryReopenDecidingSet,
  tryUndo,
  type MatchScoreState,
  type UndoRefusalReason,
} from '@tournaments/rules';
import type { Db } from '../../lib/db.js';
import { ERROR_CODES, type ErrorCode } from '../../lib/errors.js';
import { events, type DbTransaction } from '../../lib/events.js';
import { auditService } from '../audit/service.js';
import { deviceIdSchema } from './device-id.js';
import { isLockTimeout, loadLiveMatch, lockExpirySql } from './live-guard.js';
import { liveMatchStates } from './live-schema.js';
import { MatchConflictError, matchVersionSchema, runMatchMutation, updateMatchGuarded } from './match-version.js';
import { MatchBusyError } from './lock-constants.js';
import { games, matches } from './schema.js';
import { setHistoryOf } from './undo-history.js';

/** Body of `POST /matches/:id/undo` (SCO-008 AC1, PLT-001 AC1). The request id travels in the `x-request-id` header. */
export const undoBodySchema = z.object({
  version: matchVersionSchema,
  seq: z.number().int().min(1).max(2147483647),
  deviceId: deviceIdSchema,
});
export type UndoInput = z.infer<typeof undoBodySchema>;

/** The reply of an applied undo: what the phone needs to redraw; no names, no device id. */
export interface UndoReply {
  seq: number;
  /** The version the next live action must carry: raised only when a confirmed set opened again (see `applyUndo`). */
  version: number;
  currentSet: number;
  points: [number, number];
  sets: [number, number];
  server: 'A' | 'B';
  /** True when the undo opened a confirmed set again (SCO-008 item 1); false for an undo of one point. */
  reopened: boolean;
  /** The restored set is a finished score: the phone asks "Finish this set?" again (SCO-006). */
  setFinished: boolean;
  /** The restored score is a finished set that would win the match: the phone asks to finish the match (SCO-007). */
  matchWon: boolean;
}

/** The refusal reasons of the rules, as the codes the phone branches on (never the message). */
const REFUSAL_CODE: Record<UndoRefusalReason, ErrorCode> = {
  at_start: ERROR_CODES.NOTHING_TO_UNDO,
  order_unknown: ERROR_CODES.ORDER_UNKNOWN,
  match_won: ERROR_CODES.INVALID_STATE,
};

/**
 * Undoes the last point, or reopens the last confirmed set (SCO-008 items 1 and 2, RUL-003), in one transaction with
 * its score event and its audit entry.
 *
 * Locks, guards and order: the same as a tap (`loadLiveMatch`: the match row and its live row, `FOR UPDATE`; in play;
 * this device holds the lock; the version; `seq` is the next one). Then the rules decide: `tryUndo` for a point or an
 * open set; when the match is won (the deciding set was confirmed and the match is not finished), `tryReopenDecidingSet`.
 * A refusal is a 409 with its code: NOTHING_TO_UNDO (nothing to take back), ORDER_UNKNOWN (the order of the points is
 * not known; undo never guesses), INVALID_STATE for anything else. A finished match is refused in `loadLiveMatch`.
 *
 * Reopening a confirmed set mirrors what `confirmSetForMatch` wrote: the set's Game row gets its end stamp back
 * (`endedAt` null, its start kept), the Game row of the set that the confirm opened is removed (it has no end yet),
 * and the match's version rises by one (VERSION RULE in confirm-set.ts). Undo of one point does not raise it.
 * The live row carries the restored score, the open set's order (and the confirmed sets' orders), and the lock
 * expiry is renewed by the database's clock, as for a tap. The timeout is left as it is.
 *
 * One audit entry per undo (ADM-005), with the match id. The score event goes to the table's channel with the next
 * sequence number (LIV-001). Two undos or an undo and a tap at once: the second one waits for the locks and is refused
 * with CONFLICT (its seq is taken) or STALE_VERSION.
 */
export async function applyUndo(db: Db, matchId: string, input: UndoInput, options: { now?: Date } = {}) {
  try {
    return await runMatchMutation<UndoReply>(db, async (tx) => {
      const { m, before, tableId } = await loadLiveMatch(tx, matchId, input);
      const now = options.now ?? new Date();

      // A match whose deciding set is confirmed carries that set in `sets` and its score on the table (confirm-set.ts).
      const outcome = isMatchWon(before) ? tryReopenDecidingSet(before) : tryUndo(before);
      if (!outcome.ok) throw new MatchConflictError(matchId, REFUSAL_CODE[outcome.reason]);
      const after: MatchScoreState = outcome.state;
      const reopened = after.sets.length < before.sets.length;

      let version = m.version;
      if (reopened) {
        // 1-based index of the set that opens again; the set after it (opened by the confirm) goes away.
        // An open set's Game row is 0:0 (its score lives in the live row), so public and export readers never count it as won.
        const index = after.sets.length + 1;
        await tx.delete(games).where(and(eq(games.matchId, matchId), eq(games.index, index + 1), isNull(games.endedAt)));
        const [row] = await tx
          .update(games)
          .set({ endedAt: null, pointsA: 0, pointsB: 0, updatedAt: now })
          .where(and(eq(games.matchId, matchId), eq(games.index, index)))
          .returning({ id: games.id });
        if (!row) {
          await tx.insert(games).values({ id: randomUUID(), matchId, index, pointsA: 0, pointsB: 0 });
        }
        // The version rises: a Game row changed (confirm-set.ts VERSION RULE). The guard is the second check of the version.
        const updated = await updateMatchGuarded(tx, matchId, input.version, { lockExpiry: lockExpirySql() });
        version = updated.version;
      } else {
        await tx.update(matches).set({ lockExpiry: lockExpirySql() }).where(eq(matches.id, matchId));
      }

      await tx
        .update(liveMatchStates)
        .set({
          currentSet: after.setIndex + 1,
          pointsA: after.player1CurrentPoints,
          pointsB: after.player2CurrentPoints,
          lastTapSeq: input.seq,
          undoHistory: { pointHistory: after.pointHistory ?? [], setPointHistory: setHistoryOf(after) },
          updatedAt: now,
        })
        .where(eq(liveMatchStates.matchId, matchId));

      const wins = (s: MatchScoreState): [number, number] => [
        s.sets.filter((x) => x.player1Points > x.player2Points).length,
        s.sets.filter((x) => x.player2Points > x.player1Points).length,
      ];
      const points: [number, number] = [after.player1CurrentPoints, after.player2CurrentPoints];
      const sets = wins(after);
      const server = currentServer(after) === 1 ? 'A' : 'B';
      await events.emit(tx as DbTransaction, tableId, {
        kind: 'score',
        match: matchId,
        sets,
        points,
        server,
        setIndex: after.setIndex,
        timeoutEndsAt: m.timeout_end ? new Date(m.timeout_end).toISOString() : null,
      });

      await auditService.record(tx as unknown as Db, {
        who: `referee: ${m.referee_name ?? ''} (${input.deviceId})`,
        what: 'undo',
        matchId,
        before: { version: m.version, currentSet: before.setIndex + 1, points: [before.player1CurrentPoints, before.player2CurrentPoints], sets: before.sets.length },
        after: { version, currentSet: after.setIndex + 1, points, sets: after.sets.length, reopened },
      });

      const setFinished = isSetFinished(points[0], points[1]);
      const matchWon = setFinished && isMatchWon(confirmSet(after));
      return { seq: input.seq, version, currentSet: after.setIndex + 1, points, sets, server, reopened, setFinished, matchWon };
    });
  } catch (err) {
    if (isLockTimeout(err)) throw new MatchBusyError();
    throw err;
  }
}
