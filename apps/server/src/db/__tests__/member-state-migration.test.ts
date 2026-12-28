import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq, sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { describe, expect, it } from 'vitest';
import { createTestDatabase } from '../../lib/test-db.js';
import { players } from '../../modules/registration/schema.js';
import { executeBulkImport, setClubPlayer } from '../../modules/registration/service.js';
import { getOrCreateTournament } from '../../modules/tournament/service.js';

// ADM-022 item 9 and DIV-015 item 10 (#1668): migration 0033 adds `players.member_state` and `divisions.pool`. It only
// adds: rolling back is deploying the previous image, which then runs on the migrated database. Synthetic names.

const realFolder = resolve(fileURLToPath(new URL('../../../migrations', import.meta.url)));
const MIGRATION_TAG = '0033_certain_umar';

/** A copy of the migrations folder whose journal stops just before 0033. */
function folderBefore(): string {
  const folder = mkdtempSync(join(tmpdir(), 'migrations-before-1668-'));
  cpSync(realFolder, folder, { recursive: true });
  const path = join(folder, 'meta', '_journal.json');
  const journal = JSON.parse(readFileSync(path, 'utf8')) as { entries: Array<{ tag: string }> };
  const cut = journal.entries.findIndex((e) => e.tag === MIGRATION_TAG);
  expect(cut).toBe(33);
  journal.entries = journal.entries.slice(0, cut);
  writeFileSync(path, JSON.stringify(journal));
  return folder;
}

type TestDb = Awaited<ReturnType<typeof createTestDatabase>>;

async function withDb(run: (t: TestDb) => Promise<void>, options?: { migrate: boolean }) {
  const t = await createTestDatabase(options);
  try {
    await run(t);
  } finally {
    await t.cleanup();
  }
}

/** The copy command docs/data-model.md gives for a rollback in which the previous image changed a mark. */
function reconcileSql(): string {
  const text = readFileSync(resolve(realFolder, '../../../docs/data-model.md'), 'utf8');
  const found = /`(UPDATE players SET member_state[^`]+)`/.exec(text);
  expect(found).not.toBeNull();
  return found![1]!;
}

const both = async (t: TestDb) =>
  (await t.db.select({ name: players.name, clubPlayer: players.clubPlayer, memberState: players.memberState }).from(players)).sort((a, b) => a.name.localeCompare(b.name));

describe('migration 0033: the player state and the category pool', () => {
  it('ADM-022 AC9: existing club players become `club`, everyone else `off`, and the old column keeps its values', async () => {
    const folder = folderBefore();
    try {
      await withDb(async (t) => {
        await migrate(t.db, { migrationsFolder: folder });
        await t.db.execute(sql`INSERT INTO tournaments (id, name, date, venue, status, referee_pin_hash) VALUES ('current', 'Pohár', '2026-12-29', 'Bratislava', 'Running', 'h')`);
        await t.db.execute(sql`INSERT INTO divisions (id, tournament_id, name) VALUES ('d1', 'current', 'Muži')`);
        await t.db.execute(sql`INSERT INTO players (tournament_id, name, personal_token_hash, division_id, club_player) VALUES
          ('current', 'Jozef Hruška', 'test-1', 'd1', true), ('current', 'Peter Novák', 'test-2', 'd1', false)`);
        const { rows: before } = await t.db.execute(sql`SELECT * FROM players ORDER BY name`);

        await migrate(t.db, { migrationsFolder: realFolder });

        const { rows: after } = await t.db.execute(sql`SELECT * FROM players ORDER BY name`);
        expect(after).toEqual([{ ...before[0], member_state: 'club' }, { ...before[1], member_state: 'off' }]);
        // DIV-015 AC10: existing categories are in the normal pool.
        expect((await t.db.execute(sql`SELECT id, pool FROM divisions`)).rows).toEqual([{ id: 'd1', pool: 'regular' }]);
      }, { migrate: false });
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it('DIV-015 AC10, ADM-022 AC9: both columns are enums that are never null, with the defaults `regular` and `off`', () =>
    withDb(async (t) => {
      const columns = await t.db.execute(sql`SELECT table_name, column_name, udt_name, is_nullable, column_default FROM information_schema.columns
        WHERE (table_name, column_name) IN (('players', 'member_state'), ('divisions', 'pool')) ORDER BY table_name`);
      expect(columns.rows).toEqual([
        { table_name: 'divisions', column_name: 'pool', udt_name: 'division_pool', is_nullable: 'NO', column_default: `'regular'::division_pool` },
        { table_name: 'players', column_name: 'member_state', udt_name: 'member_state', is_nullable: 'NO', column_default: `'off'::member_state` },
      ]);
      const values = await t.db.execute(sql`SELECT enum_range(null::member_state)::text AS states, enum_range(null::division_pool)::text AS pools`);
      expect(values.rows).toEqual([{ states: '{off,club,sstz}', pools: '{regular,sstz}' }]);
    }));

  it('ADM-022 AC9: the migration only adds, so the previous image works on the migrated database', () =>
    withDb(async (t) => {
      const statements = readFileSync(join(realFolder, `${MIGRATION_TAG}.sql`), 'utf8').replace(/^--.*$/gm, '').split(/--> statement-breakpoint|;/).map((s) => s.trim()).filter(Boolean);
      expect(statements).toHaveLength(5);
      for (const s of statements) expect(s).toMatch(/^(CREATE TYPE |ALTER TABLE "\w+" ADD COLUMN |UPDATE "players" SET "member_state" = 'club' WHERE "club_player"$)/);
      // The previous image names neither new column in its writes.
      const { id: tid } = await getOrCreateTournament(t.db);
      await t.db.execute(sql`INSERT INTO players (tournament_id, name, personal_token_hash, club_player) VALUES (${tid}, 'Jozef Hruška', 'test-1', false), (${tid}, 'Peter Novák', 'test-2', true)`);
      await t.db.execute(sql`UPDATE players SET club_player = true WHERE name = 'Jozef Hruška'`);
      await t.db.execute(sql`UPDATE players SET club_player = false, member_state = 'club' WHERE name = 'Peter Novák'`);
      // The documented command brings the state back in step before the newer image starts again.
      await t.pool.query(reconcileSql());
      expect(await both(t)).toEqual([
        { name: 'Jozef Hruška', clubPlayer: true, memberState: 'club' },
        { name: 'Peter Novák', clubPlayer: false, memberState: 'off' },
      ]);
    }));

  it('ADM-022 AC9: marking and unmarking a club player keeps the old column in step', () =>
    withDb(async (t) => {
      const { id: tid } = await getOrCreateTournament(t.db);
      const [player] = await t.db.insert(players).values({ tournamentId: tid, name: 'Jozef Hruška', age: 31, sex: 'M', personalTokenHash: 'test-1' }).returning();
      for (const [marked, memberState] of [[true, 'club'], [false, 'off']] as const) {
        await setClubPlayer(t.db, player!.id, marked, 'admin@example.test', tid);
        const [row] = await t.db.select().from(players).where(eq(players.id, player!.id));
        expect(row).toMatchObject({ clubPlayer: marked, memberState });
      }
    }));

  it('ADM-022 AC9: the import writes both columns', () =>
    withDb(async (t) => {
      await getOrCreateTournament(t.db);
      await executeBulkImport(t.db, 'Jozef Hruška;31;M;áno\nPeter Novák;35;M;nie\nZuzana Tóthová;29;F', 'admin@example.test');
      expect(await both(t)).toEqual([
        { name: 'Jozef Hruška', clubPlayer: true, memberState: 'club' },
        { name: 'Peter Novák', clubPlayer: false, memberState: 'off' },
        { name: 'Zuzana Tóthová', clubPlayer: false, memberState: 'off' },
      ]);
    }));
});
