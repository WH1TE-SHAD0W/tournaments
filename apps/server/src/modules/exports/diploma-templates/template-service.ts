import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { diplomaFileKey, diplomaPrefix, type BlobStore } from '../../../lib/blob-store.js';
import type { Db } from '../../../lib/db.js';
import { errorClass, errorCode } from '../../../lib/error-info.js';
import { getPinEncryptionKey } from '../../../lib/env.js';
import { AppError, ERROR_CODES } from '../../../lib/errors.js';
import { createLogger, type Logger } from '../../../lib/logger.js';
import { auditService } from '../../audit/service.js';
import { analyzeDiploma, type DiplomaAnalyzer } from './analyzer.js';
import { prepareDiplomaFile, type PreparedDiplomaFile } from './diploma-file.js';
import { DIPLOMA_PLACES, diplomaTemplatePlaceSchema, diplomaTemplatePlacesSchema, type DiplomaPlaceNumber, type DiplomaTemplatePlaces } from './places.js';
import { createDiplomaDocument, renderDiplomaPage } from './render.js';
import { deleteDiplomaTemplate, getDiplomaTemplate, saveDiplomaTemplate, type DiplomaTemplate } from './service.js';

/**
 * ADM-015 items 1, 4, 6 and 7, ADM-017 item 3: uploading, previewing, saving and deleting a tournament's diploma
 * template. The flow keeps "Gemini once per file" and "a preview before saving" together without server state:
 *
 * 1. `checkDiplomaUpload`: each of the three files is checked (item 2) and analysed once (items 3 and 4); only when
 *    all three pass are the files stored under their content keys (ADM-017 item 4). The answer is a signed draft:
 *    the three places with what Gemini found, valid for an hour, bound to the tournament. Nothing is saved.
 * 2. `renderDraftPreview`: the three diplomas with a sample name, drawn as ADM-016 prints them (item 6).
 * 3. `saveDiplomaDraft`: the signed draft becomes the template row with an audit entry in one transaction; the
 *    replaced template's files are removed afterwards.
 */

/** ADM-015 item 6: a sample name from `docs/05-slovak.md`, with diacritics. */
export const DIPLOMA_SAMPLE_NAME = 'Mária Kováčová';
/** How long a checked upload can be saved; after that it is checked again. */
export const DRAFT_TTL_MS = 60 * 60 * 1000;
/** The multipart fields of the three files. */
export const PLACE_FIELDS = { 1: 'place1', 2: 'place2', 3: 'place3' } as const;

export interface DiplomaTemplateDeps {
  store: BlobStore | null;
  analyzer: DiplomaAnalyzer | null;
  now?: () => number;
}

const unavailable = () => new AppError(503, ERROR_CODES.DIPLOMA_ANALYSIS_UNAVAILABLE);

function draftKey(): Buffer {
  // Its own HKDF label from the server's fixed key (required in production), so every instance and a restart
  // accept the same drafts; never derived from request data.
  return Buffer.from(hkdfSync('sha256', getPinEncryptionKey(), Buffer.alloc(0), 'tournaments/diploma-template/draft-v1', 32));
}

const draftPlaceSchema = diplomaTemplatePlaceSchema.omit({ storageKey: true });
const draftSchema = z
  .object({
    v: z.literal(1),
    tournamentId: z.string().min(1),
    exp: z.number().int(),
    places: z.object({ '1': draftPlaceSchema, '2': draftPlaceSchema, '3': draftPlaceSchema }).strict(),
  })
  .strict();

/** The draft carries no storage key (ADM-017 item 2): each is rebuilt from the tournament, place and checksum. */
function signDraft(tournamentId: string, places: DiplomaTemplatePlaces, now: number): string {
  const withoutKeys = Object.fromEntries(
    DIPLOMA_PLACES.map((place) => {
      const { storageKey: _key, ...rest } = places[placeKey(place)];
      void _key;
      return [String(place), rest];
    }),
  );
  const payload = Buffer.from(JSON.stringify({ v: 1, tournamentId, exp: now + DRAFT_TTL_MS, places: withoutKeys })).toString('base64url');
  const mac = createHmac('sha256', draftKey()).update(payload).digest('base64url');
  return `${payload}.${mac}`;
}

/** The places of a draft signed for this tournament and not expired; anything else is `400 VALIDATION_ERROR` `draft`. */
export function openDraft(token: unknown, tournamentId: string, now: number): DiplomaTemplatePlaces {
  const refuse = () => new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'draft');
  if (typeof token !== 'string' || token.length > 16_384) throw refuse();
  const [payload, mac, extra] = token.split('.');
  if (!payload || !mac || extra !== undefined) throw refuse();
  const expected = createHmac('sha256', draftKey()).update(payload).digest();
  const given = Buffer.from(mac, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw refuse();
  let parsed: z.infer<typeof draftSchema>;
  try {
    parsed = draftSchema.parse(JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')));
  } catch {
    throw refuse();
  }
  if (parsed.tournamentId !== tournamentId || parsed.exp < now) throw refuse();
  const places = Object.fromEntries(
    DIPLOMA_PLACES.map((place) => {
      const entry = parsed.places[placeKey(place)];
      return [String(place), { ...entry, storageKey: diplomaFileKey(tournamentId, place, entry.sha256) }];
    }),
  );
  return diplomaTemplatePlacesSchema.parse(places);
}

/**
 * A file the renderer cannot use as a background (an encrypted PDF, say) would pass the checks and fail only when
 * the diplomas are printed; refuse it now (`400 DIPLOMA_FILE_INVALID`).
 */
async function assertPrintable(file: PreparedDiplomaFile, field: string): Promise<void> {
  try {
    const { doc, font } = await createDiplomaDocument('check');
    await renderDiplomaPage(doc, { contentType: file.contentType, bytes: file.bytes }, PRINT_CHECK_STYLE, DIPLOMA_SAMPLE_NAME, font);
    await doc.save();
  } catch {
    throw new AppError(400, ERROR_CODES.DIPLOMA_FILE_INVALID, field);
  }
}

const PRINT_CHECK_STYLE = { slot: { x: 30, y: 135, width: 150, height: 25 }, color: '#000000', fontSize: 36 };

const placeKey = (place: DiplomaPlaceNumber) => String(place) as '1' | '2' | '3';

/** The template as the console reads it: no storage keys, no URLs (ADM-017 item 2). */
export function publicPlaces(places: DiplomaTemplatePlaces) {
  return Object.fromEntries(
    DIPLOMA_PLACES.map((place) => {
      const { contentType, sha256, slot, color, fontSize } = places[placeKey(place)];
      return [String(place), { contentType, sha256, slot, color, fontSize }];
    }),
  ) as Record<'1' | '2' | '3', { contentType: string; sha256: string; slot: DiplomaTemplatePlaces['1']['slot']; color: string; fontSize: number }>;
}

/** What the audit log keeps of a template: places, types and checksums, never file contents (ADM-015 item 7). */
function auditView(places: DiplomaTemplatePlaces | null) {
  if (!places) return null;
  return {
    places: Object.fromEntries(
      DIPLOMA_PLACES.map((place) => [String(place), { contentType: places[placeKey(place)].contentType, sha256: places[placeKey(place)].sha256 }]),
    ),
  };
}

const storageKeys = (places: DiplomaTemplatePlaces | null | undefined) =>
  new Set(places ? DIPLOMA_PLACES.map((place) => places[placeKey(place)].storageKey) : []);

/**
 * Step 1 (ADM-015 items 1 to 5): checks and analyses the three files, stores them and answers a signed draft.
 * A refusal of any file stores nothing; if storing fails part way, the files this upload added are removed again.
 */
export async function checkDiplomaUpload(
  db: Db,
  tournamentId: string,
  files: Record<DiplomaPlaceNumber, Uint8Array>,
  deps: DiplomaTemplateDeps,
) {
  if (!deps.store || !deps.analyzer) throw unavailable();
  const prepared = new Map<DiplomaPlaceNumber, PreparedDiplomaFile>();
  for (const place of DIPLOMA_PLACES) {
    const file = await prepareDiplomaFile(files[place], { field: PLACE_FIELDS[place] });
    await assertPrintable(file, PLACE_FIELDS[place]);
    prepared.set(place, file);
  }
  const places = {} as Record<'1' | '2' | '3', DiplomaTemplatePlaces['1']>;
  for (const place of DIPLOMA_PLACES) {
    const file = prepared.get(place)!;
    // ADM-015 item 5: only the artwork is sent, once per file.
    const analysis = await analyzeDiploma(deps.analyzer, file.preview, { field: PLACE_FIELDS[place] });
    places[placeKey(place)] = {
      storageKey: diplomaFileKey(tournamentId, place, file.sha256),
      sha256: file.sha256,
      contentType: file.contentType,
      ...analysis,
    };
  }
  const valid = diplomaTemplatePlacesSchema.parse(places);
  const kept = storageKeys((await getDiplomaTemplate(db, tournamentId))?.places);
  const written: string[] = [];
  try {
    for (const place of DIPLOMA_PLACES) {
      const file = prepared.get(place)!;
      const key = valid[placeKey(place)].storageKey;
      await deps.store.put(key, file.bytes, file.contentType);
      written.push(key);
    }
  } catch {
    await removeFiles(deps.store, written.filter((key) => !kept.has(key)));
    throw unavailable();
  }
  const now = (deps.now ?? Date.now)();
  return { draft: signDraft(tournamentId, valid, now), places: publicPlaces(valid), expiresAt: new Date(now + DRAFT_TTL_MS).toISOString() };
}

async function renderPreview(places: DiplomaTemplatePlaces, store: BlobStore): Promise<Uint8Array> {
  const { doc, font } = await createDiplomaDocument('Diplom — ukážka');
  for (const place of DIPLOMA_PLACES) {
    const entry = places[placeKey(place)];
    const file = await store.get(entry.storageKey);
    if (!file) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'draft');
    await renderDiplomaPage(doc, { contentType: entry.contentType, bytes: file.body }, entry, DIPLOMA_SAMPLE_NAME, font);
  }
  return new Uint8Array(await doc.save());
}

/** Step 2 (ADM-015 item 6): the three checked diplomas with the sample name, before saving. Never calls Gemini. */
export async function renderDraftPreview(tournamentId: string, token: unknown, deps: DiplomaTemplateDeps): Promise<Uint8Array> {
  if (!deps.store) throw unavailable();
  return renderPreview(openDraft(token, tournamentId, (deps.now ?? Date.now)()), deps.store);
}

/** ADM-015 item 6: the saved template with the sample name; `404` when the tournament has none. */
export async function renderSavedPreview(db: Db, tournamentId: string, deps: DiplomaTemplateDeps): Promise<Uint8Array> {
  const template = await getDiplomaTemplate(db, tournamentId);
  if (!template) throw new AppError(404, ERROR_CODES.NOT_FOUND);
  if (!deps.store) throw unavailable();
  return renderPreview(template.places, deps.store);
}

/** The template for the console (`null` when none). */
export async function readDiplomaTemplate(db: Db, tournamentId: string) {
  const template = await getDiplomaTemplate(db, tournamentId);
  return { template: template ? { places: publicPlaces(template.places), updatedAt: template.updatedAt.toISOString() } : null };
}

/** #1558: a file that could not be deleted writes one line with a code, never its key or name. */
function logNotDeleted(logger: Logger, err: unknown) {
  logger.warn('diploma files not deleted', { code: errorCode(err) ?? errorClass(err) });
}

/** Removes files no longer used; a failure leaves an orphan in the private bucket, never a broken template. */
async function removeFiles(store: BlobStore, keys: Iterable<string>, logger: Logger = createLogger()) {
  const failures: unknown[] = [];
  for (const key of keys) await store.delete(key).catch((err: unknown) => failures.push(err));
  // One line however many files stayed: with the store down every one of them fails the same way.
  if (failures.length > 0) logNotDeleted(logger, failures[0]);
}

/**
 * Step 3 (ADM-015 items 1 and 7, ADM-017 items 3 and 5): saves the signed draft as the template, replacing the old
 * one, with an audit entry in the same transaction (`tx`). Returns what to remove once the transaction committed.
 */
/**
 * Before the save's transaction (no file store call inside it): the draft's places, once its signature and its
 * files are checked. A draft whose files are gone (the template was deleted since) is `400 VALIDATION_ERROR` `draft`.
 */
export async function openDraftForSave(tournamentId: string, token: unknown, deps: DiplomaTemplateDeps): Promise<DiplomaTemplatePlaces> {
  if (!deps.store) throw unavailable();
  const places = openDraft(token, tournamentId, (deps.now ?? Date.now)());
  for (const key of storageKeys(places)) {
    if (!(await deps.store.exists(key))) throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'draft');
  }
  return places;
}

export async function saveDiplomaDraft(tx: Db, tournamentId: string, places: DiplomaTemplatePlaces, who: string) {
  const { saved, replaced } = await saveDiplomaTemplate(tx, tournamentId, places);
  await auditService.record(tx, {
    tournamentId,
    who,
    what: replaced ? 'diploma_template.replace' : 'diploma_template.upload',
    before: auditView(replaced?.places ?? null),
    after: auditView(saved.places),
  });
  const keep = storageKeys(saved.places);
  const stale = [...storageKeys(replaced?.places)].filter((key) => !keep.has(key));
  return { saved, stale };
}

/**
 * After the save committed: removes the replaced files, but never one the template now saved uses (another save may
 * have committed meanwhile with the same content-addressed file).
 */
export async function afterSave(db: Db, tournamentId: string, deps: DiplomaTemplateDeps, stale: string[], logger?: Logger) {
  if (!deps.store || stale.length === 0) return;
  const current = storageKeys((await getDiplomaTemplate(db, tournamentId))?.places);
  await removeFiles(deps.store, stale.filter((key) => !current.has(key)), logger);
}

/** ADM-015 item 1, ADM-017 items 3 and 5: deletes the template with an audit entry; `404` when there is none. */
export async function deleteDiplomaTemplateWithAudit(tx: Db, tournamentId: string, who: string): Promise<DiplomaTemplate> {
  const deleted = await deleteDiplomaTemplate(tx, tournamentId);
  if (!deleted) throw new AppError(404, ERROR_CODES.NOT_FOUND);
  await auditService.record(tx, { tournamentId, who, what: 'diploma_template.delete', before: auditView(deleted.places), after: null });
  return deleted;
}

/**
 * ADM-017 item 3: removes every diploma file of the tournament from the file store (after its template or the
 * tournament itself was deleted). Drafts that were checked but never saved go with them.
 */
export async function deleteDiplomaFiles(store: BlobStore | null, tournamentId: string, logger: Logger = createLogger()): Promise<void> {
  if (!store) return;
  try {
    await store.deletePrefix(diplomaPrefix(tournamentId));
  } catch (err) {
    // The row is already gone; a file left behind is artwork in a private bucket, removed with the next delete.
    logNotDeleted(logger, err);
  }
}
