import { describe, it, expect } from 'vitest';
import { createTestDatabase } from './test-db.js';
import { sql } from 'drizzle-orm';
import { searchName } from './search.js';

describe('I18N-006: Shared diacritic-insensitive name search helper', () => {
  it('I18N-006 AC1: searchName helper uses unaccent and lower correctly ("Kovac" finds "Kováč" and "Kováčová", "horvath" finds "Horváth")', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await db.execute(sql`
        CREATE TEMP TABLE test_search_players (name TEXT);
        INSERT INTO test_search_players (name) VALUES ('Kováč'), ('Kováčová'), ('Horváth'), ('Novák');
      `);

      // Test searching via the helper
      const res1 = await db.execute(sql`
        SELECT name FROM test_search_players WHERE ${searchName(sql`name`, 'kovac')}
      `);
      const foundKovac = res1.rows.map((r) => (r as { name: string }).name);
      expect(foundKovac).toContain('Kováč');
      expect(foundKovac).toContain('Kováčová');

      const res2 = await db.execute(sql`
        SELECT name FROM test_search_players WHERE ${searchName(sql`name`, 'horvath')}
      `);
      const foundHorvath = res2.rows.map((r) => (r as { name: string }).name);
      expect(foundHorvath).toEqual(['Horváth']);
    } finally {
      await cleanup();
    }
  });
});
