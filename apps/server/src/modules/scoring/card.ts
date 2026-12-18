import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { walkoverResult } from '@tournaments/rules';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import { events, type DbTransaction } from '../../lib/events.js';
import { auditService } from '../audit/service.js';
import { divisions } from '../divisions/schema.js';
import { lockTableQueues } from '../tables/service.js';
import { closeLiveMatch } from './finish-match.js';
import { deviceIdSchema } from './device-id.js';
import { isLockTimeout, loadLiveMatch, lockExpirySql } from './live-guard.js';
import { liveMatchStates } from './live-schema.js';
import { MatchBusyError, START_LOCK_TIMEOUT_MS } from './lock-constants.js';
import { MatchConflictError, matchVersionSchema, runMatchMutation, runStoredMatchMutation, type StoredReplyScope } from './match-version.js';
import { games, matches } from './schema.js';

/** Body of `POST /matches/:id/card/remove` (SCO-016 item 4): a live action like a tap, for one player's yellow card. */
export const cardRemoveBodySchema = z.object({
  version: matchVersionSchema,
  seq: z.number().int().min(1).max(2147483647),
  deviceId: deviceIdSchema,
  player: z.enum(['A', 'B']),
});

/** Body of `POST /matches/:id/card` (SCO-016 items 1 to 3): the player side and the colour. */
export const cardBodySchema = cardRemoveBodySchema.extend({ color: z.enum(['yellow', 'red']) });
export type CardInput = z.infer<typeof cardBodySchema>;
export type CardRemoveInput = z.infer<typeof cardRemoveBodySchema>;

/** The cards given in a match, by side (SCO-016 item 7). A public field: no names. */
export interface MatchCards {
  A: { yellow: boolean; red: boolean };
  B: { yellow: boolean; red: boolean };
}

/** The reply of a card: no names, no ids. A red card also carries the end of the match (SCO-016 item 3). */
export interface CardReply {
  seq: number;
  version: number;
  cards: MatchCards;
  status: 'in_play' | 'walkover';
  winner?: 'A' | 'B';
  sets?: [number, number];
}

interface CardColumns {
  yellowCardA: boolean;
  yellowCardB: boolean;
  redCardA: boolean;
  redCardB: boolean;
}

/** The cards of a match row, by side (SCO-016 item 7). */
export function cardsOf(row: CardColumns): MatchCards {
  return { A: { yellow: row.yellowCardA, red: row.redCardA }, B: { yellow: row.yellowCardB, red: row.redCardB } };
}

const cardColumns = {
  yellowCardA: matches.yellowCardA,
  yellowCardB: matches.yellowCardB,
  redCardA: matches.redCardA,
  redCardB: matches.redCardB,
};

/**
 * Gives a yellow or a red card, or takes back a yellow one (SCO-016).
 *
 * Guards: the same as a tap (`loadLiveMatch`): the match must be in play, the device must hold the lock, the version
 * must be the match's and `seq` the next one; otherwise nothing is written (SCO-016 item 5). A second card of the same
 * colour for the same player, and taking back a yellow card that was not given, are `409` `INVALID_STATE`.
 *
 * A yellow card (and its take-back) is a live action: it takes the sequence number, renews the lock, does not raise the
 * version, sends the table's `match` refresh and writes one audit entry (`card.give` or `card.remove`, with the side
 * and the colour). A red card ends the match (item 3, RUL-014 item 4): the opponent wins with the sets needed and no
 * points, like a flagged walkover (status `walkover`, the set rows removed), the red-card column is set, and the end
 * goes through `closeLiveMatch` (the version raised, the table freed and its queue moved up, a playoff winner advanced,
 * audit `match.red_card`), after a `card.give` entry. The queue lock is taken first, as for a retirement.
 */
export async function applyCard(
  db: Db,
  matchId: string,
  action: 'give' | 'remove',
  input: CardInput | CardRemoveInput,
  options: { stored?: StoredReplyScope } = {},
) {
  const color = action === 'give' ? (input as CardInput).color : 'yellow';
  const mutate = async (tx: DbTransaction): Promise<{ card: CardReply }> => {
    if (color === 'red') {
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
    }

    const { m, before, tableId } = await loadLiveMatch(tx, matchId, input);
    const [row] = await tx
      .select({ ...cardColumns, playerAId: matches.playerAId, playerBId: matches.playerBId, stage: matches.stage })
      .from(matches)
      .where(eq(matches.id, matchId))
      .limit(1);
    if (!row) throw new AppError(404, ERROR_CODES.NOT_FOUND);
    const cardsBefore = cardsOf(row);
    const side = input.player;
    const given = cardsBefore[side][color];
    if (action === 'give' ? given : !given) throw new MatchConflictError(matchId, ERROR_CODES.INVALID_STATE);
    const actor = `referee: ${m.referee_name ?? ''} (${input.deviceId})`;

    await auditService.record(tx as unknown as Db, {
      who: actor,
      what: action === 'give' ? 'card.give' : 'card.remove',
      matchId,
      before: { cards: cardsBefore },
      after: { player: side, color },
    });

    if (color === 'yellow') {
      const value = action === 'give';
      const [updated] = await tx
        .update(matches)
        .set({ lockExpiry: lockExpirySql(), ...(side === 'A' ? { yellowCardA: value } : { yellowCardB: value }) })
        .where(eq(matches.id, matchId))
        .returning({ ...cardColumns, version: matches.version });
      await tx
        .update(liveMatchStates)
        .set({ lastTapSeq: input.seq, updatedAt: new Date() })
        .where(eq(liveMatchStates.matchId, matchId));
      // The cards are a public field of the table snapshot (SCO-016 item 7): public screens reload it.
      await events.emit(tx, tableId, { kind: 'refresh', what: 'match' });
      return { card: { seq: input.seq, version: updated.version, cards: cardsOf(updated), status: 'in_play' } };
    }

    // The red card (SCO-016 item 3, RUL-014 item 4): the opponent wins as a flagged walkover.
    const winner = side === 'A' ? 'B' : 'A';
    const winnerId = winner === 'A' ? row.playerAId : row.playerBId;
    if (!winnerId) throw new MatchConflictError(matchId, ERROR_CODES.INVALID_STATE);
    const credited = walkoverResult(winner === 'A' ? 1 : 2, m.best_of as 3 | 5 | 7);
    const sets: [number, number] = winner === 'A' ? [credited.length, 0] : [0, credited.length];
    await tx.delete(games).where(eq(games.matchId, matchId));
    const { updated } = await closeLiveMatch(tx, {
      matchId,
      tableId,
      stage: row.stage ?? 'group',
      version: input.version,
      status: 'walkover',
      winnerId,
      winner,
      sets,
      actor,
      before: { version: m.version, status: m.status, setsConfirmed: before.sets.length },
      auditWhat: 'match.red_card',
      redCard: side,
    });
    return { card: { seq: input.seq, version: updated.version, cards: cardsOf(updated), status: 'walkover', winner, sets } };
  };

  try {
    return options.stored ? await runStoredMatchMutation(db, options.stored, mutate) : await runMatchMutation(db, mutate);
  } catch (err) {
    if (isLockTimeout(err)) throw new MatchBusyError();
    throw err;
  }
}
