import { theTournamentId } from '../../../lib/test-tournament.js';
import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { seedTournament, SEED_EXISTING_TOURNAMENT_MESSAGE } from '../seed.js';
import { tournaments } from '../schema.js';
import { eq } from 'drizzle-orm';

describe('Tournament Seed Script (PLT-011)', () => {
  it('PLT-011 AC1: seed script creates tournament with synthetic Slovak names in every default division', async () => {
    const { connectionString, db, cleanup } = await createTestDatabase();
    try {
      await seedTournament(connectionString);

      const [stored] = await db.select().from(tournaments).where(eq(tournaments.id, theTournamentId));

      expect(stored).toBeDefined();
      expect(stored.name).toBe('Slovenský pohár 2026');

      const settings = JSON.parse(stored.settings);
      expect(settings.divisions).toBeDefined();
      expect(settings.divisions.length).toBe(4);

      for (const div of settings.divisions) {
        expect(div.players.length).toBeGreaterThan(0);
        const hasSlovakName = div.players.some(
          (p: { firstName: string; lastName: string }) => p.firstName === 'Jozef' && p.lastName === 'Horváth'
        );
        expect(hasSlovakName).toBe(true);
      }
    } finally {
      await cleanup();
    }
  });

  it('PLT-011 AC3: refuses to run against production unless allowProd flag is provided', async () => {
    const originalEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      await expect(seedTournament('postgres://fake')).rejects.toThrow(
        /PLT-011 AC3: Refusing to run seed against production/
      );

      // Should succeed if allowProd is true (will fail on connection rather than production check)
      await expect(seedTournament('postgres://fake', { allowProd: true })).rejects.not.toThrow(
        /PLT-011 AC3: Refusing to run seed against production/
      );
    } finally {
      process.env.NODE_ENV = originalEnv;
    }
  });

  it('PLT-011 AC3: pnpm seed refuses a database that already holds a tournament and changes nothing', async () => {
    const { connectionString, db, cleanup } = await createTestDatabase();
    try {
      await seedTournament(connectionString);
      await db
        .update(tournaments)
        .set({ name: 'Turnaj v behu', venue: 'Košice', status: 'Running' })
        .where(eq(tournaments.id, theTournamentId));
      const [before] = await db.select().from(tournaments);

      await expect(seedTournament(connectionString)).rejects.toThrow(SEED_EXISTING_TOURNAMENT_MESSAGE);

      const after = await db.select().from(tournaments);
      expect(after).toEqual([before]);
    } finally {
      await cleanup();
    }
  });

  it('PLT-011 AC3: --replace overwrites the existing tournament on purpose', async () => {
    const { connectionString, db, cleanup } = await createTestDatabase();
    try {
      await seedTournament(connectionString);
      await db.update(tournaments).set({ name: 'Turnaj v behu' }).where(eq(tournaments.id, theTournamentId));

      await seedTournament(connectionString, { replace: true });

      const [stored] = await db.select().from(tournaments);
      expect(stored.name).toBe('Slovenský pohár 2026');
    } finally {
      await cleanup();
    }
  });
});
