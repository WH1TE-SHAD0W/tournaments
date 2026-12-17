import { and, eq, inArray, ne, or } from 'drizzle-orm';
import type { DbExecutor } from '../../lib/events.js';
import { matches } from './schema.js';

/**
 * The id of a match that is in play and stops `match` from being started: one on the same table, or
 * one with a player of `match` (RUL-012 AC3: a player is never in two matches at once, and a table
 * holds one match in play). `null` when there is none. Used by the start (SCO-003) and meant for
 * undo and admin edits too.
 *
 * It only reads. The caller must hold the queue lock (`lockTableQueues`) before calling it and keep
 * it until its write, or two callers can both see "free" (see start-match.ts).
 */
export async function findInPlayConflict(
  tx: DbExecutor,
  match: { id: string; tableId: string | null; playerAId: string | null; playerBId: string | null },
): Promise<string | null> {
  const playerIds = [match.playerAId, match.playerBId].filter((id): id is string => id !== null);
  const clashes = [];
  if (match.tableId) clashes.push(eq(matches.tableId, match.tableId));
  if (playerIds.length > 0) {
    clashes.push(inArray(matches.playerAId, playerIds), inArray(matches.playerBId, playerIds));
  }
  if (clashes.length === 0) return null;
  const [row] = await tx
    .select({ id: matches.id })
    .from(matches)
    .where(and(eq(matches.status, 'in_play'), ne(matches.id, match.id), or(...clashes)))
    .limit(1);
  return row?.id ?? null;
}
