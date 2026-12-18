import { eq } from 'drizzle-orm';
import type { DbTransaction } from '../../lib/events.js';
import { divisions } from '../divisions/schema.js';
import { matches } from './schema.js';

/**
 * BRK-005 items 1-2 (#422, #903): advances the decided bracket matches of the match's tournament
 * (`playoffsService.advanceDecidedMatches`) in the caller's transaction. Every scoring path that ends a playoff match
 * (finish, retirement, walkover, a withdrawal's walkovers) and a correction call it after the final status is written
 * and BEFORE the `bracket` refresh, so the event goes out with the next slot already filled. Safe to repeat: with
 * nothing to fill it writes nothing.
 *
 * The import is dynamic: the playoffs module imports the scoring service at load time (`matchVersionSchema` in its
 * schemas, `resolveMatchBestOf`), so a static import here would close that cycle and leave its zod schemas undefined.
 */
async function advance(tx: DbTransaction, tournamentId: string): Promise<void> {
  const { playoffsService } = await import('../playoffs/service.js');
  await playoffsService.advanceDecidedMatches(tx, tournamentId);
}

/** BRK-005: advances the bracket of the match's tournament (see `advance`). */
export async function advanceBracketOfMatch(tx: DbTransaction, matchId: string): Promise<void> {
  const [row] = await tx
    .select({ tournamentId: divisions.tournamentId })
    .from(matches)
    .innerJoin(divisions, eq(divisions.id, matches.divisionId))
    .where(eq(matches.id, matchId))
    .limit(1);
  if (row) await advance(tx, row.tournamentId);
}

/** As `advanceBracketOfMatch`, when the caller already holds the tournament id. */
export async function advanceBracket(tx: DbTransaction, tournamentId: string): Promise<void> {
  await advance(tx, tournamentId);
}
