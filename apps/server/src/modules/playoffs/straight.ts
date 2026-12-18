import { createHash, randomInt } from 'node:crypto';
import { and, eq, inArray, or } from 'drizzle-orm';
import { z } from 'zod';
import { MAX_SEED, drawBracketOrder, previewBracket, swapBracketSeeds, type BracketQualifier } from '@tournaments/rules';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import { auditService } from '../audit/service.js';
import { divisions, type Division } from '../divisions/schema.js';
import { goesStraightToBracket } from '../divisions/service.js';
import { emitBracketChanged, emitQueueChanged } from '../live/service.js';
import { players } from '../registration/schema.js';
import { matches } from '../scoring/schema.js';
import type { BracketPreviewView, PreviewQualifier } from './service.js';

/**
 * Straight to the bracket (DIV-005 item 4, BRK-004 items 4 to 6, #893): a division of 2 to 5 players with no group
 * stage. The admin draws a random seed order (RUL-006 item 1), may swap players between seed positions, and confirms
 * the bracket in the chosen mode like any other (BRK-004 item 3). Manual changes are refused while a bracket match is
 * started or finished (item 6); the lock is computed from the match statuses, never stored.
 */

/**
 * The drawn order, stored as one entry of the division's draw envelope (`divisions.tie_draw`, `{version: 1, draws}`),
 * next to the tie draws of a group stage (a straight division has none): the seed it was drawn with and the player
 * ids in seed order, ids only. Manual swaps rewrite `order`; the seed stays the draw's.
 */
const bracketDrawSchema = z
  .object({
    kind: z.literal('bracket_draw'),
    seed: z.number().int().min(0).max(MAX_SEED),
    order: z.array(z.string().min(1)).min(2).max(64),
  })
  .strict();
type BracketDraw = z.infer<typeof bracketDrawSchema>;

const envelopeSchema = z.object({ version: z.literal(1), draws: z.array(z.unknown()) });

/** The stored straight-bracket draw, or null (none yet, or the column is not the envelope). */
export function readBracketDraw(raw: unknown): BracketDraw | null {
  const env = envelopeSchema.safeParse(raw);
  if (!env.success) return null;
  for (const entry of env.data.draws) {
    const one = bracketDrawSchema.safeParse(entry);
    if (one.success) return one.data;
  }
  return null;
}

/** The envelope with the straight-bracket draw replaced; every other entry is kept as it was. */
function writeBracketDraw(raw: unknown, draw: BracketDraw): { version: 1; draws: unknown[] } {
  const env = envelopeSchema.safeParse(raw);
  if (raw !== null && raw !== undefined && !env.success) throw new AppError(409, ERROR_CODES.INVALID_STATE, 'tieDraw');
  const others = env.success ? env.data.draws.filter((d) => !bracketDrawSchema.safeParse(d).success) : [];
  return { version: 1, draws: [...others, draw] };
}

/** Statuses of a started or finished match: while a bracket match has one, the bracket is locked (BRK-004 item 6). */
const LOCKING = ['in_play', 'completed', 'walkover', 'retired'] as const;

/** The division when it goes straight to its bracket, otherwise null. A division that does not exist is a 404. */
export async function straightDivision(db: Db, divisionId: string): Promise<Division | null> {
  const [division] = await db.select().from(divisions).where(eq(divisions.id, divisionId)).limit(1);
  if (!division) throw new AppError(404, ERROR_CODES.NOT_FOUND);
  if (division.stage === 'pool') return null;
  return (await goesStraightToBracket(db, division)) ? division : null;
}

async function playoffRows(db: Db, divisionId: string) {
  return db
    .select({ id: matches.id, status: matches.status, playerAId: matches.playerAId, playerBId: matches.playerBId, tableId: matches.tableId })
    .from(matches)
    .where(and(eq(matches.divisionId, divisionId), eq(matches.stage, 'playoff')));
}

/** The fingerprint a confirmation or a swap must echo: the stage and the seed order. Ids only. */
function straightVersion(divisionId: string, stage: string, order: readonly string[]): string {
  return createHash('sha256').update(JSON.stringify(['straight', divisionId, stage, order])).digest('hex').slice(0, 32);
}

async function activePlayers(db: Db, division: Division): Promise<Array<{ id: string; name: string }>> {
  return db
    .select({ id: players.id, name: players.name })
    .from(players)
    .where(and(eq(players.divisionId, division.id), eq(players.status, 'active')));
}

async function namesOf(db: Db, ids: readonly string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await db.select({ id: players.id, name: players.name }).from(players).where(inArray(players.id, [...ids]));
  return new Map(rows.map((r) => [r.id, r.name]));
}

/**
 * BRK-004 items 4 to 6: the preview of a straight division. Before the confirmation: `not_drawn` until a draw exists
 * for exactly the current active players (a player who joined or left since needs a new draw), then the bracket in
 * both modes from the drawn order. After it: the order as it now stands, `confirmed`, and whether a swap is still
 * allowed (`straight.locked`). Names for the admin only.
 */
export async function straightPreview(db: Db, division: Division): Promise<BracketPreviewView> {
  const draw = readBracketDraw(division.tieDraw);
  const rows = await playoffRows(db, division.id);
  const confirmed = rows.length > 0 || division.stage === 'playoffs' || division.stage === 'completed';
  const locked = rows.some((r) => (LOCKING as readonly string[]).includes(r.status));
  const base: BracketPreviewView = {
    divisionId: division.id, status: 'settled', canConfirm: false, blocker: null, defaultMode: division.bracketMode,
    version: null, qualifiers: [], countsSameInBothModes: null, players: [], brackets: null,
    straight: { drawn: draw !== null, locked, confirmed },
  };
  const qualifiersOf = (order: readonly string[], names: Map<string, string>): PreviewQualifier[] =>
    order.map((playerId, i) => ({ seed: i + 1, playerId, name: names.get(playerId) ?? '', groupId: '', groupName: '' }));

  if (confirmed) {
    if (!draw) return { ...base, status: 'confirmed', blocker: 'confirmed' };
    return {
      ...base, status: 'confirmed', blocker: 'confirmed',
      version: straightVersion(division.id, division.stage, draw.order),
      qualifiers: qualifiersOf(draw.order, await namesOf(db, draw.order)),
    };
  }
  const active = await activePlayers(db, division);
  const activeIds = new Set(active.map((p) => p.id));
  const sameSet = draw !== null && draw.order.length === activeIds.size && draw.order.every((id) => activeIds.has(id));
  if (!draw || !sameSet) return { ...base, straight: { drawn: false, locked: false, confirmed: false }, blocker: 'not_drawn' };

  const names = new Map(active.map((p) => [p.id, p.name]));
  const qualifiers = qualifiersOf(draw.order, names);
  const seeded: BracketQualifier[] = qualifiers.map((q) => ({ seed: q.seed, playerId: q.playerId, groupId: null }));
  const built = previewBracket(seeded);
  if (!built.ok) return { ...base, qualifiers, blocker: built.reason };
  return {
    ...base,
    canConfirm: true,
    version: straightVersion(division.id, division.stage, draw.order),
    qualifiers,
    countsSameInBothModes: built.preview.countsSameInBothModes,
    players: [...built.preview.players],
    brackets: { byes: built.preview.brackets.byes, play_in: built.preview.brackets.play_in },
  };
}

export interface StraightDrawResult {
  divisionId: string;
  /** The player ids in seed order (seed 1 first). */
  order: string[];
}

/**
 * BRK-004 item 4: draws the seed order of a straight division at random (RUL-006 item 1) and audits it
 * (`playoffs.bracket_draw`, the seed and the order, ids only), as the group draw is. It can run again, each time a
 * fresh order, until the bracket is confirmed; then 409 `INVALID_STATE`. Fewer than two active players: 409.
 * The caller holds the division lock.
 */
export async function drawStraightBracket(tx: Db, division: Division, actor: string): Promise<StraightDrawResult> {
  const rows = await playoffRows(tx, division.id);
  if (rows.length > 0 || division.stage === 'playoffs' || division.stage === 'completed') {
    throw new AppError(409, ERROR_CODES.INVALID_STATE, 'stage');
  }
  const active = await activePlayers(tx, division);
  if (active.length < 2) throw new AppError(409, ERROR_CODES.INVALID_STATE, 'too_few_qualifiers');
  const seed = randomInt(0, 2 ** 31);
  const order = drawBracketOrder(active.map((p) => p.id), seed);
  const before = readBracketDraw(division.tieDraw);
  await tx.update(divisions).set({ tieDraw: writeBracketDraw(division.tieDraw, { kind: 'bracket_draw', seed, order }) }).where(eq(divisions.id, division.id));
  await auditService.record(tx, {
    who: actor,
    what: 'playoffs.bracket_draw',
    before: { divisionId: division.id, order: before?.order ?? null },
    after: { divisionId: division.id, seed, order },
  });
  return { divisionId: division.id, order };
}

export interface StraightSwapInput {
  seedA: number;
  seedB: number;
  version: string;
}

export interface StraightSwapResult {
  divisionId: string;
  order: string[];
  /** The bracket matches whose players changed (empty before the confirmation). */
  matchIds: string[];
}

/**
 * BRK-004 items 5 and 6: swaps the players of two seed positions of a straight division's drawn bracket, audited
 * (`playoffs.bracket_swap`). Before the confirmation only the stored order changes (the preview follows). After it,
 * the two players also change places in the created matches they stand in (a bye's player stands in a later round's
 * slot), each match's version raised, and the tables and the bracket are refreshed. Refused: 409 `MATCH_LOCKED` while
 * a bracket match is started or finished (the lock lifts by itself when none is); 409 `STALE_VERSION` when `version`
 * is not the preview's; 400 for a position outside the order; 409 `INVALID_STATE` before a draw. The caller holds the
 * division lock.
 */
export async function swapStraightBracket(tx: Db, division: Division, input: StraightSwapInput, actor: string): Promise<StraightSwapResult> {
  const draw = readBracketDraw(division.tieDraw);
  if (!draw) throw new AppError(409, ERROR_CODES.INVALID_STATE, 'not_drawn');
  const rows = await playoffRows(tx, division.id);
  if (rows.some((r) => (LOCKING as readonly string[]).includes(r.status))) throw new AppError(409, ERROR_CODES.MATCH_LOCKED);
  if (straightVersion(division.id, division.stage, draw.order) !== input.version) throw new AppError(409, ERROR_CODES.STALE_VERSION, 'version');
  const order = swapBracketSeeds(draw.order, input.seedA, input.seedB);
  if (!order) throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'seedB');
  const a = draw.order[input.seedA - 1]!;
  const b = draw.order[input.seedB - 1]!;

  const changed: string[] = [];
  const tableIds = new Set<string>();
  if (rows.length > 0) {
    const affected = await tx
      .select({ id: matches.id, version: matches.version, playerAId: matches.playerAId, playerBId: matches.playerBId, tableId: matches.tableId })
      .from(matches)
      .where(
        and(
          eq(matches.divisionId, division.id),
          eq(matches.stage, 'playoff'),
          or(inArray(matches.playerAId, [a, b]), inArray(matches.playerBId, [a, b])),
        ),
      );
    const other = (id: string | null) => (id === a ? b : id === b ? a : id);
    for (const m of affected) {
      await tx
        .update(matches)
        .set({ playerAId: other(m.playerAId), playerBId: other(m.playerBId), version: m.version + 1 })
        .where(eq(matches.id, m.id));
      changed.push(m.id);
      if (m.tableId) tableIds.add(m.tableId);
    }
  }
  await tx.update(divisions).set({ tieDraw: writeBracketDraw(division.tieDraw, { ...draw, order }) }).where(eq(divisions.id, division.id));
  await auditService.record(tx, {
    who: actor,
    what: 'playoffs.bracket_swap',
    before: { divisionId: division.id, order: draw.order },
    after: { divisionId: division.id, order, seedA: input.seedA, seedB: input.seedB, matchIds: changed },
  });
  if (rows.length > 0) {
    if (tableIds.size > 0) await emitQueueChanged(tx, [...tableIds]);
    await emitBracketChanged(tx, { tournamentId: division.tournamentId });
  }
  return { divisionId: division.id, order, matchIds: changed };
}
