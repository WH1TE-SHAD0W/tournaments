import { describe, it, expect } from 'vitest';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTestDatabase } from '../../../lib/test-db.js';
import { DEFAULT_MIGRATIONS_FOLDER, runMigrations } from '../../../db/migrate-runner.js';
import { tournaments } from '../../tournament/schema.js';
import { players } from '../schema.js';
import type { Db } from '../../../lib/db.js';

/** REG-008 item 4 (#1408): the public-name choice and the nickname on the player's row. Synthetic names. */
const T = 'current';

async function withTournament(run: (db: Db) => Promise<void>) {
  const { db, cleanup } = await createTestDatabase();
  try {
    await db.insert(tournaments).values({ id: T, name: 'Slovenský pohár 2026', date: '2026-12-29', venue: 'Bratislava', status: 'Draft', refereePinHash: 'dummyhash' });
    await run(db);
  } finally {
    await cleanup();
  }
}

const player = (extra: Partial<typeof players.$inferInsert> = {}) => ({
  tournamentId: T, name: 'Jakub Kováč', age: 25, sex: 'M', personalTokenHash: 'example-not-a-secret', ...extra,
});

/** The name of the check constraint that refused the write. */
const refusedBy = async (write: Promise<unknown>) => {
  const error = await write.then(() => null, (e: unknown) => e as { constraint?: string; cause?: { constraint?: string } });
  return error?.cause?.constraint ?? error?.constraint;
};

describe('REG-008 item 4: players.show_name and players.nickname', () => {
  it('REG-008 AC4: a player stored without a choice shows the full name and has no nickname', () =>
    withTournament(async (db) => {
      const [row] = await db.insert(players).values(player()).returning();
      expect(row).toMatchObject({ showName: true, nickname: null });
    }));

  it('REG-008 AC4: a hidden name needs a nickname (check constraint)', () =>
    withTournament(async (db) => {
      expect(await refusedBy(db.insert(players).values(player({ showName: false })))).toBe('players_hidden_name_has_nickname');
      const [row] = await db.insert(players).values(player({ showName: false, nickname: 'Kubo' })).returning();
      expect(row).toMatchObject({ showName: false, nickname: 'Kubo' });
    }));

  it('REG-008 AC4: a nickname holds at most 30 characters, counted as characters and not bytes (check constraint)', () =>
    withTournament(async (db) => {
      const [row] = await db.insert(players).values(player({ showName: false, nickname: 'ž'.repeat(30) })).returning();
      expect(row!.nickname).toHaveLength(30);
      expect(await refusedBy(db.insert(players).values(player({ showName: false, nickname: 'ž'.repeat(31) })))).toBe('players_nickname_length');
    }));

  it('REG-008 AC4: a player who registered before the migration keeps show_name = true and no nickname', async () => {
    const { pool, connectionString, cleanup } = await createTestDatabase({ migrate: false });
    const before = mkdtempSync(join(tmpdir(), 'before-nickname-'));
    try {
      // The migrations up to the one that adds the columns, then all of them.
      cpSync(DEFAULT_MIGRATIONS_FOLDER, before, { recursive: true });
      const journalPath = join(before, 'meta', '_journal.json');
      const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: { tag: string }[] };
      const sqlOf = (tag: string) => join(before, `${tag}.sql`);
      const at = journal.entries.findIndex((e) => readFileSync(sqlOf(e.tag), 'utf8').includes('ADD COLUMN "show_name"'));
      expect(at).toBeGreaterThan(0);
      for (const later of journal.entries.slice(at)) rmSync(sqlOf(later.tag));
      writeFileSync(journalPath, JSON.stringify({ ...journal, entries: journal.entries.slice(0, at) }));
      await runMigrations(connectionString, before);
      await pool.query(`INSERT INTO tournaments (id, name, date, venue, referee_pin_hash) VALUES ('current', 'Slovenský pohár 2026', '2026-12-29', 'Bratislava', 'dummyhash')`);
      await pool.query(`INSERT INTO players (tournament_id, name, personal_token_hash) VALUES ('current', 'Jakub Kováč', 'example-not-a-secret')`);

      await runMigrations(connectionString);
      const { rows } = await pool.query('SELECT name, show_name, nickname FROM players');
      expect(rows).toEqual([{ name: 'Jakub Kováč', show_name: true, nickname: null }]);
    } finally {
      rmSync(before, { recursive: true, force: true });
      await cleanup();
    }
  });
});
