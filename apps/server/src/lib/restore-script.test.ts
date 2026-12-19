import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pkg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase } from './test-db.js';
import { requireDatabaseUrl } from './database-url.js';
import { getOrCreateTournament } from '../modules/tournament/service.js';
import { addPlayerByHand } from '../modules/registration/service.js';

const { Client } = pkg;

// These tests run compose/restore.sh with a fake `docker` on PATH. `docker compose exec postgres ...`
// runs the real psql and pg_restore of this machine against the real test Postgres (in CI the
// runner's PostgreSQL 16 client), so the new database, the restore, the swap by renaming and the
// way back really happen; only stopping and starting the app are pretended.
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const RESTORE = resolve(REPO_ROOT, 'compose/restore.sh');
const COMPOSE_FILE = resolve(REPO_ROOT, 'compose/staging.yml');
const MIGRATIONS = resolve(REPO_ROOT, 'apps/server/migrations');

const FAKE_DOCKER = `#!/bin/sh
echo "[\${IMAGE_TAG:-}] $*" >> "$FAKE_DIR/calls.log"
flag() { [ -e "$FAKE_DIR/$1" ]; }
case "$1" in
  info) exit 0 ;;
  inspect) if flag unhealthy; then echo unhealthy; else echo healthy; fi; exit 0 ;;
  compose) shift ;;
  *) exit 0 ;;
esac
while [ $# -gt 0 ]; do
  case "$1" in
    -p | --env-file | -f) shift 2 ;;
    *) break ;;
  esac
done
sub=$1
shift
case "$sub" in
  config) if flag published; then echo "    published: 80"; fi; exit 0 ;;
  ps)
    case "$*" in
      *--services*) if flag pg-running; then echo postgres; echo app; fi ;;
      *-q*) echo fakeid ;;
    esac
    exit 0 ;;
  # Through a pipe, as docker compose exec -T gives the command its input.
  # The command's own messages go to a file the test shows on failure (the script itself discards them).
  exec)
    [ "$1" = -T ] && shift; shift
    if [ -n "\${FAKE_PG_IMAGE:-}" ]; then
      # The Postgres image's own tools, as on a VM (the machine's client is another major version).
      cat | "$FAKE_REAL_DOCKER" run --rm -i --network host -e PGHOST -e PGPORT -e PGPASSWORD "$FAKE_PG_IMAGE" "$@" 2>>"$FAKE_DIR/server-messages.log"
      exit $?
    fi
    cat | "$@" 2>>"$FAKE_DIR/server-messages.log"; exit $? ;;
  stop) echo stopped >> "$FAKE_DIR/app.log"; exit 0 ;;
  up) echo started >> "$FAKE_DIR/app.log"; exit 0 ;;
esac
exit 0
`;

const TAG = 'a'.repeat(40);
const rootUrl = () => requireDatabaseUrl();

interface Lab {
  root: string;
  fakeDir: string;
  envFile: string;
  live: string;
  liveUrl: string;
}

const labs: string[] = [];

/** A copy of the migrations without the newest one, so a database can be one migration behind. */
function olderMigrations(): string {
  const dir = mkdtempSync(join(tmpdir(), 'older-migrations-'));
  labs.push(dir);
  cpSync(MIGRATIONS, dir, { recursive: true });
  const journalPath = join(dir, 'meta', '_journal.json');
  const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: unknown[] };
  journal.entries.pop();
  writeFileSync(journalPath, JSON.stringify(journal));
  return dir;
}

async function migrateTo(url: string, migrationsFolder: string) {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await migrate(drizzle(client), { migrationsFolder });
  } finally {
    await client.end();
  }
}
const databases: string[] = [];

async function query<T = Record<string, unknown>>(url: string, text: string, values: unknown[] = []): Promise<T[]> {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    return (await client.query(text, values)).rows as T[];
  } finally {
    await client.end();
  }
}

function urlFor(name: string): string {
  const url = new URL(rootUrl());
  url.pathname = `/${name}`;
  return url.toString();
}

async function databasesLike(prefix: string): Promise<string[]> {
  const rows = await query<{ datname: string }>(
    rootUrl(),
    `SELECT datname FROM pg_database WHERE starts_with(datname, $1) ORDER BY datname`,
    [prefix],
  );
  return rows.map((row) => row.datname);
}

/** A migrated database with two players (synthetic names), under a fake stack's .env. */
async function makeLab(options: { migrationsFolder?: string } = {}): Promise<Lab> {
  const made = await createTestDatabase({ migrate: !options.migrationsFolder });
  if (options.migrationsFolder) await migrate(made.db, { migrationsFolder: options.migrationsFolder });
  const live = made.dbName;
  databases.push(live);
  if (options.migrationsFolder) {
    // One migration behind: the services expect the newest schema, so plain SQL with the columns every version has.
    await made.pool.query(`INSERT INTO tournaments (id, name, date, venue, referee_pin_hash) VALUES ('t-old', 'Rally', '2026-12-29', 'Hala', 'x')`);
    await made.pool.query(`INSERT INTO players (tournament_id, name, personal_token_hash) VALUES ('t-old', 'Jana Kováčová', 'made-up-hash')`);
  } else {
    await getOrCreateTournament(made.db);
    await addPlayerByHand(made.db, { name: 'Jana Kováčová', age: 20, sex: 'F' });
  }
  // The script closes other connections; from here this test uses short-lived clients only.
  await made.pool.end();
  const liveUrl = urlFor(live);

  const root = mkdtempSync(join(tmpdir(), 'restore-lab-'));
  labs.push(root);
  const fakeDir = join(root, 'fake');
  const bin = join(root, 'bin');
  mkdirSync(fakeDir);
  mkdirSync(bin);
  mkdirSync(join(root, 'backups'));
  writeFileSync(join(bin, 'docker'), FAKE_DOCKER, { mode: 0o755 });
  writeFileSync(join(fakeDir, 'pg-running'), '');
  const url = new URL(rootUrl());
  const values: Record<string, string> = {
    STACK: 'staging',
    POSTGRES_USER: decodeURIComponent(url.username) || 'postgres',
    POSTGRES_DB: live,
    POSTGRES_PASSWORD: 'c'.repeat(48),
    DATABASE_URL: `postgresql://tournaments:${'c'.repeat(48)}@postgres:5432/${live}`,
  };
  const envFile = join(root, '.env');
  writeFileSync(
    envFile,
    Object.entries(values)
      .map(([k, v]) => `${k}='${v}'`)
      .join('\n') + '\n',
    { mode: 0o600 },
  );
  chmodSync(envFile, 0o600);
  writeFileSync(join(root, '.deploy-staging.tags'), `healthy=${TAG}\nprevious_healthy=\nstarted=\n`);
  return { root, fakeDir, envFile, live, liveUrl };
}

function pgEnv(): Record<string, string> {
  const url = new URL(rootUrl());
  return {
    PGHOST: url.hostname,
    PGPORT: url.port || '5432',
    ...(url.password ? { PGPASSWORD: decodeURIComponent(url.password) } : {}),
  };
}

/** A backup made the way deploy.sh makes one: custom format, mode 600, named by stack and UTC time. */
/**
 * On a VM, pg_dump and pg_restore run inside the stack's own Postgres container, so they always match the server.
 * A machine's client can be newer (pg_restore 17 and later send transaction_timeout, which Postgres 16 refuses), so
 * these tests use tools of the server's major version: the machine's own when they match, else
 * /usr/lib/postgresql/<major>/bin, else the postgres:<major>-alpine image through the real docker (the CI runner).
 */
let pgBin = '';
let pgImage = '';
let realDocker = '';
beforeAll(async () => {
  const [{ server_version_num: num }] = await query<{ server_version_num: string }>(rootUrl(), 'SHOW server_version_num');
  const major = String(Math.floor(Number(num) / 10000));
  const clientMajor = /\b(\d+)\.\d+/.exec(spawnSync('pg_restore', ['--version'], { encoding: 'utf8' }).stdout)?.[1];
  if (clientMajor === major) return;
  const dir = `/usr/lib/postgresql/${major}/bin`;
  if (existsSync(join(dir, 'pg_restore'))) {
    pgBin = dir;
    return;
  }
  realDocker = spawnSync('sh', ['-c', 'command -v docker'], { encoding: 'utf8' }).stdout.trim();
  const image = `postgres:${major}-alpine`;
  if (!realDocker || spawnSync(realDocker, ['run', '--rm', image, 'pg_restore', '--version']).status !== 0) {
    throw new Error(`pg_restore on PATH is ${clientMajor}, the server is ${major}; neither ${dir} nor the image ${image} can be used`);
  }
  pgImage = image;
}, 180_000);

function withPgBin(path: string): string {
  return pgBin ? `${pgBin}${delimiter}${path}` : path;
}

function backUp(lab: Lab, stamp = '20261228T080000Z'): string {
  const file = join(lab.root, 'backups', `staging-${stamp}.dump`);
  const args = ['--format=custom', `--dbname=${lab.liveUrl}`];
  const result = pgImage
    ? spawnSync(realDocker, ['run', '--rm', '--network', 'host', pgImage, 'pg_dump', ...args], { maxBuffer: 256 * 1024 * 1024 })
    : spawnSync('pg_dump', args, { env: { ...process.env, PATH: withPgBin(process.env.PATH ?? '') }, maxBuffer: 256 * 1024 * 1024 });
  expect(result.status, String(result.stderr)).toBe(0);
  writeFileSync(file, result.stdout, { mode: 0o600 });
  chmodSync(file, 0o600);
  return file;
}

function restore(lab: Lab, args: string[]) {
  return spawnSync('sh', [RESTORE, 'staging', ...args, '--env-file', lab.envFile, '--file', COMPOSE_FILE, '--health-wait', '2'], {
    encoding: 'utf8',
    input: '',
    env: {
      ...process.env,
      ...pgEnv(),
      PATH: `${join(lab.root, 'bin')}${delimiter}${withPgBin(process.env.PATH ?? '')}`,
      FAKE_DIR: lab.fakeDir,
      FAKE_PG_IMAGE: pgImage,
      FAKE_REAL_DOCKER: realDocker,
    },
  });
}

/** What psql and pg_restore said (synthetic data only); shown when an assertion fails. */
function serverMessages(lab: Lab): string {
  try {
    return readFileSync(join(lab.fakeDir, 'server-messages.log'), 'utf8').slice(-2000);
  } catch {
    return '';
  }
}

function appLog(lab: Lab): string[] {
  try {
    return readFileSync(join(lab.fakeDir, 'app.log'), 'utf8').trim().split('\n').filter(Boolean);
  } catch {
    return [];
  }
}

async function tableNames(url: string): Promise<string[]> {
  const rows = await query<{ tablename: string }>(url, `SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`);
  return rows.map((row) => row.tablename);
}

afterEach(async () => {
  for (const dir of labs.splice(0)) rmSync(dir, { recursive: true, force: true });
  for (const name of databases.splice(0)) {
    for (const found of await databasesLike(name)) {
      await query(rootUrl(), `DROP DATABASE IF EXISTS "${found}" WITH (FORCE)`);
    }
  }
});

describe.skipIf(process.platform === 'win32')('compose/restore.sh (PLT-007 AC2, #748)', { timeout: 120_000 }, () => {
  it('PLT-007 AC2: back up, add a table with a foreign key to an old one, restore, migrate again', async () => {
    // The backup is taken one migration behind; a newer migration then runs before the restore.
    const lab = await makeLab({ migrationsFolder: olderMigrations() });
    const file = backUp(lab);
    const before = await tableNames(lab.liveUrl);
    const applied = async (url: string) =>
      Number((await query<{ n: string }>(url, 'SELECT count(*) AS n FROM drizzle.__drizzle_migrations'))[0].n);
    const appliedBefore = await applied(lab.liveUrl);
    await migrateTo(lab.liveUrl, MIGRATIONS);
    expect(await applied(lab.liveUrl)).toBe(appliedBefore + 1);
    await query(lab.liveUrl, `CREATE TABLE later_notes (id int PRIMARY KEY, player_id uuid REFERENCES players(id))`);
    await query(lab.liveUrl, `INSERT INTO later_notes SELECT 1, id FROM players LIMIT 1`);

    const result = restore(lab, [file, '--confirm', 'staging']);
    expect(result.stderr, serverMessages(lab)).toContain('The app is healthy');
    expect(result.status).toBe(0);

    // the live name now holds the backup: the later table and the newer migration are gone, the rows are back
    expect(await tableNames(lab.liveUrl)).toEqual(before);
    expect(await applied(lab.liveUrl)).toBe(appliedBefore);
    const names = await query<{ name: string }>(lab.liveUrl, 'SELECT name FROM players');
    expect(names.map((row) => row.name)).toEqual(['Jana Kováčová']);
    // the database before is kept under another name, with the later table
    const kept = (await databasesLike(`${lab.live}_before_`))[0];
    expect(kept).toMatch(new RegExp(`^${lab.live}_before_\\d{8}t\\d{6}z$`));
    expect(await tableNames(urlFor(kept))).toContain('later_notes');
    expect(await databasesLike(`${lab.live}_restore_`)).toEqual([]);

    // the app was stopped before the swap and started after it, with the recorded healthy tag
    expect(appLog(lab)).toEqual(['stopped', 'started']);
    expect(readFileSync(join(lab.fakeDir, 'calls.log'), 'utf8')).toContain(`[${TAG}] compose -p tournaments-staging`);

    // migrating again (the migrate container does this on start) applies the newer migration to the restored data
    await migrateTo(lab.liveUrl, MIGRATIONS);
    expect(await applied(lab.liveUrl)).toBe(appliedBefore + 1);
    expect((await query<{ n: string }>(lab.liveUrl, 'SELECT count(*) AS n FROM players'))[0].n).toBe('1');

    // the output says how to go back, how to remove the kept database, and to repeat deletions
    expect(result.stderr).toContain(`--go-back ${kept}`);
    expect(result.stderr).toContain(`exec postgres dropdb -U`);
    expect(result.stderr).toContain('Repeat those deletions now');
  });

  it('PLT-007 AC2: a cut-off file changes nothing: the site keeps running on the same database', async () => {
    const lab = await makeLab();
    const file = backUp(lab);
    truncateSync(file, Math.floor(statSync(file).size * 0.9));
    const before = await databasesLike(lab.live);

    const result = restore(lab, [file, '--confirm', 'staging']);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('the file cannot be read as a backup (pg_restore --list exit code');
    expect(await databasesLike(lab.live)).toEqual(before);
    expect(appLog(lab)).toEqual([]);
    expect(await tableNames(lab.liveUrl)).toContain('players');
  });

  it('PLT-007 AC2: a file that fails while restoring changes nothing: the new database is removed, the site keeps running', async () => {
    const lab = await makeLab();
    const file = backUp(lab);
    // Damage the data near the end of the file, keeping its table of contents readable.
    const bytes = readFileSync(file);
    const listed = spawnSync('pg_restore', ['--list', file], { encoding: 'utf8' });
    expect(listed.status).toBe(0);
    bytes.fill(0, bytes.length - 400, bytes.length - 40);
    writeFileSync(file, bytes, { mode: 0o600 });
    expect(spawnSync('pg_restore', ['--list', file]).status).toBe(0);
    const before = await databasesLike(lab.live);

    const result = restore(lab, [file, '--confirm', 'staging']);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Restoring into the new database');
    expect(result.stderr).toMatch(/the restore failed \(pg_restore exit code \d+\)\. The site still runs on .*, unchanged\./);
    expect(result.stdout + result.stderr).not.toContain('Jana');
    expect(await databasesLike(lab.live)).toEqual(before);
    expect(appLog(lab)).toEqual([]);
    expect(await tableNames(lab.liveUrl)).toContain('players');
  });

  it('PLT-007 AC2: refuses to replace a database that holds data without an explicit confirmation', async () => {
    const lab = await makeLab();
    const file = backUp(lab);
    const before = await databasesLike(lab.live);

    const silent = restore(lab, [file]);
    expect(silent.status).toBe(1);
    expect(silent.stderr).toMatch(/holds \d+ tables\. Add --confirm staging to replace it\. Nothing was changed\./);
    const wrong = restore(lab, [file, '--confirm', 'production']);
    expect(wrong.status).toBe(1);
    expect(wrong.stderr).toContain("--confirm must be the stack's name (staging)");
    expect(await databasesLike(lab.live)).toEqual(before);
    expect(appLog(lab)).toEqual([]);
  });

  it('PLT-007 AC2: goes back to the kept database with --go-back', async () => {
    const lab = await makeLab();
    const file = backUp(lab);
    await query(lab.liveUrl, `CREATE TABLE later_notes (id int PRIMARY KEY)`);
    expect(restore(lab, [file, '--confirm', 'staging']).status).toBe(0);
    const kept = (await databasesLike(`${lab.live}_before_`))[0];

    await new Promise((r) => setTimeout(r, 1100));
    const back = restore(lab, ['--go-back', kept, '--confirm', 'staging']);
    expect(back.stderr).toContain(`Went back: ${lab.live} is the database that was kept as ${kept}`);
    expect(back.status).toBe(0);
    expect(await tableNames(lab.liveUrl)).toContain('later_notes');
    expect(await databasesLike(`${lab.live}_undone_`)).toHaveLength(1);

    const bad = restore(lab, ['--go-back', 'postgres', '--confirm', 'staging']);
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain('--go-back takes a database this script kept');
  });

  it('PLT-007 AC2: when the stack does not get healthy, it prints the exact way back', async () => {
    const lab = await makeLab();
    const file = backUp(lab);
    writeFileSync(join(lab.fakeDir, 'unhealthy'), '');
    const result = restore(lab, [file, '--confirm', 'staging']);
    expect(result.status).toBe(1);
    const kept = (await databasesLike(`${lab.live}_before_`))[0];
    expect(result.stderr, serverMessages(lab)).toContain('RESTORE FAILED');
    expect(result.stderr).toContain(`--go-back ${kept} --env-file ${lab.envFile} --confirm staging`);
  });

  it('PLT-007 AC2: checks the lock, the file, the tag and Postgres before changing anything', async () => {
    const lab = await makeLab();
    const file = backUp(lab);
    const before = await databasesLike(lab.live);

    writeFileSync(join(lab.root, '.deploy-staging.lock'), `${process.pid}\n`);
    expect(restore(lab, [file, '--confirm', 'staging']).stderr).toContain(`a deploy or restore of staging is running (process ${process.pid})`);
    rmSync(join(lab.root, '.deploy-staging.lock'));

    const other = join(lab.root, 'backups', 'production-20261228T080000Z.dump');
    writeFileSync(other, readFileSync(file), { mode: 0o600 });
    expect(restore(lab, [other, '--confirm', 'staging']).stderr).toContain('the file is not a backup of staging');

    chmodSync(file, 0o644);
    expect(restore(lab, [file, '--confirm', 'staging']).stderr).toContain('the backup file must have mode 600');
    chmodSync(file, 0o600);

    rmSync(join(lab.fakeDir, 'pg-running'));
    expect(restore(lab, [file, '--confirm', 'staging']).stderr).toContain('the database of staging is not running');
    writeFileSync(join(lab.fakeDir, 'pg-running'), '');

    writeFileSync(join(lab.fakeDir, 'published'), '');
    expect(restore(lab, [file, '--confirm', 'staging']).stderr).toContain('the Compose file publishes a port');
    rmSync(join(lab.fakeDir, 'published'));

    const mismatched = await makeLab();
    const lines = readFileSync(mismatched.envFile, 'utf8').replace(/(DATABASE_URL='[^']*\/)[^']*'/, "$1other'");
    writeFileSync(mismatched.envFile, lines, { mode: 0o600 });
    expect(restore(mismatched, [backUp(mismatched), '--confirm', 'staging']).stderr).toContain(
      'the database in DATABASE_URL is not POSTGRES_DB',
    );

    rmSync(join(lab.root, '.deploy-staging.tags'));
    expect(restore(lab, [file, '--confirm', 'staging']).stderr).toContain('no healthy tag is recorded for staging');

    expect(await databasesLike(lab.live)).toEqual(before);
    expect(appLog(lab)).toEqual([]);
  });

  it('PLT-007 AC2: errors show exit codes and object names only, never row values', async () => {
    const lab = await makeLab();
    const file = backUp(lab);
    truncateSync(file, Math.floor(statSync(file).size * 0.9));
    const result = restore(lab, [file, '--confirm', 'staging']);
    expect(result.status).toBe(1);
    expect(result.stdout + result.stderr).not.toContain('Jana');
    expect(result.stdout + result.stderr).not.toContain('c'.repeat(48));
  });
});
