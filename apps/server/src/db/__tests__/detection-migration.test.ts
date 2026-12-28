import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq, sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { describe, expect, it } from 'vitest';
import { createTestDatabase } from '../../lib/test-db.js';
import { playerDetections, registrySearches } from '../../modules/detection/schema.js';
import { players } from '../../modules/registration/schema.js';
import { getOrCreateTournament } from '../../modules/tournament/service.js';

// DET-010 (#1657): migration 0034 adds the search cache, the detections and `tournaments.detection_on`. It only adds:
// rolling back is deploying the previous image, which then runs on the migrated database. Synthetic names.

const realFolder = resolve(fileURLToPath(new URL('../../../migrations', import.meta.url)));
const MIGRATION_TAG = '0034_naive_ulik';

/** A copy of the migrations folder whose journal stops just before 0034. */
function folderBefore(): string {
  const folder = mkdtempSync(join(tmpdir(), 'migrations-before-1657-'));
  cpSync(realFolder, folder, { recursive: true });
  const path = join(folder, 'meta', '_journal.json');
  const journal = JSON.parse(readFileSync(path, 'utf8')) as { entries: Array<{ tag: string }> };
  const cut = journal.entries.findIndex((e) => e.tag === MIGRATION_TAG);
  expect(cut).toBe(34);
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

async function addPlayer(t: TestDb, name = 'Jozef Hruška'): Promise<string> {
  const { id: tournamentId } = await getOrCreateTournament(t.db);
  const [row] = await t.db.insert(players).values({ tournamentId, name, age: 31, sex: 'M', personalTokenHash: `test-${name}` }).returning();
  return row!.id;
}

/** `name type null default` of every column of a table, in the table's order. */
async function columnsOf(t: TestDb, table: string): Promise<string[]> {
  const { rows } = await t.pool.query<{ column_name: string; udt_name: string; is_nullable: string; column_default: string | null }>(
    `SELECT column_name, udt_name, is_nullable, column_default FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = $1 ORDER BY ordinal_position`,
    [table],
  );
  return rows.map((c) => [c.column_name, c.udt_name, c.is_nullable === 'YES' ? 'null' : 'not null', c.column_default ?? '-'].join(' '));
}

async function indexesOf(t: TestDb, table: string): Promise<string[]> {
  const { rows } = await t.pool.query<{ indexdef: string }>(`SELECT indexdef FROM pg_indexes WHERE tablename = $1 ORDER BY indexname`, [table]);
  return rows.map((r) => r.indexdef.replace(/^.* ON public\./, ''));
}

describe('migration 0034: the search cache and the detections', () => {
  it('DET-010 AC1: `registry_searches` has the columns, defaults and the index of the spec', () =>
    withDb(async (t) => {
      expect(await columnsOf(t, 'registry_searches')).toEqual([
        'word text not null -',
        "people jsonb not null '[]'::jsonb",
        'found_count int4 not null -',
        'men_numbers jsonb null -',
        'fetched_at timestamptz not null -',
        'expires_at timestamptz not null -',
      ]);
      expect(await indexesOf(t, 'registry_searches')).toEqual(['registry_searches USING btree (expires_at)', 'registry_searches USING btree (word)']);
    }));

  it('DET-010 AC2 to AC4: `player_detections` has the columns, defaults and the index of the spec', () =>
    withDb(async (t) => {
      expect(await columnsOf(t, 'player_detections')).toEqual([
        'player_id uuid not null -',
        "state detection_state not null 'unchecked'::detection_state",
        'reason text null -',
        "people jsonb not null '[]'::jsonb",
        'found_count int4 not null 0',
        'decision detection_decision null -',
        "decided_numbers jsonb not null '[]'::jsonb",
        'attempts int4 not null 0',
        'next_attempt_at timestamptz null -',
        'checked_at timestamptz null -',
        'decided_at timestamptz null -',
        'licence_until date null -',
        'licence_active bool null -',
        'licence_override bool null -',
        'auto_check bool not null true',
      ]);
      expect(await indexesOf(t, 'player_detections')).toEqual(['player_detections USING btree (next_attempt_at)', 'player_detections USING btree (player_id)']);
      const { rows } = await t.pool.query(`SELECT enum_range(null::detection_state)::text AS states, enum_range(null::detection_decision)::text AS decisions`);
      expect(rows).toEqual([{ states: '{unchecked,waiting,found,none,manual_review}', decisions: '{confirmed,rejected}' }]);
      expect((await columnsOf(t, 'tournaments')).filter((c) => c.startsWith('detection_on'))).toEqual(['detection_on bool not null true']);
    }));

  it('DET-010 AC2: a row made before any check is `unchecked`, a player has at most one, and it goes with the player', () =>
    withDb(async (t) => {
      const playerId = await addPlayer(t);
      const [row] = await t.db.insert(playerDetections).values({ playerId }).returning();
      expect(row).toMatchObject({ state: 'unchecked', people: [], foundCount: 0, decision: null, decidedNumbers: [], attempts: 0, licenceOverride: null, autoCheck: true });
      await expect(t.db.insert(playerDetections).values({ playerId })).rejects.toThrow();
      await t.db.delete(players).where(eq(players.id, playerId));
      expect(await t.db.select().from(playerDetections)).toEqual([]);
    }));

  it('DET-010 AC1 and AC3: people, the numbers of men and the licence date come back as they were stored', () =>
    withDb(async (t) => {
      const person = { number: '900001', name: 'Hruška Jozef', birthYear: 1995, club: 'STK Lipová', licenceUntil: '2027-06-30' };
      const fetchedAt = new Date('2026-12-28T10:00:00Z');
      const expiresAt = new Date('2027-01-04T10:00:00Z');
      await t.db.insert(registrySearches).values([
        { word: 'hruska', people: [person], foundCount: 1, menNumbers: ['900001'], fetchedAt, expiresAt },
        { word: 'jozef', foundCount: 812, fetchedAt, expiresAt },
      ]);
      expect(await t.db.select().from(registrySearches).orderBy(registrySearches.word)).toEqual([
        { word: 'hruska', people: [person], foundCount: 1, menNumbers: ['900001'], fetchedAt, expiresAt },
        { word: 'jozef', people: [], foundCount: 812, menNumbers: null, fetchedAt, expiresAt },
      ]);
      const playerId = await addPlayer(t);
      const [row] = await t.db.insert(playerDetections).values({ playerId, state: 'found', people: [{ ...person, sex: null }], foundCount: 1, licenceUntil: '2027-06-30', licenceActive: true }).returning();
      expect(row).toMatchObject({ people: [{ ...person, sex: null }], licenceUntil: '2027-06-30', licenceActive: true });
    }));

  it('DET-010 AC6: existing rows are kept, the check is on for them and nobody has a detection', async () => {
    const folder = folderBefore();
    try {
      await withDb(async (t) => {
        await migrate(t.db, { migrationsFolder: folder });
        await t.pool.query(`INSERT INTO tournaments (id, name, date, venue, status, referee_pin_hash) VALUES ('current', 'Pohár', '2026-12-29', 'Bratislava', 'Running', 'h')`);
        await t.pool.query(`INSERT INTO players (tournament_id, name, personal_token_hash) VALUES ('current', 'Jozef Hruška', 'test-1')`);
        const before = [(await t.pool.query('SELECT * FROM tournaments')).rows, (await t.pool.query('SELECT * FROM players')).rows];

        await migrate(t.db, { migrationsFolder: realFolder });

        expect((await t.pool.query('SELECT * FROM tournaments')).rows).toEqual([{ ...before[0]![0], detection_on: true }]);
        expect((await t.pool.query('SELECT * FROM players')).rows).toEqual(before[1]);
        expect(await t.db.select().from(playerDetections)).toEqual([]);
      }, { migrate: false });
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it('DET-010 AC6: the migration only adds, so the previous image works on the migrated database', () =>
    withDb(async (t) => {
      const statements = readFileSync(join(realFolder, `${MIGRATION_TAG}.sql`), 'utf8').split(/--> statement-breakpoint/).map((s) => s.trim()).filter(Boolean);
      expect(statements).toHaveLength(8);
      for (const s of statements) {
        expect(s).toMatch(/^(CREATE TYPE |CREATE TABLE |CREATE INDEX |ALTER TABLE "tournaments" ADD COLUMN "detection_on" |ALTER TABLE "player_detections" ADD CONSTRAINT )/);
      }
      // The previous image knows neither the column nor the tables: it adds a tournament and a player, and deletes the player.
      await t.pool.query(`INSERT INTO tournaments (id, name, date, venue, referee_pin_hash) VALUES ('previous', 'Pohár', '2026-12-29', 'Bratislava', 'h')`);
      const { rows } = await t.pool.query(`INSERT INTO players (tournament_id, name, personal_token_hash) VALUES ('previous', 'Jozef Hruška', 'test-1') RETURNING id`);
      await t.db.insert(playerDetections).values({ playerId: rows[0].id });
      await t.pool.query(`DELETE FROM players WHERE id = $1`, [rows[0].id]);
      expect((await t.db.execute(sql`SELECT count(*)::int AS n FROM player_detections`)).rows).toEqual([{ n: 0 }]);
    }));
});
