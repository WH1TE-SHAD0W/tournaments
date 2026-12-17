import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';

/** Postgres advisory lock key ("tmig"): one migration run at a time per database. */
const MIGRATION_LOCK_KEY = 0x746d6967;

/** Default folder: `apps/server/migrations`, two levels above both `src/db` and `dist/db`. */
const DEFAULT_MIGRATIONS_FOLDER = resolve(import.meta.dirname, '../../migrations');

/**
 * Applies the SQL migrations in `migrationsFolder` to the database (PLT-008 AC2).
 * Safe to run twice, also at the same time: a session-level advisory lock makes
 * a second runner wait for the first, then find nothing left to apply.
 */
export async function runMigrations(
  connectionString: string,
  migrationsFolder: string = DEFAULT_MIGRATIONS_FOLDER,
): Promise<void> {
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    // Lock first, then read the applied migrations (done by migrate() below).
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_KEY]);
    await migrate(drizzle(client), { migrationsFolder });
  } finally {
    // Ending the session releases the lock.
    await client.end();
  }
}

async function main(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString || connectionString.trim() === '') {
    console.error('Migration failed: DATABASE_URL is not set');
    process.exit(1);
  }
  try {
    await runMigrations(connectionString);
    console.log('Migrations applied');
  } catch (err) {
    // Never print the message or stack: they may carry connection details.
    const code = (err as { code?: unknown } | null)?.code;
    const name = err instanceof Error ? err.name : 'Error';
    console.error(`Migration failed: ${name}${typeof code === 'string' ? ` (${code})` : ''}`);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main();
}
