import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { createTestDatabase } from '../lib/test-db.js';
import { checkMigrationFiles, migrateFromEnvironment, runMigrations } from './migrate-runner.js';

const LOCK_KEY = 0x746d6967;
const realFolder = resolve(fileURLToPath(new URL('../../migrations', import.meta.url)));

function journalOf(folder: string): { entries: { when: number; tag: string }[] } {
  return JSON.parse(readFileSync(join(folder, 'meta', '_journal.json'), 'utf8'));
}

/** Number of migrations the folder declares, found from its journal (never a fixed count). */
const migrationsInFolder = () => journalOf(realFolder).entries.length;

async function state(url: string): Promise<{ tables: string[]; applied: number | null }> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    const t = await c.query(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY 1`,
    );
    const exists = await c.query(`SELECT to_regclass('drizzle.__drizzle_migrations') AS r`);
    let applied: number | null = null;
    if (exists.rows[0].r) {
      applied = (await c.query('SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations')).rows[0].n;
    }
    return { tables: t.rows.map((r) => r.table_name as string), applied };
  } finally {
    await c.end();
  }
}

/** Writes a migration folder: each item is [file name without .sql, SQL]. */
function makeFolder(items: Array<[string, string]>, extra: { journal?: boolean } = {}): string {
  const folder = mkdtempSync(join(tmpdir(), 'migrations-'));
  mkdirSync(join(folder, 'meta'));
  const entries = items.map(([tag], idx) => ({ idx, version: '7', when: 1_800_000_000_000 + idx * 1000, tag, breakpoints: true }));
  if (extra.journal !== false) {
    writeFileSync(join(folder, 'meta', '_journal.json'), JSON.stringify({ version: '7', dialect: 'postgresql', entries }));
  }
  for (const [tag, sql] of items) writeFileSync(join(folder, `${tag}.sql`), sql);
  return folder;
}

const GOOD = ['0000_good', 'CREATE TABLE "mig_probe" ("name" text PRIMARY KEY NOT NULL);'] as [string, string];
const BAD = [
  '0001_bad',
  `INSERT INTO "mig_probe" ("name")\nVALUES ('made-up-value-not-real'), ('made-up-value-not-real');`,
] as [string, string];

function capture() {
  const out: string[] = [];
  return { out, io: { log: (l: string) => out.push(l), error: (l: string) => out.push(l) } };
}

describe('migration runner (PLT-008 AC2)', () => {
  it('PLT-008 AC2: applies every migration in the folder to an empty database and is safe to run twice', async () => {
    const empty = await createTestDatabase({ migrate: false });
    const reference = await createTestDatabase();
    try {
      expect((await state(empty.connectionString)).applied).toBeNull(); // nothing applied yet
      await runMigrations(empty.connectionString);
      const first = await state(empty.connectionString);
      expect(first.applied).toBe(migrationsInFolder());
      expect(first.tables).toEqual((await state(reference.connectionString)).tables);

      await runMigrations(empty.connectionString);
      expect(await state(empty.connectionString)).toEqual(first);
    } finally {
      await empty.cleanup();
      await reference.cleanup();
    }
  }, 60_000);

  it('PLT-008 AC2: runners started at the same time all succeed and apply each migration once', async () => {
    const empty = await createTestDatabase({ migrate: false });
    try {
      await Promise.all([1, 2, 3].map(() => runMigrations(empty.connectionString)));
      expect((await state(empty.connectionString)).applied).toBe(migrationsInFolder());
    } finally {
      await empty.cleanup();
    }
  }, 60_000);

  it('PLT-008 AC2: the script exits 0 on success, and 1 on failure without printing the connection string', async () => {
    const empty = await createTestDatabase({ migrate: false });
    const target = fileURLToPath(new URL('./migrate.ts', import.meta.url));
    const run = (databaseUrl: string) =>
      spawnSync(process.execPath, ['--import', 'tsx', target], {
        env: { ...process.env, DATABASE_URL: databaseUrl },
        encoding: 'utf8',
      });
    try {
      expect(run(empty.connectionString).status).toBe(0);
      expect((await state(empty.connectionString)).applied).toBe(migrationsInFolder());

      const bad = 'postgresql://nobody:test-password-not-real@127.0.0.1:1/nodb';
      const failed = run(bad);
      expect(failed.status).toBe(1);
      expect(failed.stdout + failed.stderr).toContain('Migration failed');
      expect(failed.stdout + failed.stderr).not.toContain('test-password-not-real');
      expect(failed.stdout + failed.stderr).not.toContain(bad);

      expect(run('').status).toBe(1);
    } finally {
      await empty.cleanup();
    }
  }, 60_000);

  it('PLT-008 AC2: a failing migration exits 1 naming state, file and object, applies nothing, and prints no row value', async () => {
    const empty = await createTestDatabase({ migrate: false });
    const folder = makeFolder([GOOD, BAD]);
    try {
      const { out, io } = capture();
      const code = await migrateFromEnvironment({ DATABASE_URL: empty.connectionString }, io, folder);
      const text = out.join('\n');
      expect(code).toBe(1);
      expect(text).toContain('state=23505');
      expect(text).toContain('file=0001_bad.sql');
      expect(text).toContain('table=mig_probe');
      expect(text).toContain('constraint=mig_probe_pkey');
      expect(text).toContain('statement="INSERT INTO \\"mig_probe\\" (\\"name\\")"');
      expect(text).not.toContain('made-up-value-not-real');
      expect(text).not.toContain(empty.connectionString);

      const after = await state(empty.connectionString);
      expect(after.tables).not.toContain('mig_probe'); // the good one rolled back too
      expect(after.applied ?? 0).toBe(0);
    } finally {
      rmSync(folder, { recursive: true, force: true });
      await empty.cleanup();
    }
  }, 60_000);

  it('PLT-008 AC2: missing, empty or mismatched migration files fail with a fixed text before connecting', async () => {
    const unreachable = 'postgresql://nobody:test-password-not-real@127.0.0.1:1/nodb';
    const cases: string[] = [
      join(tmpdir(), 'migrations-does-not-exist'),
      makeFolder([], {}), // journal without entries
      makeFolder([GOOD], { journal: false }), // no journal
    ];
    const extra = makeFolder([GOOD]);
    writeFileSync(join(extra, '0009_extra.sql'), 'SELECT 1;'); // more files than journal entries
    cases.push(extra);
    try {
      for (const folder of cases) {
        const { out, io } = capture();
        expect(await migrateFromEnvironment({ DATABASE_URL: unreachable }, io, folder)).toBe(1);
        expect(out).toEqual(['Migration failed: migration files not found']);
      }
      expect(() => checkMigrationFiles(realFolder)).not.toThrow();
    } finally {
      for (const folder of cases) rmSync(folder, { recursive: true, force: true });
    }
  });

  it('PLT-008 AC2: the journal times of the real migrations always rise (Drizzle skips an older one)', () => {
    const whens = journalOf(realFolder).entries.map((e) => e.when);
    for (let i = 1; i < whens.length; i += 1) {
      expect(whens[i], `entry ${i}`).toBeGreaterThan(whens[i - 1]);
    }
  });

  it('PLT-008 AC2: a runner waits while another migration holds the lock, says so, and then continues', async () => {
    const empty = await createTestDatabase({ migrate: false });
    const holder = new pg.Client({ connectionString: empty.connectionString });
    await holder.connect();
    try {
      await holder.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]);
      const { out, io } = capture();
      const run = migrateFromEnvironment({ DATABASE_URL: empty.connectionString }, io, realFolder, {
        lockPollMs: 20,
        onWaiting: () => {
          void holder.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]);
        },
      });
      expect(await run).toBe(0);
      expect(out).toContain('waiting for another migration');
      expect((await state(empty.connectionString)).applied).toBe(migrationsInFolder());
    } finally {
      await holder.end();
      await empty.cleanup();
    }
  }, 60_000);

  it('PLT-008 AC2: waiting for the lock and connecting both have a limit', async () => {
    const empty = await createTestDatabase({ migrate: false });
    const holder = new pg.Client({ connectionString: empty.connectionString });
    await holder.connect();
    const sockets = new Set<net.Socket>();
    const silent = net.createServer((c) => {
      sockets.add(c);
      c.on('error', () => undefined);
    });
    await new Promise<void>((r) => silent.listen(0, '127.0.0.1', r));
    try {
      await holder.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]);
      await expect(
        runMigrations(empty.connectionString, realFolder, { lockTimeoutMs: 150, lockPollMs: 20 }),
      ).rejects.toThrow('lock timeout');

      const port = (silent.address() as net.AddressInfo).port;
      await expect(
        runMigrations(`postgresql://u:test-password-not-real@127.0.0.1:${port}/db`, realFolder, {
          connectionTimeoutMs: 150,
        }),
      ).rejects.toThrow();
    } finally {
      sockets.forEach((c) => c.destroy());
      await new Promise<void>((r) => silent.close(() => r()));
      await holder.end();
      await empty.cleanup();
    }
  }, 60_000);

  it('PLT-008 AC2: the Dockerfile copies the migration files next to the compiled runner', () => {
    const dockerfile = readFileSync(resolve(realFolder, '../../../Dockerfile'), 'utf8');
    expect(dockerfile).toMatch(
      /^COPY --from=builder (--chown=node:node )?\/app\/apps\/server\/migrations \.\/apps\/server\/migrations\s*$/m,
    );
    expect(dockerfile).toMatch(/^COPY --from=builder (--chown=node:node )?\/app\/apps\/server\/dist \.\/apps\/server\/dist\s*$/m);
  });
});
