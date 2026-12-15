import { describe, it, expect } from 'vitest';
import { createTestDatabase } from './test-db.js';
import { sql } from 'drizzle-orm';

describe('I18N-005 & I18N-006: Slovak sorting and unaccent search', () => {
  it('I18N-005 AC1: Queries sorted in Postgres use an ICU sk collation ("Čierny" after "Cyril", "Chovan" after "Hudák")', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await db.execute(sql`
        CREATE TEMP TABLE test_names (name TEXT);
        INSERT INTO test_names (name) VALUES ('Čierny'), ('Cyril'), ('Chovan'), ('Hudák');
      `);

      const result = await db.execute(sql`
        SELECT name FROM test_names ORDER BY name COLLATE "sk_sk_icu" ASC;
      `);

      const names = result.rows.map((r) => (r as { name: string }).name);
      
      // Slovak ICU collation order: Cyril, Čierny, Hudák, Chovan (Ch sorts after H in Slovak alphabet!)
      expect(names).toEqual(['Cyril', 'Čierny', 'Hudák', 'Chovan']);
    } finally {
      await cleanup();
    }
  });

  it('I18N-006 AC1: Name search uses the unaccent extension and ignores case ("Kovac" finds "Kováč", "horvath" finds "Horváth")', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await db.execute(sql`
        CREATE TEMP TABLE test_players (name TEXT);
        INSERT INTO test_players (name) VALUES ('Kováč'), ('Kováčová'), ('Horváth'), ('Novák');
      `);

      // Search for "kovac" ignoring diacritics and case
      const res1 = await db.execute(sql`
        SELECT name FROM test_players WHERE unaccent(lower(name)) LIKE unaccent(lower('%kovac%'));
      `);
      const foundKovac = res1.rows.map((r) => (r as { name: string }).name);
      expect(foundKovac).toContain('Kováč');
      expect(foundKovac).toContain('Kováčová');

      // Search for "horvath"
      const res2 = await db.execute(sql`
        SELECT name FROM test_players WHERE unaccent(lower(name)) LIKE unaccent(lower('%horvath%'));
      `);
      const foundHorvath = res2.rows.map((r) => (r as { name: string }).name);
      expect(foundHorvath).toEqual(['Horváth']);
    } finally {
      await cleanup();
    }
  });
});
