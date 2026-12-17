import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { createTestDatabase } from '../lib/test-db.js';
import { runMigrations } from './migrate.js';

/** Number of migrations the folder declares, found from its journal (never a fixed count). */
function migrationsInFolder(): number {
  const journal = JSON.parse(
    readFileSync(new URL('../../migrations/meta/_journal.json', import.meta.url), 'utf8'),
  ) as { entries: unknown[] };
  return journal.entries.length;
}

async function state(url: string): Promise<{ tables: string[]; applied: number }> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    const t = await c.query(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY 1`,
    );
    const a = await c.query('SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations');
    return { tables: t.rows.map((r) => r.table_name as string), applied: a.rows[0].n as number };
  } finally {
    await c.end();
  }
}

describe('migration runner (PLT-008 AC2)', () => {
  it('PLT-008 AC2: applies every migration in the folder to an empty database and is safe to run twice', async () => {
    const empty = await createTestDatabase({ migrate: false });
    const reference = await createTestDatabase();
    try {
      expect((await state(empty.connectionString).catch(() => null))).toBeNull(); // nothing applied yet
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
  });

  it('PLT-008 AC2: runners started at the same time all succeed and apply each migration once', async () => {
    const empty = await createTestDatabase({ migrate: false });
    try {
      await Promise.all([1, 2, 3].map(() => runMigrations(empty.connectionString)));
      expect((await state(empty.connectionString)).applied).toBe(migrationsInFolder());
    } finally {
      await empty.cleanup();
    }
  });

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
});
