import { eq, sql } from 'drizzle-orm';
import type { Db } from '../../../lib/db.js';
import { AppError, ERROR_CODES } from '../../../lib/errors.js';
import { tournaments } from '../../tournament/schema.js';
import { diplomaTemplates } from '../schema.js';
import {
  DIPLOMA_PLACES,
  diplomaStorageKey,
  diplomaTemplatePlacesSchema,
  type DiplomaTemplatePlaces,
} from './places.js';

export interface DiplomaTemplate {
  tournamentId: string;
  places: DiplomaTemplatePlaces;
  updatedAt: Date;
}

/**
 * ADM-017 item 5: the places are validated before they are saved, and every storage key must be the one item 4
 * gives for that tournament, place and checksum, so a row can never point at another tournament's file. Anything
 * else is `400 VALIDATION_ERROR` on `places`, without echoing the input.
 */
export function parseDiplomaTemplatePlaces(tournamentId: string, places: unknown): DiplomaTemplatePlaces {
  const parsed = diplomaTemplatePlacesSchema.safeParse(places);
  if (!parsed.success) throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'places');
  for (const place of DIPLOMA_PLACES) {
    const entry = parsed.data[String(place) as '1' | '2' | '3'];
    if (entry.storageKey !== diplomaStorageKey(tournamentId, place, entry.sha256)) {
      throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'places');
    }
  }
  return parsed.data;
}

/** The tournament's template, or null when it has none. */
export async function getDiplomaTemplate(db: Db, tournamentId: string): Promise<DiplomaTemplate | null> {
  const [row] = await db.select().from(diplomaTemplates).where(eq(diplomaTemplates.tournamentId, tournamentId)).limit(1);
  return row ?? null;
}

/**
 * ADM-017 items 1 and 5: saves the three places in one row, replacing the tournament's earlier template. Returns
 * the template saved and the one it replaced (null when there was none), so the caller can remove files no longer
 * used (item 3). Call it inside the upload's transaction (ADM-015 item 4: nothing is saved on failure).
 */
export async function saveDiplomaTemplate(
  db: Db,
  tournamentId: string,
  places: unknown,
): Promise<{ saved: DiplomaTemplate; replaced: DiplomaTemplate | null }> {
  const valid = parseDiplomaTemplatePlaces(tournamentId, places);
  // Nested in the caller's transaction this is a savepoint; alone it is its own transaction.
  return db.transaction(async (tx) => {
    // Lock the tournament first: two saves of a first template then run one after the other, so the second one
    // sees the first as `replaced` and its files are not left behind.
    const [owner] = await tx
      .select({ id: tournaments.id })
      .from(tournaments)
      .where(eq(tournaments.id, tournamentId))
      .for('update')
      .limit(1);
    if (!owner) throw new AppError(404, ERROR_CODES.NOT_FOUND);
    const [before] = await tx.select().from(diplomaTemplates).where(eq(diplomaTemplates.tournamentId, tournamentId)).limit(1);
    const [saved] = await tx
      .insert(diplomaTemplates)
      .values({ tournamentId, places: valid })
      .onConflictDoUpdate({ target: diplomaTemplates.tournamentId, set: { places: valid, updatedAt: sql`now()` } })
      .returning();
    return { saved: saved!, replaced: before ?? null };
  });
}

/**
 * ADM-015 item 1, ADM-017 item 5: deletes the three places together. Returns the deleted template (null when there
 * was none) so the caller removes its files (item 3).
 */
export async function deleteDiplomaTemplate(db: Db, tournamentId: string): Promise<DiplomaTemplate | null> {
  const [deleted] = await db.delete(diplomaTemplates).where(eq(diplomaTemplates.tournamentId, tournamentId)).returning();
  return deleted ?? null;
}
