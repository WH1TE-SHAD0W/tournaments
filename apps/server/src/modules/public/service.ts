import { compareDivisions, poolDivisionName } from '@tournaments/rules';
import type { Db } from '../../lib/db.js';
import { getTournamentSummary } from '../tournament/service.js';
import { resolveSupport, resolveTvTimeoutIcon } from '../tournament/validation.js';
import { divisionsService } from '../divisions/service.js';
import type { PublicTournament } from './schemas.js';

const collator = new Intl.Collator('sk');

/**
 * PLT-002 AC1: the public tournament summary. Read only: `getTournamentSummary` never inserts
 * (unlike `getOrCreateTournament`), so an anonymous request cannot create a tournament. Returns
 * `null` when none exists. The tournament query selects only id, name, date and venue. The divisions
 * service returns whole division rows, but only id, name and stage are copied into the response.
 */
export async function getPublicTournament(db: Db, tournamentId?: string): Promise<PublicTournament | null> {
  const row = await getTournamentSummary(db, tournamentId);
  if (!row) return null;

  const divisionRows = await divisionsService.listDivisions(db, row.id);
  // DIV-015 item 8: the normal categories first, then the SSTZ ones, each in the divisions screen's order; id as tiebreaker.
  const sorted = [...divisionRows].sort((a, b) => compareDivisions(a, b) || collator.compare(a.id, b.id));

  return {
    name: row.name,
    date: row.date,
    venue: row.venue,
    divisions: sorted.map((d) => ({ id: d.id, name: poolDivisionName(d.name, d.pool), stage: d.stage })),
    tvTimeoutIcon: resolveTvTimeoutIcon(row.settings),
    support: resolveSupport(row.settings),
    // REG-001 item 6, DSH-012 items 6-8: whether the registration window is open, a yes or no only.
    registrationOpen: row.registrationOpen,
    // DET-009 item 1: whether the form must say that names are looked up in the SSTZ register, a yes or no only.
    registerCheck: row.detectionOn,
    anyCompleted: divisionRows.some((d) => d.stage === 'completed'),
  };
}

export { getPublicPlayerPage } from './player-page.js';
// BRK-006 item 4 (#1321): the playoffs module takes a small division's placings from the same ranked table.
export { getPublicStandings } from './standings.js';
