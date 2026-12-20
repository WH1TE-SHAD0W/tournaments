import type { Db } from './db.js';
import { divisions } from '../modules/divisions/schema.js';
import { createDivisionsService } from '../modules/divisions/service.js';
import { eq } from 'drizzle-orm';

/**
 * Test support only. Since #1317 (DIV-001 item 1) a new tournament starts with one division, 0–18 any sex. Tests written
 * against the five classic divisions (kids under 18, men 18–35, 36–65, 65+, women 18+, ids `<tournament>-kids`,
 * `-men-18-35`, `-men-36-65`, `-men-65plus`, `-women`) set them up here, in phase 1 and stage `pool`. Idempotent.
 */
export async function addClassicDivisions(db: Db, tournamentId: string): Promise<void> {
  await createDivisionsService().createDefaultDivisions(db, tournamentId);
  await db.update(divisions).set({ maxAge: 17 }).where(eq(divisions.id, `${tournamentId}-kids`));
  await db
    .insert(divisions)
    .values([
      { id: `${tournamentId}-men-18-35`, tournamentId, name: 'Muži 18–35', minAge: 18, maxAge: 35, sexRule: 'male' },
      { id: `${tournamentId}-men-36-65`, tournamentId, name: 'Muži 36–65', minAge: 36, maxAge: 65, sexRule: 'male' },
      { id: `${tournamentId}-men-65plus`, tournamentId, name: 'Muži 65+', minAge: 66, maxAge: 120, sexRule: 'male' },
      { id: `${tournamentId}-women`, tournamentId, name: 'Ženy', minAge: 18, maxAge: 120, sexRule: 'female' },
    ])
    .onConflictDoNothing();
}
