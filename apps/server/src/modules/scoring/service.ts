import type { Db } from '../../lib/db.js';
import { divisions } from '../divisions/schema.js';
import { tournaments } from '../tournament/schema.js';
import { matches, type NewMatch } from './schema.js';
import { eq } from 'drizzle-orm';

/**
 * Resolves the best-of match format for a given division, stage, and round,
 * taking into account tournament setup matchFormats and division bestOfOverrides (DIV-010).
 */
export async function resolveMatchBestOf(
  db: Db,
  divisionId: string,
  stage: 'group' | 'playoff',
  round: number
): Promise<number> {
  const [div] = await db.select().from(divisions).where(eq(divisions.id, divisionId)).limit(1);
  if (!div) {
    return 3;
  }
  const [tourn] = await db.select().from(tournaments).where(eq(tournaments.id, div.tournamentId)).limit(1);

  let bestOf = 3;

  try {
    const tourSettings = tourn?.settings ? JSON.parse(tourn.settings) : {};
    const matchFormats = tourSettings.matchFormats || {};

    if (stage === 'group') {
      if (typeof matchFormats.group === 'number') {
        bestOf = matchFormats.group;
      }
    } else if (stage === 'playoff') {
      const playoffRounds = matchFormats.playoffRounds || {};
      const roundKey = String(round);
      if (playoffRounds[roundKey] !== undefined && typeof playoffRounds[roundKey] === 'number') {
        bestOf = playoffRounds[roundKey];
      } else if (typeof matchFormats.playoff === 'number') {
        bestOf = matchFormats.playoff;
      }
    }

    const divOverrides = div.bestOfOverrides ? JSON.parse(div.bestOfOverrides) : {};
    if (stage === 'group') {
      if (typeof divOverrides.group === 'number') {
        bestOf = divOverrides.group;
      }
    } else if (stage === 'playoff') {
      const divPlayoffRounds = divOverrides.playoffRounds || {};
      const roundKey = String(round);
      if (divPlayoffRounds[roundKey] !== undefined && typeof divPlayoffRounds[roundKey] === 'number') {
        bestOf = divPlayoffRounds[roundKey];
      } else if (typeof divOverrides.playoff === 'number') {
        bestOf = divOverrides.playoff;
      }
    }
  } catch {
    // fallback to default 3 on parse error
  }

  return bestOf;
}

/**
 * Creates a match, stamping its best-of format when created (DIV-010 AC3).
 */
export async function createMatch(
  db: Db,
  input: Omit<NewMatch, 'bestOf'> & { bestOf?: number }
): Promise<typeof matches.$inferSelect> {
  let bestOf = input.bestOf;
  if (bestOf === undefined && input.divisionId && input.stage && input.round !== undefined) {
    bestOf = await resolveMatchBestOf(db, input.divisionId, input.stage as 'group' | 'playoff', input.round);
  }
  const [created] = await db.insert(matches).values({
    ...input,
    bestOf: bestOf ?? 3,
  }).returning();
  return created;
}

// The match-version guard for the other scoring endpoints and modules (ADR 0011). The state reader
// and the error body types stay private to this module.
export {
  MatchConflictError,
  matchVersionSchema,
  matchVersionBodySchema,
  withMatchVersion,
  nextMatchVersion,
  updateMatchGuarded,
  runMatchMutation,
  type MatchMutationResult,
} from './match-version.js';
