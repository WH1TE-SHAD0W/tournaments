import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { seedTournament } from '../seed.js';
import { tournaments } from '../schema.js';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from '../../../db/schema.js';

describe('Tournament Seed Script (PLT-011)', () => {
  it('PLT-011 AC1: seed script creates tournament with synthetic Slovak names in every default division', async () => {
    const { connectionString, cleanup } = await createTestDatabase();
    try {
      await seedTournament(connectionString);

      const pool = new pg.Pool({ connectionString });
      const testDb = drizzle(pool, { schema });
      const [stored] = await testDb.select().from(tournaments).where(eq(tournaments.id, 'current'));
      await pool.end();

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
        /PLT-011 AC3: Refusing to run seed script against production/
      );

      // Should succeed if allowProd is true (will fail on connection rather than production check)
      await expect(seedTournament('postgres://fake', { allowProd: true })).rejects.not.toThrow(
        /PLT-011 AC3: Refusing to run seed script against production/
      );
    } finally {
      process.env.NODE_ENV = originalEnv;
    }
  });
});
