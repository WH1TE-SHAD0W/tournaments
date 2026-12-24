import { and, asc, eq, sql } from 'drizzle-orm';
import { sponsorPrefix, type BlobStore } from '../../lib/blob-store.js';
import type { Db } from '../../lib/db.js';
import { errorClass, errorCode } from '../../lib/error-info.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import { createLogger, type Logger } from '../../lib/logger.js';
import { auditService } from '../audit/service.js';
import { tournaments } from '../tournament/schema.js';
import type { PreparedLogo } from './logo-file.js';
import { sponsors, type Sponsor } from './schema.js';
import { MAX_SPONSORS, type SponsorInput } from './validation.js';

/** Which tournament a change is about, and who makes it (the audit actor, ADM-005). */
export interface SponsorActor {
  tournamentId: string;
  who: string;
}

const notFound = () => new AppError(404, ERROR_CODES.NOT_FOUND);

/** #1542: why a storage call failed, as a code: never the key, a file name or the store's message. */
function failureCode(err: unknown): string {
  if (err instanceof Error && err.message === 'BLOB_TIMEOUT') return 'BLOB_TIMEOUT';
  return errorCode(err) ?? errorClass(err);
}

/** SPN-003 item 4: the start of the stored image's sha256, read from its key; it changes whenever the image does. */
export function logoVersion(logoKey: string): string {
  return logoKey.slice(-64).slice(0, 16);
}

/** A sponsor as the console reads it: never the storage key (SPN-003 item 2). */
export function consoleSponsor(row: Sponsor) {
  const { id, name, category, publicText, websiteUrl, cateringItem, thankYouText } = row;
  return { id, name, category, publicText, websiteUrl, cateringItem, thankYouText, logo: row.logoKey ? { version: logoVersion(row.logoKey) } : null };
}

/** SPN-002 item 7: the organiser's order; equal `sort_order` values by when they were added. */
const inOrder = [asc(sponsors.sortOrder), asc(sponsors.createdAt), asc(sponsors.id)];

export async function listSponsors(db: Db, tournamentId: string): Promise<Sponsor[]> {
  return db.select().from(sponsors).where(eq(sponsors.tournamentId, tournamentId)).orderBy(...inOrder);
}

/** Changes to one tournament's sponsors and their files run one after another. An advisory lock: match play never waits for it. */
async function takeTurn(tx: Db, tournamentId: string): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`sponsors:${tournamentId}`}))`);
}

/**
 * Before a change: its turn, so the cap, the new sponsor's place and a reorder see the final list; and the tournament
 * stays until the commit (`404` when it was deleted meanwhile).
 */
async function lockSponsors(tx: Db, tournamentId: string): Promise<void> {
  await takeTurn(tx, tournamentId);
  const [row] = await tx.select({ id: tournaments.id }).from(tournaments).where(eq(tournaments.id, tournamentId)).for('key share');
  if (!row) throw notFound();
}

/** The sponsor, only when it belongs to this tournament: another tournament's is `404`, as an unknown one. */
export async function findSponsor(db: Db, tournamentId: string, id: string): Promise<Sponsor> {
  const [row] = await db.select().from(sponsors).where(and(eq(sponsors.id, id), eq(sponsors.tournamentId, tournamentId))).limit(1);
  if (!row) throw notFound();
  return row;
}

type AuditKind = 'sponsor.create' | 'sponsor.update' | 'sponsor.delete' | 'sponsor.logo_upload' | 'sponsor.logo_remove';

/** SPN-002 item 9: category and place before and after, and the names of the changed fields; never a text, link or key. */
async function audit(tx: Db, actor: SponsorActor, what: AuditKind, before: Sponsor | null, after: Sponsor | null, changed: string[]) {
  const view = (row: Sponsor | null) => row && { sponsorId: row.id, category: row.category, position: row.sortOrder };
  const shownAfter = view(after);
  await auditService.record(tx, { ...actor, what, before: view(before), after: shownAfter && { ...shownAfter, changed } });
}

const INPUT_FIELDS = ['name', 'category', 'publicText', 'websiteUrl', 'cateringItem', 'thankYouText'] as const satisfies readonly (keyof SponsorInput)[];

/** SPN-002 items 1, 6 and 7: adds a sponsor at the end; the 25th is `409 SPONSOR_LIMIT_REACHED`. */
export async function createSponsor(tx: Db, actor: SponsorActor, input: SponsorInput): Promise<Sponsor> {
  await lockSponsors(tx, actor.tournamentId);
  const existing = await listSponsors(tx, actor.tournamentId);
  if (existing.length >= MAX_SPONSORS) throw new AppError(409, ERROR_CODES.SPONSOR_LIMIT_REACHED);
  const sortOrder = (existing.at(-1)?.sortOrder ?? -1) + 1;
  const [created] = await tx.insert(sponsors).values({ ...input, tournamentId: actor.tournamentId, sortOrder, createdAt: new Date() }).returning();
  await audit(tx, actor, 'sponsor.create', null, created!, INPUT_FIELDS.filter((field) => input[field] !== null));
  return created!;
}

/** SPN-002 item 8: replaces the sponsor's fields; its place and logo stay. The last edit wins. */
export async function updateSponsor(tx: Db, actor: SponsorActor, id: string, input: SponsorInput): Promise<Sponsor> {
  await lockSponsors(tx, actor.tournamentId);
  const before = await findSponsor(tx, actor.tournamentId, id);
  const [after] = await tx.update(sponsors).set(input).where(eq(sponsors.id, id)).returning();
  await audit(tx, actor, 'sponsor.update', before, after!, INPUT_FIELDS.filter((field) => before[field] !== input[field]));
  return after!;
}

/** SPN-002 item 1: deletes the sponsor; its logo is removed after the commit (`removeUnusedLogo`). */
export async function deleteSponsor(tx: Db, actor: SponsorActor, id: string): Promise<Sponsor> {
  await lockSponsors(tx, actor.tournamentId);
  const before = await findSponsor(tx, actor.tournamentId, id);
  await tx.delete(sponsors).where(eq(sponsors.id, id));
  await audit(tx, actor, 'sponsor.delete', before, null, []);
  return before;
}

/** SPN-002 item 7: stores the new order; a list that is not exactly the current sponsors is `409 CONFLICT`. */
export async function reorderSponsors(tx: Db, actor: SponsorActor, ids: string[]): Promise<Sponsor[]> {
  await lockSponsors(tx, actor.tournamentId);
  const current = (await listSponsors(tx, actor.tournamentId)).map((sponsor) => sponsor.id);
  const given = new Set(ids);
  if (ids.length !== current.length || given.size !== ids.length || current.some((id) => !given.has(id))) {
    throw new AppError(409, ERROR_CODES.CONFLICT, 'ids');
  }
  for (const [sortOrder, id] of ids.entries()) await tx.update(sponsors).set({ sortOrder }).where(eq(sponsors.id, id));
  await auditService.record(tx, { ...actor, what: 'sponsor.reorder', before: { sponsorIds: current }, after: { sponsorIds: ids } });
  return listSponsors(tx, actor.tournamentId);
}

const unavailable = () => new AppError(503, ERROR_CODES.SPONSOR_LOGO_UNAVAILABLE);

/** Below the database's statement timeout, so a change waiting for its turn outlasts one stalled file store call. */
export const STORE_TIMEOUT_MS = 4000;

/** One file store call that ends after `STORE_TIMEOUT_MS`; the abort frees its connection to the bucket. */
export async function inTime<T>(call: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error('BLOB_TIMEOUT'));
    }, STORE_TIMEOUT_MS);
  });
  try {
    return await Promise.race([call(controller.signal), late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * SPN-003 items 1, 2 and 6: `404` for an unknown sponsor, then stores the image under `key`; `503
 * SPONSOR_LOGO_UNAVAILABLE` without a store or when it fails. It runs in the transaction that saves the key and holds
 * the turn until the commit: the same image has the same key, so a clean-up in between would delete the new logo.
 */
export async function storeLogo(tx: Db, store: BlobStore | null, tournamentId: string, id: string, key: string, logo: PreparedLogo, logger: Logger = createLogger()): Promise<void> {
  await takeTurn(tx, tournamentId);
  await findSponsor(tx, tournamentId, id);
  if (!store) throw unavailable();
  try {
    await inTime((signal) => store.put(key, logo.bytes, logo.contentType, { signal }));
  } catch (err) {
    logger.warn('sponsor logo not stored', { code: failureCode(err) });
    throw unavailable();
  }
}

/** SPN-003 item 1: sets the sponsor's logo, or removes it (`null`; a sponsor without one is `404`). Answers the old key too. */
export async function setLogo(tx: Db, actor: SponsorActor, id: string, logo: { key: string; contentType: string } | null) {
  await lockSponsors(tx, actor.tournamentId);
  const before = await findSponsor(tx, actor.tournamentId, id);
  if (!logo && !before.logoKey) throw notFound();
  const [after] = await tx
    .update(sponsors)
    .set({ logoKey: logo?.key ?? null, logoContentType: logo?.contentType ?? null })
    .where(eq(sponsors.id, id))
    .returning();
  await audit(tx, actor, logo ? 'sponsor.logo_upload' : 'sponsor.logo_remove', before, after!, ['logo']);
  return { sponsor: after!, oldKey: before.logoKey };
}

/**
 * SPN-003 item 5, after a change committed (or an upload failed): removes the object unless the saved sponsor uses it,
 * because the same image uploaded again has the same key; it takes its turn, so no upload runs between the check and
 * the deletion. A failure leaves an orphan in the private bucket, which goes with the tournament, and never fails the
 * request.
 */
export async function removeUnusedLogo(db: Db, store: BlobStore | null, tournamentId: string, id: string, key: string | null, logger: Logger = createLogger()): Promise<void> {
  if (!store || !key) return;
  try {
    await db.transaction(async (tx) => {
      await takeTurn(tx as unknown as Db, tournamentId);
      const [row] = await tx.select({ logoKey: sponsors.logoKey }).from(sponsors).where(eq(sponsors.id, id)).limit(1);
      if (row?.logoKey !== key) await inTime((signal) => store.delete(key, { signal }));
    });
  } catch (err) {
    // The change is saved; see above.
    logger.warn('sponsor logo not removed', { code: failureCode(err) });
  }
}

/** SPN-003 item 5: removes every sponsor file of a deleted tournament. A failure does not fail the deletion. */
export async function deleteSponsorFiles(store: BlobStore | null, tournamentId: string, logger: Logger = createLogger()): Promise<void> {
  if (!store) return;
  try {
    await store.deletePrefix(sponsorPrefix(tournamentId));
  } catch (err) {
    // The tournament is already gone; what stays is logos in a private bucket.
    logger.warn('sponsor files not deleted', { code: failureCode(err) });
  }
}
