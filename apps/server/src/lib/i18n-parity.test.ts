import { describe, it, expect } from 'vitest';
import { createTestDatabase } from './test-db.js';
import { sql } from 'drizzle-orm';

describe('I18N-005: Slovak sorting parity between Postgres ICU collation and JavaScript Intl.Collator', () => {
  it('I18N-005 AC1: Postgres ICU sk collation and JavaScript Intl.Collator(\'sk\') produce identical sort order for Slovak names ("Čierny" after "Cyril", "Chovan" after "Hudák")', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const names = ['Čierny', 'Cyril', 'Chovan', 'Hudák'];

      // 1. Sort using JavaScript Intl.Collator('sk')
      const collator = new Intl.Collator('sk');
      const jsSorted = [...names].sort(collator.compare);

      // 2. Sort using Postgres ICU `sk_sk_icu` collation
      await db.execute(sql`
        CREATE TEMP TABLE parity_names (name TEXT);
        INSERT INTO parity_names (name) VALUES ('Čierny'), ('Cyril'), ('Chovan'), ('Hudák');
      `);

      const result = await db.execute(sql`
        SELECT name FROM parity_names ORDER BY name COLLATE "sk_sk_icu" ASC;
      `);

      const pgSorted = result.rows.map((r) => (r as { name: string }).name);

      // Verify both match the exact expected Slovak alphabetical order: Cyril, Čierny, Hudák, Chovan
      const expectedOrder = ['Cyril', 'Čierny', 'Hudák', 'Chovan'];

      expect(jsSorted).toEqual(expectedOrder);
      expect(pgSorted).toEqual(expectedOrder);
      expect(pgSorted).toEqual(jsSorted);
    } finally {
      await cleanup();
    }
  });
});
