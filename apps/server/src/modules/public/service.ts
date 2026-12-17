import { eq } from 'drizzle-orm';
import type { Db } from '../../lib/db.js';
import { tournaments } from '../tournament/schema.js';
import { divisionsService } from '../divisions/service.js';
import { publicTournamentSchema, type PublicTournament } from './schemas.js';

const TOURNAMENT_ID = 'current';
const collator = new Intl.Collator('sk');

/**
 * PLT-002 AC1: the public tournament summary. Read only: unlike `getOrCreateTournament` it never
 * inserts, so an anonymous request cannot create a tournament. Returns `null` when none exists.
 * Each field is copied explicitly; settings, key hashes and the PIN version are never selected.
 */
export async function getPublicTournament(db: Db): Promise<PublicTournament | null> {
  const [row] = await db
    .select({ name: tournaments.name, date: tournaments.date, venue: tournaments.venue })
    .from(tournaments)
    .where(eq(tournaments.id, TOURNAMENT_ID))
    .limit(1);
  if (!row) return null;

  const divisionRows = await divisionsService.listDivisions(db, TOURNAMENT_ID);
  // Divisions have no defined order: Slovak alphabetical (Intl.Collator('sk')), id as tiebreaker.
  const sorted = [...divisionRows].sort((a, b) => collator.compare(a.name, b.name) || collator.compare(a.id, b.id));

  return publicTournamentSchema.parse({
    name: row.name,
    date: row.date,
    venue: row.venue,
    divisions: sorted.map((d) => ({ id: d.id, name: d.name, stage: d.stage })),
  });
}
