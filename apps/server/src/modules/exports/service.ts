import { poolDivisionName } from '@tournaments/rules';
import { createHash } from 'node:crypto';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import { toCsv } from '../admin/service.js';
import { divisionsService } from '../divisions/service.js';
import { playoffsService } from '../playoffs/service.js';
import { getTournamentSummary } from '../tournament/service.js';
import { tournamentOf } from '../../lib/tournament-scope.js';
import { loadDivisionExportLabels } from './labels.js';
import { COLORS, FONT, brandWidth, createA4, drawBrand, fill, formatSlovakDate } from './pdf.js';
import type { BlobStore } from '../../lib/blob-store.js';
import { getDiplomaTemplate, type DiplomaTemplate } from './diploma-templates/service.js';
import { createDiplomaDocument, renderDiplomaPage, type DiplomaBackground } from './diploma-templates/render.js';
import type { DiplomaPlaceNumber } from './diploma-templates/places.js';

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
  tournament: { id: string; name: string; date: string; venue: string };
  division: { id: string; name: string };
  placings: PlacedPlayer[];
}

export async function loadDivisionResults(db: Db, divisionId: string): Promise<DivisionResults> {
  // The division's own tournament (ADM-011 item 3), not the oldest one.
  const tournamentId = await tournamentOf(db, 'division', divisionId);
  const tournament = tournamentId === null ? null : await getTournamentSummary(db, tournamentId);
  if (!tournament) throw new AppError(404, ERROR_CODES.NOT_FOUND);
  const division = (await divisionsService.listDivisions(db, tournament.id)).find((d) => d.id === divisionId);
  if (!division) throw new AppError(404, ERROR_CODES.NOT_FOUND);
  const view = await playoffsService.getFinalPlacings(db, divisionId);
  if (view.status !== 'fixed' && view.status !== 'completed') throw new AppError(409, ERROR_CODES.INVALID_STATE, 'placings');
  const placings = view.placings
    .map((p) => ({ place: p.place, name: p.name }))
    .sort((a, b) => a.place - b.place || collator.compare(a.name, b.name));
  return {
    tournament: { id: tournament.id, name: tournament.name, date: tournament.date, venue: tournament.venue },
    division: { id: division.id, name: poolDivisionName(division.name, division.pool) },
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
  body: string | Uint8Array<ArrayBuffer>;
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

/** The line under the brand: tournament name, Slovak date and venue (I18N-003). */
function eventLine(results: DivisionResults): string {
  return [results.tournament.name, formatSlovakDate(results.tournament.date), results.tournament.venue].filter(Boolean).join('  ·  ');
}

/**
 * ADM-007 items 2 and 3, I18N-003 item 2, I18N-004: the division's results as an A4 portrait PDF in Slovak: the brand,
 * the tournament's name, date and venue, the division and its final placings (place and name). Text is real text in
 * the embedded Geist font, so every diacritic renders and can be searched and copied.
 */
export async function exportResultsPdf(db: Db, divisionId: string, language: string = defaultExportLanguage): Promise<ExportFile> {
  const labels = loadDivisionExportLabels(language);
  const results = await loadDivisionResults(db, divisionId);
  const { doc, finish } = createA4(`${labels.results.title} — ${results.division.name}`);
  doc.addPage();
  const left = doc.page.margins.left;
  const width = doc.page.width - left - doc.page.margins.right;

  drawBrand(doc, labels.document.brand, left, 48, 16);
  doc.font(FONT.regular).fontSize(10).fillColor(COLORS.muted).text(eventLine(results), left, 96, { width });
  doc.font(FONT.bold).fontSize(30).fillColor(COLORS.foreground).text(labels.results.title, left, 124, { width });
  doc.font(FONT.bold).fontSize(18).fillColor(COLORS.primary).text(results.division.name, left, doc.y + 2, { width });

  let y = doc.y + 28;
  doc.font(FONT.bold).fontSize(10).fillColor(COLORS.muted).text(labels.results.placingsHeading.toLocaleUpperCase('sk'), left, y, { width, characterSpacing: 0.6 });
  y = doc.y + 12;
  const placeWidth = 80;
  doc.font(FONT.regular).fontSize(9).fillColor(COLORS.muted);
  doc.text(labels.results.headers.place, left, y, { width: placeWidth });
  doc.text(labels.results.headers.name, left + placeWidth, y, { width: width - placeWidth });
  y = doc.y + 6;
  doc.moveTo(left, y).lineTo(left + width, y).lineWidth(1).strokeColor(COLORS.border).stroke();

  for (const p of results.placings) {
    const rowTop = y + 10;
    doc.font(FONT.bold).fontSize(16).fillColor(p.place <= 3 ? COLORS.primary : COLORS.muted)
      .text(fill(labels.results.place, { place: p.place }), left, rowTop, { width: placeWidth });
    doc.font(FONT.regular).fontSize(14).fillColor(COLORS.foreground).text(p.name, left + placeWidth, rowTop + 2, { width: width - placeWidth });
    y = Math.max(doc.y, rowTop + 20) + 10;
    doc.moveTo(left, y).lineTo(left + width, y).lineWidth(0.5).strokeColor(COLORS.border).stroke();
  }

  return { filename: `${labels.results.filename}-${fileSlug(results.division.name)}.pdf`, body: await finish() };
}

/** ADM-008 item 2: the places that get a diploma (the top three per division). */
export const DIPLOMA_PLACES = 3;

/**
 * ADM-008, I18N-003 item 2, I18N-004: one A4 portrait diploma page per player placed 1 to 3 in the division, in
 * Slovak, with the tournament name, date (and venue), division, placing and player name, in place order. No v0 design
 * exists for a diploma, so it is composed from the prototype's parts (ADR 0015): the brand mark, Geist, the light
 * theme's colours and the orange accent as a frame. Names and placings only (ADM-007 item 3).
 */
export async function exportDiplomasPdf(
  db: Db,
  divisionId: string,
  language: string = defaultExportLanguage,
  options: { store?: BlobStore | null } = {},
): Promise<ExportFile> {
  const labels = loadDivisionExportLabels(language);
  const results = await loadDivisionResults(db, divisionId);
  const placed = results.placings.filter((p) => p.place <= DIPLOMA_PLACES);
  // ADM-016 item 1: the tournament's uploaded template when it has one, else ADM-008's built-in layout.
  const template = await getDiplomaTemplate(db, results.tournament.id);
  if (template) {
    return {
      filename: `${labels.diplomas.filename}-${fileSlug(results.division.name)}.pdf`,
      body: await printOnTemplate(template, options.store ?? null, placed, `${labels.diplomas.title} — ${results.division.name}`),
    };
  }
  const { doc, finish } = createA4(`${labels.diplomas.title} — ${results.division.name}`);
  const when = [formatSlovakDate(results.tournament.date), results.tournament.venue].filter(Boolean).join('  ·  ');

  for (const p of placed) {
    doc.addPage({ size: 'A4', layout: 'portrait', margin: 72 }); // options replace the document's, so the size is given again
    const { width: pageWidth, height: pageHeight } = doc.page;
    const left = 72;
    const width = pageWidth - 2 * left;
    const centred = { width, align: 'center' as const };

    doc.rect(28, 28, pageWidth - 56, pageHeight - 56).lineWidth(3).strokeColor(COLORS.primary).stroke();
    doc.rect(38, 38, pageWidth - 76, pageHeight - 76).lineWidth(0.75).strokeColor(COLORS.border).stroke();

    const brandSize = 24;
    drawBrand(doc, labels.document.brand, (pageWidth - brandWidth(doc, labels.document.brand, brandSize)) / 2, 96, brandSize);
    doc.font(FONT.bold).fontSize(12).fillColor(COLORS.muted)
      .text(results.tournament.name.toLocaleUpperCase('sk'), left, 160, { ...centred, characterSpacing: 1 });

    doc.font(FONT.bold).fontSize(60).fillColor(COLORS.foreground)
      .text(labels.diplomas.title.toLocaleUpperCase('sk'), left, 250, { ...centred, characterSpacing: 4 });
    doc.font(FONT.bold).fontSize(28).fillColor(COLORS.primary)
      .text(fill(labels.diplomas.place, { place: p.place }), left, doc.y + 18, centred);

    doc.moveTo(pageWidth / 2 - 40, doc.y + 36).lineTo(pageWidth / 2 + 40, doc.y + 36).lineWidth(2).strokeColor(COLORS.primary).stroke();
    doc.font(FONT.bold).fontSize(36).fillColor(COLORS.foreground).text(p.name, left, doc.y + 70, centred);
    doc.font(FONT.regular).fontSize(16).fillColor(COLORS.muted)
      .text(fill(labels.diplomas.division, { division: results.division.name }), left, doc.y + 14, centred);

    doc.font(FONT.regular).fontSize(12).fillColor(COLORS.muted).text(when, left, pageHeight - 130, centred);
  }

  return { filename: `${labels.diplomas.filename}-${fileSlug(results.division.name)}.pdf`, body: await finish() };
}

/**
 * A template that cannot be printed; its name is the reason (no store, a file missing, a file changed), so the
 * error log tells them apart. The client gets `500 INTERNAL_ERROR`, never the reason.
 */
export class DiplomaTemplateUnavailableError extends Error {
  constructor(reason: 'DIPLOMA_TEMPLATE_STORE_MISSING' | 'DIPLOMA_TEMPLATE_FILE_MISSING' | 'DIPLOMA_TEMPLATE_FILE_CHANGED') {
    super(reason);
    this.name = reason;
  }
}

/**
 * ADM-016 items 1 to 4: one page per placed player on that place's uploaded diploma. Each file is read once from the
 * file store and checked against its stored sha256. A template whose files cannot be read fails the export (500,
 * reported) rather than printing ADM-008's layout instead without saying so. Never calls Gemini.
 */
async function printOnTemplate(
  template: DiplomaTemplate,
  store: BlobStore | null,
  placed: PlacedPlayer[],
  title: string,
): Promise<Uint8Array<ArrayBuffer>> {
  if (!store) throw new DiplomaTemplateUnavailableError('DIPLOMA_TEMPLATE_STORE_MISSING');
  const backgrounds = new Map<DiplomaPlaceNumber, DiplomaBackground>();
  const backgroundFor = async (place: DiplomaPlaceNumber): Promise<DiplomaBackground> => {
    const known = backgrounds.get(place);
    if (known) return known;
    const entry = template.places[String(place) as '1' | '2' | '3'];
    const file = await store.get(entry.storageKey);
    if (!file) throw new DiplomaTemplateUnavailableError('DIPLOMA_TEMPLATE_FILE_MISSING');
    if (createHash('sha256').update(file.body).digest('hex') !== entry.sha256) {
      throw new DiplomaTemplateUnavailableError('DIPLOMA_TEMPLATE_FILE_CHANGED');
    }
    const background = { contentType: entry.contentType, bytes: file.body };
    backgrounds.set(place, background);
    return background;
  };
  const { doc, font } = await createDiplomaDocument(title);
  for (const p of placed) {
    const place = p.place as DiplomaPlaceNumber;
    const entry = template.places[String(place) as '1' | '2' | '3'];
    await renderDiplomaPage(doc, await backgroundFor(place), entry, p.name, font);
  }
  const bytes = await doc.save();
  return new Uint8Array(bytes);
}

export const exportsService = { loadDivisionResults, exportPlacingsCsv, exportResultsPdf, exportDiplomasPdf };
