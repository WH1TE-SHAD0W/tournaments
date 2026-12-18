import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import { toCsv } from '../admin/service.js';
import { divisionsService } from '../divisions/service.js';
import { playoffsService } from '../playoffs/service.js';
import { getTournamentSummary } from '../tournament/service.js';
import { loadDivisionExportLabels } from './labels.js';

/** The export language is the only thing the server chooses; the strings come from locales/<language>/exports.json. */
export const defaultExportLanguage = 'sk';

const collator = new Intl.Collator('sk');

export interface PlacedPlayer {
  place: number;
  name: string;
}

/**
 * What every division export is built from: the tournament's name, date and venue, the division's name and its
 * final placings, ordered by place, then by name in Slovak order (I18N-005). Names and places only (ADM-007 item 3,
 * PRV-001): the player's id stays here, and age, sex, phone, email and tokens are never read.
 *
 * The placings come from the playoffs service (BRK-006): they exist once the final and the third-place match are
 * decided (`fixed`) or the division is complete (`completed`). Before that the export is refused with
 * 409 `INVALID_STATE` (field `placings`); an unknown division is a 404.
 */
export interface DivisionResults {
  tournament: { name: string; date: string; venue: string };
  division: { id: string; name: string };
  placings: PlacedPlayer[];
}

export async function loadDivisionResults(db: Db, divisionId: string): Promise<DivisionResults> {
  const tournament = await getTournamentSummary(db);
  if (!tournament) throw new AppError(404, ERROR_CODES.NOT_FOUND);
  const division = (await divisionsService.listDivisions(db, tournament.id)).find((d) => d.id === divisionId);
  if (!division) throw new AppError(404, ERROR_CODES.NOT_FOUND);
  const view = await playoffsService.getFinalPlacings(db, divisionId);
  if (view.status !== 'fixed' && view.status !== 'completed') throw new AppError(409, ERROR_CODES.INVALID_STATE, 'placings');
  const placings = view.placings
    .map((p) => ({ place: p.place, name: p.name }))
    .sort((a, b) => a.place - b.place || collator.compare(a.name, b.name));
  return {
    tournament: { name: tournament.name, date: tournament.date, venue: tournament.venue },
    division: { id: division.id, name: division.name },
    placings,
  };
}

/** The division's name as an ASCII file-name part: diacritics dropped, anything else a hyphen ("Muži 18–35" → "muzi-18-35"). */
export function fileSlug(name: string): string {
  const slug = name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'kategoria';
}

export interface ExportFile {
  filename: string;
  body: string | Uint8Array;
}

/**
 * ADM-007 items 1 and 3, I18N-003 item 2: the division's final placings as CSV, with Slovak headers, UTF-8 with a
 * BOM and `;` between cells (the matches export's format). One row per placed player: division, place, name.
 */
export async function exportPlacingsCsv(db: Db, divisionId: string, language: string = defaultExportLanguage): Promise<ExportFile> {
  const labels = loadDivisionExportLabels(language).placings;
  const results = await loadDivisionResults(db, divisionId);
  const header = [labels.headers.division, labels.headers.place, labels.headers.name];
  const rows = results.placings.map((p) => [results.division.name, p.place, p.name]);
  return { filename: `${labels.filename}-${fileSlug(results.division.name)}.csv`, body: toCsv([header, ...rows]) };
}

export const exportsService = { loadDivisionResults, exportPlacingsCsv };
