import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { retirementResult } from '@tournaments/rules';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import type { DbTransaction } from '../../lib/events.js';
import { divisions } from '../divisions/schema.js';
import { lockTableQueues } from '../tables/service.js';
import { closeLiveMatch } from './finish-match.js';
import { deviceIdSchema } from './device-id.js';
import { isLockTimeout, loadLiveMatch } from './live-guard.js';
import { MatchConflictError, matchVersionSchema, runMatchMutation, runStoredMatchMutation, type StoredReplyScope } from './match-version.js';
import { MatchBusyError, START_LOCK_TIMEOUT_MS } from './lock-constants.js';
import { games, matches } from './schema.js';

/**
 * Body of `POST /matches/:id/retire` (SCO-010 item 2, RUL-014 AC2, PLT-001 AC1). The request id travels in the
 * `x-request-id` header. `retiringSide` is the side that retires (the opponent wins); a retirement is a live action,
 * so it carries the sequence number like a finish.
 */
export const retireBodySchema = z.object({
  version: matchVersionSchema,
  seq: z.number().int().min(1).max(2147483647),
  deviceId: deviceIdSchema,
  retiringSide: z.enum(['A', 'B']),
});
export type RetireBody = z.infer<typeof retireBodySchema>;

/** The reply of a retirement: no names and no ids. The winner is a side. */
export interface RetireResult {
  seq: number;
  /** The raised version (PLT-001 AC3). */
  version: number;
  status: 'retired';
  winner: 'A' | 'B';
  /** Sets won by each side: the completed sets and the unfinished set of the one who led (RUL-014 AC2). */
  sets: [number, number];
}

/**
 * Records a retirement mid-match (SCO-010 item 2, RUL-014 AC2, RUL-007 AC3). The opponent of the retiring side wins;
 * the sets and points played are kept (`retirementResult`: the confirmed sets, plus the unfinished set when it has
 * points). The match ends like a finish (`closeLiveMatch`): status `retired`, the winner, the lock released, the live
 * row removed, the table freed and its queue moved up, the `match` and standings or bracket refresh sent, one audit
 * entry `match.retire` with the match id, the winner's player id and before/after (no names).
 *
 * Guard and lock order: the same as a finish. The queue lock is taken first, bounded by `START_LOCK_TIMEOUT_MS` (503
 * SERVER_BUSY when busy). `loadLiveMatch` then refuses a match that is not in play, a device that does not hold the
 * lock, a stale version or a wrong `seq` before anything is written. The game rows are then replaced by the kept sets,
 * so the stored result is what the readers (`toFinishedMatch`, `setsWonBySide`) count for a retired match.
 */
export async function retireMatch(db: Db, matchId: string, input: RetireBody, options: { stored?: StoredReplyScope } = {}) {
  const mutate = async (tx: DbTransaction): Promise<{ retire: RetireResult }> => {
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
    const [players] = await tx
      .select({ playerAId: matches.playerAId, playerBId: matches.playerBId, stage: matches.stage })
      .from(matches)
      .where(eq(matches.id, matchId))
      .limit(1);

    // RUL-014 AC2: the retiring side loses, its sets and points are kept (the unfinished set counts if it has points).
    const result = retirementResult(before, input.retiringSide === 'A' ? 1 : 2);
    const winnerId = result.winner === 1 ? players?.playerAId : players?.playerBId;
    if (!winnerId) throw new MatchConflictError(matchId, ERROR_CODES.INVALID_STATE);

    // The stored sets: each keeps its old start and end stamps by index (the start of game 1 is the match's start,
    // SCO-011 and the match list read it); a set with no old stamp is stamped now. The unfinished set has no end.
    const now = new Date();
    const oldGames = await tx.select().from(games).where(eq(games.matchId, matchId));
    await tx.delete(games).where(eq(games.matchId, matchId));
    if (result.sets.length > 0) {
      await tx.insert(games).values(
        result.sets.map((s, i) => {
          const old = oldGames.find((g) => g.index === i + 1);
          return {
            id: randomUUID(),
            matchId,
            index: i + 1,
            pointsA: s.player1Points,
            pointsB: s.player2Points,
            startedAt: old?.startedAt ?? now,
            endedAt: i < before.sets.length ? (old?.endedAt ?? now) : null,
          };
        }),
      );
    }

    const sets: [number, number] = [
      result.sets.filter((s) => s.player1Points > s.player2Points).length,
      result.sets.filter((s) => s.player2Points > s.player1Points).length,
    ];
    const winner = result.winner === 1 ? 'A' : 'B';
    const { updated } = await closeLiveMatch(tx, {
      matchId,
      tableId,
      stage: players?.stage ?? 'group',
      version: input.version,
      status: 'retired',
      winnerId,
      winner,
      sets,
      actor: `referee: ${m.referee_name ?? ''} (${input.deviceId})`,
      before: { version: m.version, status: m.status, setsConfirmed: before.sets.length },
      auditWhat: 'match.retire',
    });
    return { retire: { seq: input.seq, version: updated.version, status: 'retired', winner, sets } };
  };

  try {
    return options.stored ? await runStoredMatchMutation(db, options.stored, mutate) : await runMatchMutation(db, mutate);
  } catch (err) {
    if (isLockTimeout(err)) throw new MatchBusyError();
    throw err;
  }
}
