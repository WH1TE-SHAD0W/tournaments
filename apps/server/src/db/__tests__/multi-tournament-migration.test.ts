import { describe, it, expect } from 'vitest';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { eq } from 'drizzle-orm';
import { createTestDatabase, type TestDatabase } from '../../lib/test-db.js';
import { seedAdmins } from '../../modules/auth/seed.js';
import { user } from '../../modules/auth/schema.js';
import { tournaments } from '../../modules/tournament/schema.js';
import { players } from '../../modules/registration/schema.js';
import { auditEntries } from '../../modules/audit/schema.js';
import { currentTournamentId, generateTournamentId } from '../../lib/current-tournament.js';
import { getOrCreateTournament, getTournamentSummary } from '../../modules/tournament/service.js';

// #1024: the migration that ends the single `current` tournament (ADM-013). A database is migrated up
// to the previous migration, seeded with a `current` tournament and its records (synthetic Slovak
// names, docs/05-slovak.md), then migrated to the latest. Nothing may be lost and every record must
// hang off the new generated id.

const realFolder = resolve(fileURLToPath(new URL('../../../migrations', import.meta.url)));
const MIGRATION_TAG = '0017_serious_forge';
const ID_PATTERN = /^[a-z0-9]{10}$/;

/** A copy of the migrations folder that stops just before this issue's migration. */
function folderBeforeMigration(): string {
  const folder = mkdtempSync(join(tmpdir(), 'migrations-before-1024-'));
  cpSync(realFolder, folder, { recursive: true });
  const journalPath = join(folder, 'meta', '_journal.json');
  const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: Array<{ tag: string }> };
  const cut = journal.entries.findIndex((e) => e.tag === MIGRATION_TAG);
  expect(cut).toBeGreaterThan(0);
  const dropped = journal.entries.slice(cut).map((e) => e.tag);
  journal.entries = journal.entries.slice(0, cut);
  writeFileSync(journalPath, JSON.stringify(journal));
  for (const file of readdirSync(folder)) {
    if (dropped.some((tag) => file === `${tag}.sql`)) rmSync(join(folder, file));
  }
  return folder;
}

async function databaseBeforeMigration(): Promise<{ t: TestDatabase; folder: string }> {
  const t = await createTestDatabase({ migrate: false });
  const folder = folderBeforeMigration();
  await migrate(t.db, { migrationsFolder: folder });
  return { t, folder };
}

const ADMIN_EMAIL = 'spravca@example.test';
const OTHER_EMAIL = 'druhy.spravca@example.test';
// One sign-in secret per account, made per run: nothing secret-like is stored in the repository.
const secrets = new Map([ADMIN_EMAIL, OTHER_EMAIL].map((email) => [email, `t-${randomUUID()}`]));

/** The `.env` admin slots (ADMIN_<n>_EMAIL and its secret), in the order given. */
function adminEnv(emails: string[]): NodeJS.ProcessEnv {
  return Object.fromEntries(
    emails.flatMap((email, i) => [
      [`ADMIN_${i + 1}_EMAIL`, email],
      [`ADMIN_${i + 1}_PASSWORD`, secrets.get(email)],
    ]),
  );
}
const P_DIV = '11111111-1111-4111-8111-111111111111';
const P_DIV2 = '22222222-2222-4222-8222-222222222222';
const P_POOL = '33333333-3333-4333-8333-333333333333';

/** The old schema's records, written as SQL (the Drizzle schema in the code is already the new one). */
async function seedOldTournament(t: TestDatabase): Promise<void> {
  const q = (sql: string, params: unknown[] = []) => t.pool.query(sql, params);
  await q(`INSERT INTO "user" (id, name, email, email_verified, role, created_at, updated_at)
           VALUES ('admin-one', 'Jozef Horváth', $1, true, 'admin', now(), now()),
                  ('admin-two', 'Mária Kováčová', $2, true, 'admin', now(), now())`, [ADMIN_EMAIL, OTHER_EMAIL]);
  await q(`INSERT INTO tournaments (id, name, date, venue, status, settings, registration_key_hash, referee_pin_hash, pin_version)
           VALUES ('current', 'Rally — Slovenský pohár', '2026-12-29', 'Bratislava', 'Running', '{"playerCap":64}',
                   'reg-hash-not-real', 'pin-hash-not-real', 3)`);
  await q(`INSERT INTO divisions (id, tournament_id, name, stage) VALUES
           ('current-men-18-35', 'current', 'Muži 18–35', 'group_stage'),
           ('current-women', 'current', 'Ženy', 'pool')`);
  await q(`INSERT INTO tables (id, tournament_id, label) VALUES ('tbl-1', 'current', 'Stôl 1'), ('tbl-2', 'current', 'Stôl 2')`);
  await q(`INSERT INTO players (id, name, age, sex, division_id, personal_token_hash) VALUES
           ($1, 'Peter Novák', 30, 'M', 'current-men-18-35', 'token-hash-not-real-1'),
           ($2, 'Ján Varga', 28, 'M', 'current-men-18-35', 'token-hash-not-real-2'),
           ($3, 'Lucia Szabová', 25, 'F', NULL, 'token-hash-not-real-3')`, [P_DIV, P_DIV2, P_POOL]);
  await q(`INSERT INTO groups (id, division_id, name, table_id) VALUES ('grp-a', 'current-men-18-35', 'A', 'tbl-1')`);
  await q(`INSERT INTO group_memberships (id, group_id, player_id, position) VALUES ('gm-1', 'grp-a', $1, 1), ('gm-2', 'grp-a', $2, 2)`, [P_DIV, P_DIV2]);
  await q(`INSERT INTO matches (id, division_id, group_id, round, player_a_id, player_b_id, table_id, status)
           VALUES ('m-1', 'current-men-18-35', 'grp-a', 1, $1, $2, 'tbl-1', 'in_play'),
                  ('m-2', 'current-men-18-35', 'grp-a', 2, $2, $1, 'tbl-1', 'scheduled')`, [P_DIV, P_DIV2]);
  await q(`INSERT INTO games (id, match_id, index, points_a, points_b) VALUES ('g-1', 'm-1', 1, 11, 7)`);
  await q(`INSERT INTO live_match_states (match_id, current_set, points_a, points_b) VALUES ('m-1', 2, 3, 4)`);
  await q(`INSERT INTO issue_flags (kind, referee_name, table_id, match_id) VALUES ('dispute', 'Zuzana', 'tbl-1', 'm-1')`);
  await q(`INSERT INTO audit_entries (who, what, player_id) VALUES
           ($1, 'player.add', $2), ($1, 'division.create', NULL), ('referee: Zuzana', 'score_change', NULL)`, [ADMIN_EMAIL, P_POOL]);
}

const COUNTED = ['tournaments', 'divisions', 'tables', 'players', 'groups', 'group_memberships', 'matches', 'games', 'live_match_states', 'issue_flags', 'audit_entries', '"user"'];

async function counts(t: TestDatabase): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const table of COUNTED) out[table] = (await t.pool.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n as number;
  return out;
}

describe('#1024 migration: the `current` tournament moves to a generated id', () => {
  it('ADM-013 AC1: the tournament gets a generated id and keeps all its data; nothing is lost', async () => {
    const { t, folder } = await databaseBeforeMigration();
    try {
      await seedOldTournament(t);
      const before = await counts(t);
      await migrate(t.db, { migrationsFolder: realFolder });
      expect(await counts(t)).toEqual(before);

      const rows = await t.db.select().from(tournaments);
      expect(rows).toHaveLength(1);
      const [moved] = rows;
      expect(moved.id).toMatch(ID_PATTERN);
      expect(moved.id).not.toBe('current');
      expect(moved).toMatchObject({
        name: 'Rally — Slovenský pohár', date: '2026-12-29', venue: 'Bratislava', status: 'Running',
        settings: '{"playerCap":64}', registrationKeyHash: 'reg-hash-not-real', refereePinHash: 'pin-hash-not-real', pinVersion: 3,
      });

      // Divisions and tables point to the new id; ids derived from `current` are kept as they were.
      const divs = (await t.pool.query(`SELECT id, tournament_id FROM divisions ORDER BY id`)).rows;
      expect(divs).toEqual([
        { id: 'current-men-18-35', tournament_id: moved.id },
        { id: 'current-women', tournament_id: moved.id },
      ]);
      const tbls = (await t.pool.query(`SELECT DISTINCT tournament_id FROM tables`)).rows;
      expect(tbls).toEqual([{ tournament_id: moved.id }]);
      // Records below divisions and tables still hang off them unchanged.
      expect((await t.pool.query(`SELECT division_id, table_id FROM groups`)).rows).toEqual([{ division_id: 'current-men-18-35', table_id: 'tbl-1' }]);
      expect((await t.pool.query(`SELECT id FROM matches WHERE division_id = 'current-men-18-35' ORDER BY id`)).rows).toEqual([{ id: 'm-1' }, { id: 'm-2' }]);
      expect((await t.pool.query(`SELECT points_a, points_b FROM live_match_states WHERE match_id = 'm-1'`)).rows).toEqual([{ points_a: 3, points_b: 4 }]);

      // The services find the migrated tournament without knowing its id.
      expect(await currentTournamentId(t.db)).toBe(moved.id);
      expect((await getTournamentSummary(t.db))?.id).toBe(moved.id);
      expect((await getOrCreateTournament(t.db)).id).toBe(moved.id);
      expect(await t.db.select().from(tournaments)).toHaveLength(1);
    } finally {
      rmSync(folder, { recursive: true, force: true });
      await t.cleanup();
    }
  }, 60_000);

  it('ADM-011 AC7: every player (a pool player without a division too) and every audit entry belongs to the moved tournament', async () => {
    const { t, folder } = await databaseBeforeMigration();
    try {
      await seedOldTournament(t);
      await migrate(t.db, { migrationsFolder: realFolder });
      const [moved] = await t.db.select().from(tournaments);

      const ps = await t.db.select({ id: players.id, tournamentId: players.tournamentId }).from(players);
      expect(ps).toHaveLength(3);
      expect(ps.every((p) => p.tournamentId === moved.id)).toBe(true);
      expect(ps.find((p) => p.id === P_POOL)?.tournamentId).toBe(moved.id);

      const entries = await t.db.select({ tournamentId: auditEntries.tournamentId }).from(auditEntries);
      expect(entries).toHaveLength(3);
      expect(entries.every((e) => e.tournamentId === moved.id)).toBe(true);

      // players.tournament_id is required and must name a tournament; audit entries may name none.
      await expect(
        t.pool.query(`INSERT INTO players (name, personal_token_hash) VALUES ('Katarína Molnárová', 'token-hash-not-real-4')`),
      ).rejects.toMatchObject({ code: '23502' });
      await expect(
        t.pool.query(`INSERT INTO players (name, personal_token_hash, tournament_id) VALUES ('Katarína Molnárová', 'token-hash-not-real-4', 'nonexistent')`),
      ).rejects.toMatchObject({ code: '23503' });
      await t.pool.query(`INSERT INTO audit_entries (who, what) VALUES ($1, 'account.approve')`, [ADMIN_EMAIL]);
      // A tournament that still has players cannot be deleted (ADM-012 item 2 is enforced again in #1026).
      await expect(t.pool.query(`DELETE FROM tournaments WHERE id = $1`, [moved.id])).rejects.toMatchObject({ code: '23503' });
    } finally {
      rmSync(folder, { recursive: true, force: true });
      await t.cleanup();
    }
  }, 60_000);

  it('ADM-013 AC2: after the migration, the first `.env` account owns the moved tournament (set at start-up)', async () => {
    const { t, folder } = await databaseBeforeMigration();
    try {
      await seedOldTournament(t);
      await migrate(t.db, { migrationsFolder: realFolder });
      const [moved] = await t.db.select().from(tournaments);
      expect(moved.ownerId).toBeNull(); // the migration cannot read the `.env`
      await seedAdmins(t.db, adminEnv([ADMIN_EMAIL, OTHER_EMAIL]));
      const [owned] = await t.db.select().from(tournaments);
      const [first] = await t.db.select().from(user).where(eq(user.email, ADMIN_EMAIL));
      expect(owned.ownerId).toBe(first.id);

      // A later start with the accounts listed the other way round changes nothing: the owner stays.
      await seedAdmins(t.db, adminEnv([OTHER_EMAIL, ADMIN_EMAIL]));
      expect((await t.db.select().from(tournaments))[0].ownerId).toBe(first.id);
      // The owner cannot be deleted while it owns a tournament.
      await expect(t.pool.query(`DELETE FROM "user" WHERE id = $1`, [first.id])).rejects.toMatchObject({ code: '23503' });
    } finally {
      rmSync(folder, { recursive: true, force: true });
      await t.cleanup();
    }
  }, 60_000);

  it('ADM-013 AC3: several tournaments can then be created; nothing limits the database to one', async () => {
    const { t, folder } = await databaseBeforeMigration();
    try {
      await seedOldTournament(t);
      await migrate(t.db, { migrationsFolder: realFolder });
      for (const name of ['Vianočný turnaj', 'Novoročný turnaj']) {
        await t.db.insert(tournaments).values({ id: generateTournamentId(), name, date: '2027-01-02', venue: 'Nitra', refereePinHash: 'pin-hash-not-real' });
      }
      expect(await t.db.select().from(tournaments)).toHaveLength(3);
    } finally {
      rmSync(folder, { recursive: true, force: true });
      await t.cleanup();
    }
  }, 60_000);

  it('ADM-013 AC1: a database without a `current` tournament migrates and stays empty', async () => {
    const { t, folder } = await databaseBeforeMigration();
    try {
      await migrate(t.db, { migrationsFolder: realFolder });
      expect(await t.db.select().from(tournaments)).toHaveLength(0);
    } finally {
      rmSync(folder, { recursive: true, force: true });
      await t.cleanup();
    }
  }, 60_000);

  it('ADM-009 AC2, ADM-010 AC2: existing admins become approved platform admins; a new account is a pending organiser', async () => {
    const { t, folder } = await databaseBeforeMigration();
    try {
      await seedOldTournament(t);
      await migrate(t.db, { migrationsFolder: realFolder });
      const existing = await t.db.select({ role: user.role, approvalStatus: user.approvalStatus }).from(user);
      expect(existing).toEqual([
        { role: 'platform_admin', approvalStatus: 'approved' },
        { role: 'platform_admin', approvalStatus: 'approved' },
      ]);
      await t.pool.query(`INSERT INTO "user" (id, name, email, email_verified, created_at, updated_at)
                          VALUES ('org-1', 'Peter Novák', 'organizator@example.test', false, now(), now())`);
      const [fresh] = await t.db.select({ role: user.role, approvalStatus: user.approvalStatus }).from(user).where(eq(user.id, 'org-1'));
      expect(fresh).toEqual({ role: 'organiser', approvalStatus: 'pending' });
    } finally {
      rmSync(folder, { recursive: true, force: true });
      await t.cleanup();
    }
  }, 60_000);
});

describe('#1024 tournament ids and states', () => {
  it('ADM-002 AC4: a generated id is 10 characters from a-z and 0-9', () => {
    const ids = new Set(Array.from({ length: 500 }, () => generateTournamentId()));
    for (const id of ids) expect(id).toMatch(ID_PATTERN);
    expect(ids.size).toBe(500);
  });

  it('ADM-002 AC3, ADM-012 AC1: a tournament is created with a generated id and can be stored as Archived', async () => {
    const t = await createTestDatabase();
    try {
      const created = await getOrCreateTournament(t.db);
      expect(created.id).toMatch(ID_PATTERN);
      expect(created.ownerId).toBeNull();
      await t.db.update(tournaments).set({ status: 'Archived' }).where(eq(tournaments.id, created.id));
      expect((await t.db.select().from(tournaments))[0].status).toBe('Archived');
    } finally {
      await t.cleanup();
    }
  });
});
