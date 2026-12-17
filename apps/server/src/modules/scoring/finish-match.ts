import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { isMatchWon, matchWinner } from '@tournaments/rules';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import { auditService } from '../audit/service.js';
import { divisions } from '../divisions/schema.js';
import { emitBracketChanged, emitMatchFinished, emitStandingsChanged } from '../live/service.js';
import { endMatchAtTable, lockTableQueues } from '../tables/service.js';
import { deviceIdSchema } from './device-id.js';
import { isLockTimeout, loadLiveMatch } from './live-guard.js';
import { liveMatchStates } from './live-schema.js';
import { MatchConflictError, matchVersionSchema, runMatchMutation, updateMatchGuarded } from './match-version.js';
import { MatchBusyError, START_LOCK_TIMEOUT_MS } from './lock-constants.js';
import { matches } from './schema.js';

/** Body of `POST /matches/:id/finish` (SCO-007 AC2, LIV-007 AC2, PLT-001 AC1). The request id travels in the `x-request-id` header. */
export const finishMatchBodySchema = z.object({
  version: matchVersionSchema,
  seq: z.number().int().min(1).max(2147483647),
  deviceId: deviceIdSchema,
});
export type FinishMatchInput = z.infer<typeof finishMatchBodySchema>;

/**
 * The reply of a finished match: the result in sets and points, for the phone to show before it returns to the list.
 * No names and no device id (the idempotency table stores the reply). The winner is a side, not a player id.
 */
export interface FinishMatchResult {
  seq: number;
  /** The raised version (VERSION RULE in confirm-set.ts). */
  version: number;
  status: 'completed';
  winner: 'A' | 'B';
  /** Sets won by each side. */
  sets: [number, number];
  /** The confirmed sets, in order, with their points. */
  games: { index: number; pointsA: number; pointsB: number }[];
}

/**
 * Finishes a match that its CONFIRMED sets have won (SCO-007 AC2, LIV-007 AC2): writes the winner and status
 * `completed`, deletes the live row, frees the table and moves its queue up (`endMatchAtTable`), sends the `match`
 * and `standings` refreshes on the table's channel and writes one audit entry, all in one transaction.
 *
 * Lock order (docs/04, the doc comment of `endMatchAtTable`): the tournament's queue lock is taken FIRST, then
 * `loadLiveMatch` locks the match row and its live row. The tournament is found with an unlocked read (a match's
 * tournament never changes). The lock wait is bounded like the other live mutations, so a busy queue answers
 * 503 SERVER_BUSY and nothing is written.
 *
 * Guard, in order (`loadLiveMatch`): in play, this device holds the lock, the version, `seq` is the next one. Then the
 * rules decide from the confirmed sets (`isMatchWon`); a finished but unconfirmed set does not count, so it is a 409
 * INVALID_STATE. A finished match is refused by the same status check, so a repeat with a new request id, an undo or a
 * tap after the finish gets 409 INVALID_STATE with the current state, never a 500 or a 404.
 *
 * Not in this change: playoff progression (the winner moving to the next round), tie deciders, walkover, retirement and
 * the phone screen. The winner and status are written for a playoff match too.
 */
export async function finishMatch(db: Db, matchId: string, input: FinishMatchInput) {
  try {
    return await runMatchMutation<FinishMatchResult>(db, async (tx) => {
      // Unlocked read, only to find the tournament whose queue lock comes first (match -> division -> tournament).
      const [scope] = await tx
        .select({ tournamentId: divisions.tournamentId })
        .from(matches)
        .innerJoin(divisions, eq(divisions.id, matches.divisionId))
        .where(eq(matches.id, matchId))
        .limit(1);
      if (!scope) throw new AppError(404, ERROR_CODES.NOT_FOUND);
      await tx.execute(sql`SELECT set_config('lock_timeout', ${`${START_LOCK_TIMEOUT_MS}ms`}, true)`);
      await lockTableQueues(tx, scope.tournamentId);

      const { m, before, tableId } = await loadLiveMatch(tx, matchId, input);
      const side = matchWinner(before);
      if (!isMatchWon(before) || side === null) throw new MatchConflictError(matchId, ERROR_CODES.INVALID_STATE);

      const [players] = await tx
        .select({ playerAId: matches.playerAId, playerBId: matches.playerBId, stage: matches.stage })
        .from(matches)
        .where(eq(matches.id, matchId))
        .limit(1);
      const winnerId = side === 1 ? players?.playerAId : players?.playerBId;
      if (!winnerId) throw new MatchConflictError(matchId, ERROR_CODES.INVALID_STATE);

      const updated = await updateMatchGuarded(tx, matchId, input.version, {
        status: 'completed',
        winnerId,
        lockDeviceId: null,
        lockExpiry: null,
      });
      await tx.delete(liveMatchStates).where(eq(liveMatchStates.matchId, matchId));

      const actor = `referee: ${m.referee_name ?? ''} (${input.deviceId})`;
      // The queue move-up, after the final status is set (its doc comment). A table that is out of service stays so.
      const end = await endMatchAtTable(tx, matchId, { actorWho: actor });

      await emitMatchFinished(tx, tableId);
      // A playoff match changes the bracket, not the group standings (screens reload each on its own refresh).
      if (players?.stage === 'playoff') await emitBracketChanged(tx, tableId);
      else await emitStandingsChanged(tx, tableId);

      const sets: [number, number] = [
        before.sets.filter((x) => x.player1Points > x.player2Points).length,
        before.sets.filter((x) => x.player2Points > x.player1Points).length,
      ];
      const winner = side === 1 ? 'A' : 'B';
      await auditService.record(tx as unknown as Db, {
        who: actor,
        what: 'match.finish',
        matchId,
        playerId: winnerId,
        before: { version: m.version, status: m.status, setsConfirmed: before.sets.length },
        after: { version: updated.version, status: 'completed', winner, sets, tableFreed: end.freed },
      });

      return {
        seq: input.seq,
        version: updated.version,
        status: 'completed' as const,
        winner,
        sets,
        games: before.sets.map((s, i) => ({ index: i + 1, pointsA: s.player1Points, pointsB: s.player2Points })),
      };
    });
  } catch (err) {
    if (isLockTimeout(err)) throw new MatchBusyError();
    throw err;
  }
}
