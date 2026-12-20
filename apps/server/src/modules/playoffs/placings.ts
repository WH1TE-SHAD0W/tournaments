import { createHash } from 'node:crypto';
import { and, asc, eq, inArray, isNotNull } from 'drizzle-orm';
import { finalPlacings, type FinalPlace, type FinalPlacingsRefusal, type MatchRow } from '@tournaments/rules';
import type { Db } from '../../lib/db.js';
import type { DbTransaction } from '../../lib/events.js';
import { auditService } from '../audit/service.js';
import { players } from '../registration/schema.js';
import { matches } from '../scoring/schema.js';

/** A decided bracket match: its winner counts (a cancelled match decides nothing), as in advance.ts. */
const DECIDED = ['completed', 'walkover', 'retired'] as const;

type Row = typeof matches.$inferSelect;

/** The rule's row: the winner only for a decided match. */
const toRule = (m: Row): MatchRow => ({
  id: m.id,
  round: m.round,
  playerA: m.playerAId,
  playerB: m.playerBId,
  winnerId: (DECIDED as readonly string[]).includes(m.status) ? m.winnerId : null,
  nextMatchId: m.nextMatchId,
  nextSlot: m.nextMatchSlot,
  loserNextMatchId: m.loserNextMatchId,
  loserNextSlot: m.loserNextMatchSlot,
});

export type PlacingsOutcome =
  | { ok: true; placings: { place: FinalPlace; playerId: string }[] }
  /** `group_stage_incomplete`: a division without a bracket (BRK-006 item 4) whose group matches are not all decided. */
  | { ok: false; reason: FinalPlacingsRefusal | 'group_stage_incomplete' };

/** BRK-006 item 1: the division's placings from its stored bracket rows (`finalPlacings`, packages/rules). */
export function placingsOf(bracketRows: readonly Row[]): PlacingsOutcome {
  const r = finalPlacings(bracketRows.map(toRule));
  return r.ok ? { ok: true, placings: r.placings.map((p) => ({ place: p.place, playerId: p.playerId })) } : r;
}

/** One division's bracket matches, in round order. */
export async function loadDivisionBracket(db: Db | DbTransaction, divisionId: string): Promise<Row[]> {
  return (db as Db)
    .select()
    .from(matches)
    .where(and(eq(matches.divisionId, divisionId), eq(matches.stage, 'playoff')))
    .orderBy(asc(matches.round), asc(matches.id));
}

/**
 * BRK-006 item 1: makes the stored `players.final_placing` of one division match its bracket. With the final and the
 * third-place match decided, the players placed 1 to 4 get their place and any other player of the division that
 * holds one loses it (a corrected result, SCO-012); while the bracket is not decided, no player of the division holds
 * a place. Writes only what differs, so a repeat writes nothing; one audit entry `playoffs.final_placings` per call
 * that changed something, ids only. Runs in the caller's transaction.
 */
export async function storeDivisionPlacings(
  tx: Db | DbTransaction,
  divisionId: string,
  bracketRows: readonly Row[],
  actor: string,
): Promise<PlacingsOutcome> {
  const outcome = placingsOf(bracketRows);
  await writePlacings(tx, divisionId, outcome.ok ? outcome.placings : [], actor);
  return outcome;
}

/**
 * Makes the stored `players.final_placing` of one division exactly `placings` (BRK-006 items 1 and 4): the listed
 * players get their place and any other player of the division that holds one loses it. Writes only what differs, so
 * a repeat writes nothing; one audit entry `playoffs.final_placings` per call that changed something, ids only. Runs in
 * the caller's transaction.
 */
export async function writePlacings(
  tx: Db | DbTransaction,
  divisionId: string,
  placings: readonly { place: number; playerId: string }[],
  actor: string,
): Promise<void> {
  const t = tx as Db;
  const wanted = new Map<string, number>(placings.map((p) => [p.playerId, p.place]));
  const ids = [...wanted.keys()];
  const held = await t
    .select({ id: players.id, finalPlacing: players.finalPlacing })
    .from(players)
    .where(and(eq(players.divisionId, divisionId), isNotNull(players.finalPlacing)));
  const placed = ids.length > 0
    ? await t.select({ id: players.id, finalPlacing: players.finalPlacing }).from(players).where(inArray(players.id, ids))
    : [];
  const current = new Map<string, number | null>([...held, ...placed].map((p) => [p.id, p.finalPlacing]));

  const before: { playerId: string; place: number | null }[] = [];
  const after: { playerId: string; place: number | null }[] = [];
  for (const [playerId, place] of current) {
    const target = wanted.get(playerId) ?? null;
    if (place === target) continue;
    before.push({ playerId, place });
    after.push({ playerId, place: target });
  }
  if (after.length === 0) return;

  // Clear first, then set: the places of two players can swap without passing through a duplicate.
  const clear = after.filter((c) => current.get(c.playerId) !== null).map((c) => c.playerId);
  if (clear.length > 0) await t.update(players).set({ finalPlacing: null }).where(inArray(players.id, clear));
  for (const c of after) {
    if (c.place !== null) await t.update(players).set({ finalPlacing: c.place }).where(eq(players.id, c.playerId));
  }
  await auditService.record(t, {
    who: actor,
    divisionId,
    what: 'playoffs.final_placings',
    before: { divisionId, placings: before },
    after: { divisionId, placings: after },
  });
}

/** The fingerprint the completion must echo: the division, its stage and the placings. Ids only. */
export function placingsVersion(divisionId: string, stage: string, outcome: PlacingsOutcome): string | null {
  if (!outcome.ok) return null;
  const ordered = outcome.placings.map((p) => [p.place, p.playerId]);
  return createHash('sha256').update(JSON.stringify(['placings', divisionId, stage, ordered])).digest('hex').slice(0, 32);
}
