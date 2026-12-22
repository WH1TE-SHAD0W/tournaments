import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pkg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const { Client } = pkg;

// These tests run the restore command of compose/ansible/roles/cluster_start/tasks/import.yml (#1376)
// with the real docker against a throwaway Postgres 16 container, prepared by the cluster's own
// post-bootstrap.sh. As on a node, the container runs as postgres and the dump on the host is mode 600
// and belongs to another user. Synthetic data only.
const REPO_ROOT = resolve(import.meta.dirname, '../../../..');
const IMPORT_TASKS = resolve(REPO_ROOT, 'compose/ansible/roles/cluster_start/tasks/import.yml');
const POST_BOOTSTRAP = resolve(REPO_ROOT, 'compose/cluster/patroni/post-bootstrap.sh');
const PATRONI_DOCKERFILE = resolve(REPO_ROOT, 'compose/cluster/patroni/Dockerfile');
const MIGRATIONS = resolve(REPO_ROOT, 'apps/server/migrations');

const CONTAINER = `cluster-import-test-${process.pid}-${Date.now()}`;
// The same Postgres image the Patroni image is built from.
const IMAGE = /^FROM (\S+)/m.exec(readFileSync(PATRONI_DOCKERFILE, 'utf8'))![1];

/** The folded `cmd: >-` of the restore task, with its two variables filled in. */
function restoreCommand(appRoot: string): string {
  const lines = readFileSync(IMPORT_TASKS, 'utf8').split(/\r?\n/);
  const task = lines.findIndex((l) => l.startsWith('- name: Restore the dump'));
  const start = lines.findIndex((l, i) => i > task && l.trim() === 'cmd: >-');
  if (task < 0 || start < 0)
    throw new Error('The restore task or its cmd was not found in import.yml');
  const indent = lines[start].indexOf('cmd:') + 2;
  const body: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (!line.startsWith(' '.repeat(indent))) break;
    // A more indented line would keep its newline in YAML; this reader only joins.
    if (line[indent] === ' ') throw new Error('The restore cmd has an indented line');
    body.push(line.slice(indent));
  }
  const command = body
    .join(' ')
    .replaceAll('{{ app_root }}', appRoot)
    .replaceAll('tournaments_cluster_patroni', CONTAINER);
  if (command.includes('{{'))
    throw new Error('The restore cmd has a variable this test does not fill in');
  return command;
}

function docker(args: string[], input?: string | Buffer) {
  const result = spawnSync('docker', args, { input, maxBuffer: 256 * 1024 * 1024 });
  if (result.status !== 0)
    throw new Error(`docker ${args[0]} failed: ${String(result.stderr ?? result.error)}`);
  return result.stdout;
}

function sql(database: string, text: string): string {
  return docker(['exec', CONTAINER, 'psql', '-v', 'ON_ERROR_STOP=1', '-d', database, '-tAc', text])
    .toString()
    .trim();
}

const tableCount = () =>
  sql(
    'tournaments',
    `SELECT count(*) FROM information_schema.tables WHERE table_schema NOT IN ('pg_catalog', 'information_schema')`,
  );

/** A new, empty cluster database, made as the cluster makes it. */
function emptyClusterDatabase() {
  sql('postgres', 'DROP DATABASE IF EXISTS tournaments WITH (FORCE)');
  docker(
    ['exec', '-i', '-e', 'POSTGRES_APP_PASSWORD=example-not-a-secret', CONTAINER, 'sh'],
    readFileSync(POST_BOOTSTRAP, 'utf8').replaceAll('\r\n', '\n'),
  );
}

let appRoot = '';
let dump: Buffer;

function runImport(contents: Buffer) {
  const file = join(appRoot, 'import.dump');
  writeFileSync(file, contents);
  chmodSync(file, 0o600);
  return spawnSync('sh', ['-c', restoreCommand(appRoot)], { encoding: 'utf8' });
}

const leftInContainer = () => docker(['exec', CONTAINER, 'sh', '-c', 'ls /tmp']).toString().trim();

describe.skipIf(process.platform === 'win32')('cluster import (PLT-015, #1376)', () => {
  beforeAll(async () => {
    appRoot = mkdtempSync(join(tmpdir(), 'cluster-import-'));
    docker([
      'run',
      '-d',
      '--name',
      CONTAINER,
      '--user',
      'postgres',
      '-e',
      'POSTGRES_HOST_AUTH_METHOD=trust',
      '-p',
      '127.0.0.1::5432',
      IMAGE,
    ]);
    const port = docker(['port', CONTAINER, '5432/tcp']).toString().trim().split(':').pop();
    // Over TCP: the image's first-start server listens on the socket only, so this waits for the real one.
    const deadline = Date.now() + 60_000;
    while (spawnSync('docker', ['exec', CONTAINER, 'pg_isready', '-h', '127.0.0.1']).status !== 0) {
      if (Date.now() > deadline)
        throw new Error('Postgres in the test container did not become ready');
      await new Promise((r) => setTimeout(r, 500));
    }

    // The source: a migrated database with one synthetic player, dumped as backup-cluster.sh dumps it.
    sql('postgres', 'CREATE DATABASE source');
    const client = new Client({
      connectionString: `postgresql://postgres@127.0.0.1:${port}/source`,
    });
    await client.connect();
    try {
      await migrate(drizzle(client), { migrationsFolder: MIGRATIONS });
      await client.query(
        `INSERT INTO tournaments (id, name, date, venue, referee_pin_hash) VALUES ('t-1', 'Choppa', '2026-12-29', 'Hala', 'x')`,
      );
      await client.query(
        `INSERT INTO players (tournament_id, name, personal_token_hash) VALUES ('t-1', 'Jana Kováčová', 'made-up-hash')`,
      );
    } finally {
      await client.end();
    }
    dump = docker(['exec', CONTAINER, 'pg_dump', '--format=custom', '-d', 'source']);
  }, 240_000);

  afterAll(() => {
    spawnSync('docker', ['rm', '-f', '-v', CONTAINER]);
    if (appRoot) rmSync(appRoot, { recursive: true, force: true });
  });

  it('PLT-015 AC8: import.yml restores a dump of a migrated database into the empty cluster database', () => {
    emptyClusterDatabase();
    expect(tableCount()).toBe('0');

    const result = runImport(dump);

    expect(result.status, result.stderr).toBe(0);
    expect(sql('tournaments', 'SELECT name FROM players')).toBe('Jana Kováčová');
    expect(sql('tournaments', 'SELECT count(*) FROM drizzle.__drizzle_migrations')).toBe(
      sql('source', 'SELECT count(*) FROM drizzle.__drizzle_migrations'),
    );
    expect(tableCount()).toBe(
      sql(
        'source',
        `SELECT count(*) FROM information_schema.tables WHERE table_schema NOT IN ('pg_catalog', 'information_schema')`,
      ),
    );
    expect(sql('tournaments', `SELECT tableowner FROM pg_tables WHERE tablename = 'players'`)).toBe(
      'tournaments',
    );
    expect(sql('tournaments', `SELECT unaccent('Kováčová')`)).toBe('Kovacova');
    expect(leftInContainer()).toBe('');
  });

  it('PLT-015 AC8: a file that is not a custom-format dump ends with code 10 and imports nothing', () => {
    emptyClusterDatabase();

    const result = runImport(Buffer.from('SELECT 1;\n'));

    expect(result.status).toBe(10);
    expect(result.stdout).toBe('');
    expect(tableCount()).toBe('0');
    expect(leftInContainer()).toBe('');
  });

  it('PLT-015 AC8: a damaged dump fails and leaves the database empty', () => {
    emptyClusterDatabase();

    // The table of contents at the front is whole, so the list is read and the restore itself fails.
    const result = runImport(dump.subarray(0, dump.length - 200));

    expect(result.status).not.toBe(0);
    expect(result.status).not.toBe(10);
    expect(tableCount()).toBe('0');
    expect(leftInContainer()).toBe('');
  });
});
