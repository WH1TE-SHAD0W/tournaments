import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { advance, type MatchRow } from '@tournaments/rules';
import type { Db } from '../../lib/db.js';
import type { DbTransaction } from '../../lib/events.js';
import { auditService } from '../audit/service.js';
import { divisions } from '../divisions/schema.js';
import { matches } from '../scoring/schema.js';
import { lockTableQueues, refillTableQueues } from '../tables/service.js';
import { storeDivisionPlacings } from './placings.js';

/** A decided bracket match: its result counts for the next round (a cancelled match decides nothing). */
const DECIDED = ['completed', 'walkover', 'retired'] as const;

export interface AdvanceOutcome {
  /** Slots filled by this call: the match, the slot, the player and whether they came as the winner or the loser. */
  filled: { matchId: string; slot: 'A' | 'B'; playerId: string; as: 'winner' | 'loser'; fromMatchId: string }[];
  /** Matches whose two players became known by this call (they are now dealt like any scheduled match). */
  ready: string[];
}

/**
 * BRK-006 item 1 (#430): fixes the placings of every division in its playoffs from its bracket rows, in the same
 * transaction as the result that decided the final or the third-place match (`storeDivisionPlacings`; writes nothing
 * when the stored places already match). A division that has moved to `completed` is not loaded, so its places stay.
 */
async function fixPlacings(tx: DbTransaction, rows: readonly Row[], actor: string): Promise<void> {
  const byDivision = new Map<string, Row[]>();
  for (const r of rows) byDivision.set(r.divisionId, [...(byDivision.get(r.divisionId) ?? []), r]);
  for (const [divisionId, list] of byDivision) await storeDivisionPlacings(tx, divisionId, list, actor);
}

type Row = typeof matches.$inferSelect;

const toRule = (m: Row): MatchRow => ({
  id: m.id,
  round: m.round,
  playerA: m.playerAId,
  playerB: m.playerBId,
  winnerId: m.winnerId,
  nextMatchId: m.nextMatchId,
  nextSlot: m.nextMatchSlot,
  loserNextMatchId: m.loserNextMatchId,
  loserNextSlot: m.loserNextMatchSlot,
});

/** The bracket matches of every division of the tournament that is in its playoffs, in round order. */
async function loadBracketRows(tx: DbTransaction, tournamentId: string): Promise<Row[]> {
  return tx
    .select({ m: matches })
    .from(matches)
    .innerJoin(divisions, eq(divisions.id, matches.divisionId))
    .where(and(eq(divisions.tournamentId, tournamentId), eq(divisions.stage, 'playoffs'), eq(matches.stage, 'playoff')))
    .orderBy(asc(matches.divisionId), asc(matches.round), asc(matches.id))
    .then((rows) => rows.map((r) => r.m));
}

/**
 * Runs the rule (`advance`, BRK-005 items 1-2, #379) over every decided bracket match, in round order, and returns
 * the slots it would fill. A decided match whose slots are already filled changes nothing; a match whose linked slot
 * holds someone else (a corrected winner, SCO-012, BRK-005 item 3) is refused by the rule and left alone here.
 */
function plan(rows: readonly Row[]): AdvanceOutcome {
  const filled: AdvanceOutcome['filled'] = [];
  const ready: string[] = [];
  const byDivision = new Map<string, Row[]>();
  for (const r of rows) byDivision.set(r.divisionId, [...(byDivision.get(r.divisionId) ?? []), r]);
  for (const list of byDivision.values()) {
    let state: readonly MatchRow[] = list.map(toRule);
    for (const m of list) {
      if (m.winnerId === null || !(DECIDED as readonly string[]).includes(m.status)) continue;
      const result = advance(state, m.id, m.winnerId);
      if (!result.ok || !result.changed) continue;
      state = result.rows;
      for (const f of result.filled) filled.push({ ...f, fromMatchId: m.id });
      ready.push(...result.ready);
    }
  }
  return { filled, ready };
}

/**
 * BRK-005 items 1 and 2 (#422): fills the next slots of every bracket match that has been decided. The winner goes to
 * the linked slot of the next match; from a semi-final, the loser goes to the third-place match. A match whose two
 * players are now known stays `scheduled` and enters the dealing order: the table queues are refilled
 * (`refillTableQueues`, TAB-002), which sends its own `queue` and `match` events.
 *
 * Runs in the caller's transaction, so the slots are filled in the same transaction as the finish, walkover or
 * retirement that decided the match. The scoring end paths call it (#903: `closeLiveMatch` for a finish or a
 * retirement, `recordWalkoverInTx`, `recordWithdrawalWalkovers`, a correction; and a duplicate merge) after the final
 * status is written and before their `bracket` refresh (`emitBracketChanged`, which only sends the event).
 *
 * Safe to repeat: the rule fills only empty slots, so a second call changes nothing and writes nothing. With nothing to
 * fill it takes no lock and writes nothing. Otherwise it takes the queue lock (`lockTableQueues`, the lock the finish
 * already holds) before it updates any match row, re-reads the rows and fills each empty slot with a guarded update
 * (the slot must still be empty), raising the match version (a referee holding the old version must reload). One audit
 * entry `playoffs.advance` per filled slot, ids only.
 *
 * Then, in the same transaction, the placings of each division in its playoffs are fixed from its bracket (BRK-006
 * item 1, `fixPlacings`): once the final and the third-place match are decided, places 1 to 4 are stored.
 */
export async function advanceDecidedMatches(
  tx: DbTransaction,
  tournamentId: string,
  actor = 'system',
): Promise<AdvanceOutcome> {
  const first = await loadBracketRows(tx, tournamentId);
  if (plan(first).filled.length === 0) {
    await fixPlacings(tx, first, actor);
    return { filled: [], ready: [] };
  }

  await lockTableQueues(tx, tournamentId);
  const outcome = plan(await loadBracketRows(tx, tournamentId));
  const applied: AdvanceOutcome['filled'] = [];
  for (const f of outcome.filled) {
    const column = f.slot === 'A' ? matches.playerAId : matches.playerBId;
    const [row] = await tx
      .update(matches)
      .set({ ...(f.slot === 'A' ? { playerAId: f.playerId } : { playerBId: f.playerId }), version: sql`${matches.version} + 1`, updatedAt: new Date() })
      .where(and(eq(matches.id, f.matchId), isNull(column)))
      .returning({ id: matches.id });
    if (!row) continue;
    applied.push(f);
    await auditService.record(tx as unknown as Db, {
      who: actor,
      what: 'playoffs.advance',
      matchId: f.matchId,
      playerId: f.playerId,
      before: { matchId: f.matchId, slot: f.slot, playerId: null },
      after: { matchId: f.matchId, slot: f.slot, playerId: f.playerId, as: f.as, fromMatchId: f.fromMatchId },
    });
  }
  const appliedIds = new Set(applied.map((f) => f.matchId));
  const ready = outcome.ready.filter((id) => appliedIds.has(id));
  if (ready.length > 0) await refillTableQueues(tx, { tournamentId, actorWho: actor });
  await fixPlacings(tx, await loadBracketRows(tx, tournamentId), actor);
  return { filled: applied, ready };
}
