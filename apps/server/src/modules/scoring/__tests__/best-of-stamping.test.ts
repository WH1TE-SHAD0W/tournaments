import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { tournaments } from '../../tournament/schema.js';
import { divisions } from '../../divisions/schema.js';
import { matches } from '../schema.js';
import { createMatch, resolveMatchBestOf } from '../service.js';
import { eq } from 'drizzle-orm';

describe('DIV-010 AC3: Stamping match best-of upon creation and immutability on later settings changes', () => {
  it('DIV-010 AC3: should stamp each match with its best-of when created, and a later settings change does not alter already-created matches', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      // 1. Create tournament with initial group stage best-of 3
      const [t] = await db.insert(tournaments).values({
        id: 'current',
        name: 'Slovak Open 2026',
        date: '2026-12-29',
        venue: 'Bratislava',
        status: 'Draft',
        settings: JSON.stringify({
          matchFormats: {
            group: 3,
          },
        }),
        refereePinHash: 'dummyhash',
      }).returning();

      // 2. Create division
      const [div] = await db.insert(divisions).values({
        id: 'div-test',
        tournamentId: t.id,
        name: 'Men Singles',
        bestOfOverrides: JSON.stringify({}),
      }).returning();

      // 3. Resolve and create first match (should be best of 3)
      const bestOfInitial = await resolveMatchBestOf(db, div.id, 'group', 1);
      expect(bestOfInitial).toBe(3);

      const match1 = await createMatch(db, {
        id: 'match-1',
        divisionId: div.id,
        stage: 'group',
        round: 1,
        status: 'scheduled',
      });
      expect(match1.bestOf).toBe(3);

      // 4. Later change tournament settings and division overrides to best of 7
      await db.update(tournaments)
        .set({
          settings: JSON.stringify({
            matchFormats: {
              group: 7,
            },
          }),
        })
        .where(eq(tournaments.id, t.id));

      await db.update(divisions)
        .set({
          bestOfOverrides: JSON.stringify({
            group: 7,
          }),
        })
        .where(eq(divisions.id, div.id));

      // 5. Verify existing already-created match1 still has bestOf = 3 (unchanged!)
      const [fetchedMatch1] = await db.select().from(matches).where(eq(matches.id, 'match-1'));
      expect(fetchedMatch1.bestOf).toBe(3);

      // 6. Create a new match2 after the settings change (should be best of 7)
      const match2 = await createMatch(db, {
        id: 'match-2',
        divisionId: div.id,
        stage: 'group',
        round: 1,
        status: 'scheduled',
      });
      expect(match2.bestOf).toBe(7);
    } finally {
      await cleanup();
    }
  });
});
