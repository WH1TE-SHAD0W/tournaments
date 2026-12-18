import { asc, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../../lib/db.js';
import type { DbTransaction } from '../../lib/events.js';
import { auditService } from '../audit/service.js';
import { liveMatchStates } from '../scoring/live-schema.js';
import { games, matches } from '../scoring/schema.js';
import { releaseResetMatches } from '../tables/service.js';
import type { BracketEffect } from './knock-on.js';

/** A match whose result or live score stops being valid when its players change: it is played again. */
const PLAYED = ['called', 'in_play', 'completed', 'walkover', 'retired'] as const;

export interface BracketReset {
  /** The later bracket matches that were changed, in round order. */
  matchIds: string[];
  /** Of those, the ones that had started or were decided and are played again. */
  replayed: string[];
}

/**
 * BRK-005 item 3 (#429): applies a confirmed new winner of a bracket match to the later matches it affects, as
 * `knockOn` (packages/rules, `bracketKnockOn.ts`) listed them in the preview made in this same transaction. Runs after
 * the corrected match has its new winner and before `advanceBracket`, which then fills the slots left empty.
 *
 * For each affected match, in round order:
 * - each changed slot gets its new player (`after`), or is emptied when that player is not known until a match is played
 *   again;
 * - a match that was called, in play or decided is played again: its stored sets and live row are removed, its winner,
 *   lock and referee name are cleared and its status is set back to `scheduled` (it keeps its row; it is not
 *   cancelled);
 * - its version goes up, so a phone that still holds the old version is refused;
 * - one audit entry `playoffs.reset` with the old and the new slots, status and winner, ids only.
 *
 * Then the matches leave their table queues (`releaseResetMatches`: tables left with nothing in play are freed, a
 * `queue` event per table, one refill that deals them again once their players are known). The caller holds the
 * queue lock, taken before it locked the corrected match. A match the preview listed that is not a bracket match of
 * the same division is not touched.
 */
export async function resetAfterWinnerChange(
  tx: DbTransaction,
  input: { matchId: string; tournamentId: string; effects: readonly BracketEffect[]; actor: string },
): Promise<BracketReset> {
  if (input.effects.length === 0) return { matchIds: [], replayed: [] };
  const [source] = await tx.select({ divisionId: matches.divisionId }).from(matches).where(eq(matches.id, input.matchId)).limit(1);
  if (!source) return { matchIds: [], replayed: [] };
  const ids = input.effects.map((e) => e.matchId);
  const rows = await tx.select().from(matches).where(inArray(matches.id, ids)).orderBy(asc(matches.round), asc(matches.id)).for('update');
  const byId = new Map(input.effects.map((e) => [e.matchId, e]));

  const changed: string[] = [];
  const replayed: string[] = [];
  for (const row of rows) {
    if (row.divisionId !== source.divisionId || row.stage !== 'playoff') continue;
    const effect = byId.get(row.id);
    if (!effect) continue;
    const slotA = effect.changes.find((c) => c.slot === 'A');
    const slotB = effect.changes.find((c) => c.slot === 'B');
    const playerAId = slotA ? (slotA.after?.playerId ?? null) : row.playerAId;
    const playerBId = slotB ? (slotB.after?.playerId ?? null) : row.playerBId;
    const replay = (PLAYED as readonly string[]).includes(row.status);

    const oldGames = replay ? await tx.select().from(games).where(eq(games.matchId, row.id)) : [];
    if (replay) {
      await tx.delete(games).where(eq(games.matchId, row.id));
      await tx.delete(liveMatchStates).where(eq(liveMatchStates.matchId, row.id));
    }
    const [updated] = await tx
      .update(matches)
      .set({
        playerAId,
        playerBId,
        ...(replay ? { status: 'scheduled' as const, winnerId: null, lockDeviceId: null, lockExpiry: null, refereeName: null } : {}),
        version: sql`${matches.version} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(matches.id, row.id))
      .returning({ version: matches.version });
    changed.push(row.id);
    if (replay) replayed.push(row.id);
    await auditService.record(tx as unknown as Db, {
      who: input.actor,
      what: 'playoffs.reset',
      matchId: row.id,
      before: {
        version: row.version,
        status: row.status,
        playerAId: row.playerAId,
        playerBId: row.playerBId,
        winnerId: row.winnerId,
        tableId: row.tableId,
        games: oldGames.map((g) => ({ index: g.index, pointsA: g.pointsA, pointsB: g.pointsB })),
      },
      after: {
        version: updated?.version ?? row.version + 1,
        status: replay ? 'scheduled' : row.status,
        playerAId,
        playerBId,
        winnerId: replay ? null : row.winnerId,
        replayed: replay,
        fromMatchId: input.matchId,
      },
    });
  }

  await releaseResetMatches(tx, changed, { tournamentId: input.tournamentId, actorWho: input.actor });
  return { matchIds: changed, replayed };
}
