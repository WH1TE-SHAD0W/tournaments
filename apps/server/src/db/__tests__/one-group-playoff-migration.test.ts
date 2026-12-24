import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { describe, expect, it } from 'vitest';
import { createTestDatabase } from '../../lib/test-db.js';

// DIV-005 item 7 (#1498): migration 0031 renames `divisions.small_division_choice` to `one_group_playoff` and clears
// its old values. A database is migrated up to 0030, given divisions with every old value, then migrated on.

const realFolder = resolve(fileURLToPath(new URL('../../../migrations', import.meta.url)));
const MIGRATION_TAG = '0031_peaceful_blade';

/** A copy of the migrations folder whose journal stops just before 0031. */
function folderBefore(): string {
  const folder = mkdtempSync(join(tmpdir(), 'migrations-before-1498-'));
  cpSync(realFolder, folder, { recursive: true });
  const path = join(folder, 'meta', '_journal.json');
  const journal = JSON.parse(readFileSync(path, 'utf8')) as { entries: Array<{ tag: string }> };
  const cut = journal.entries.findIndex((e) => e.tag === MIGRATION_TAG);
  expect(cut).toBe(31);
  journal.entries = journal.entries.slice(0, cut);
  writeFileSync(path, JSON.stringify(journal));
  return folder;
}

describe('DIV-005 item 7: migration 0031', () => {
  it('DIV-005 AC7: the column is renamed, the old values are cleared and every division stays', async () => {
    const t = await createTestDatabase({ migrate: false });
    const folder = folderBefore();
    try {
      await migrate(t.db, { migrationsFolder: folder });
      await t.db.execute(sql`INSERT INTO tournaments (id, name, date, venue, status, referee_pin_hash) VALUES ('current', 'Pohár', '2026-12-29', 'Bratislava', 'Running', 'h')`);
      await t.db.execute(sql`INSERT INTO divisions (id, tournament_id, name, small_division_choice, qualifiers_count) VALUES
        ('d1', 'current', 'Muži', 'one_group', 2), ('d2', 'current', 'Ženy', 'straight_to_bracket', 3), ('d3', 'current', 'Deti', NULL, 4)`);

      await migrate(t.db, { migrationsFolder: realFolder });

      const rows = await t.db.execute(sql`SELECT id, name, one_group_playoff, qualifiers_count FROM divisions ORDER BY id`);
      expect(rows.rows).toEqual([
        { id: 'd1', name: 'Muži', one_group_playoff: null, qualifiers_count: 2 },
        { id: 'd2', name: 'Ženy', one_group_playoff: null, qualifiers_count: 3 },
        { id: 'd3', name: 'Deti', one_group_playoff: null, qualifiers_count: 4 },
      ]);
      const column = await t.db.execute(sql`SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns
        WHERE table_name = 'divisions' AND column_name IN ('small_division_choice', 'one_group_playoff')`);
      expect(column.rows).toEqual([{ column_name: 'one_group_playoff', data_type: 'text', is_nullable: 'YES', column_default: null }]);
    } finally {
      rmSync(folder, { recursive: true, force: true });
      await t.cleanup();
    }
  });

  it('DIV-005 AC7: the SQL renames the column, never a drop and an add', () => {
    const text = readFileSync(join(realFolder, `${MIGRATION_TAG}.sql`), 'utf8');
    expect(text).toContain('RENAME COLUMN "small_division_choice" TO "one_group_playoff"');
    expect(text).not.toMatch(/DROP COLUMN|ADD COLUMN/i);
  });
});
