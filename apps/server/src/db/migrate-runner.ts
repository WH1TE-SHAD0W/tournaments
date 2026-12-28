import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';

/** Postgres advisory lock key ("tmig"): one migration run at a time per database. */
export const MIGRATION_LOCK_KEY = 0x746d6967;

/** Default folder: `apps/server/migrations`, two levels above both `src/db` and `dist/db`. */
export const DEFAULT_MIGRATIONS_FOLDER = resolve(import.meta.dirname, '../../migrations');

const FILES_NOT_FOUND = 'migration files not found';

/** Raised for problems with the migration files themselves; the message is a fixed text. */
export class MigrationFilesError extends Error {
  constructor(message: string = FILES_NOT_FOUND) {
    super(message);
    this.name = 'MigrationFilesError';
  }
}

export interface RunOptions {
  /** Give up connecting after this many ms (default 10000). */
  connectionTimeoutMs?: number;
  /** Give up waiting for another migration after this many ms (default 60000). */
  lockTimeoutMs?: number;
  /** Pause between lock attempts in ms (default 500). */
  lockPollMs?: number;
  /** Called once when the lock is taken by another runner. */
  onWaiting?: () => void;
}

interface JournalEntry {
  when: number;
  tag: string;
}

function readJournal(folder: string): JournalEntry[] {
  const journalPath = join(folder, 'meta', '_journal.json');
  if (!existsSync(journalPath)) throw new MigrationFilesError();
  let entries: unknown;
  try {
    entries = (JSON.parse(readFileSync(journalPath, 'utf8')) as { entries?: unknown }).entries;
  } catch {
    throw new MigrationFilesError();
  }
  if (!Array.isArray(entries) || entries.length === 0) throw new MigrationFilesError();
  return entries as JournalEntry[];
}

/**
 * Fails before connecting when the files cannot be trusted: no folder, no journal,
 * an empty journal, or a different number of .sql files than journal entries.
 */
export function checkMigrationFiles(folder: string): void {
  if (!existsSync(folder)) throw new MigrationFilesError();
  const entries = readJournal(folder);
  const sqlFiles = readdirSync(folder).filter((f) => f.endsWith('.sql'));
  if (sqlFiles.length !== entries.length) throw new MigrationFilesError();
  for (const entry of entries) {
    if (!sqlFiles.includes(`${entry.tag}.sql`)) throw new MigrationFilesError();
  }
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Applies the SQL migrations in `migrationsFolder` to the database (PLT-008 AC2).
 * Safe to run twice, also at the same time: a session-level advisory lock makes
 * a second runner wait for the first, then find nothing left to apply.
 */
export async function runMigrations(
  connectionString: string,
  migrationsFolder: string = DEFAULT_MIGRATIONS_FOLDER,
  options: RunOptions = {},
): Promise<void> {
  checkMigrationFiles(migrationsFolder);
  const client = new pg.Client({
    connectionString,
    connectionTimeoutMillis: options.connectionTimeoutMs ?? 10_000,
  });
  await client.connect();
  try {
    // Lock first, then read the applied migrations (done by migrate() below).
    const lockTimeout = options.lockTimeoutMs ?? 60_000;
    const poll = options.lockPollMs ?? 500;
    const started = Date.now();
    let announced = false;
    for (;;) {
      const res = await client.query('SELECT pg_try_advisory_lock($1) AS ok', [MIGRATION_LOCK_KEY]);
      if (res.rows[0].ok === true) break;
      if (!announced) {
        announced = true;
        options.onWaiting?.();
      }
      if (Date.now() - started >= lockTimeout) {
        throw Object.assign(new Error('lock timeout'), { name: 'LockTimeoutError' });
      }
      await sleep(poll);
    }
    await migrate(drizzle(client), { migrationsFolder });
  } finally {
    // Ending the session releases the lock.
    await client.end();
  }
}

/** Keeps only the first line of a statement and hides quoted values (they may hold row data). */
function firstLine(statement: string): string {
  const line = statement.trim().split('\n', 1)[0] ?? '';
  return line.replace(/'(?:[^']|'')*'/g, "'?'").slice(0, 120);
}

function fileOfStatement(folder: string, statement: string): string | undefined {
  const needle = statement.trim();
  try {
    for (const file of readdirSync(folder).filter((f) => f.endsWith('.sql')).sort()) {
      if (readFileSync(join(folder, file), 'utf8').includes(needle)) return file;
    }
  } catch {
    // folder unreadable: no file name
  }
  return undefined;
}

/**
 * One safe line describing a failure: Postgres state code, object names, the
 * migration file and the first line of the failing statement. Never an error
 * message, detail or parameter: they can hold row values.
 */
export function describeFailure(err: unknown, folder: string = DEFAULT_MIGRATIONS_FOLDER): string {
  if (err instanceof MigrationFilesError || (err as { code?: unknown } | null)?.code === 'ENOENT') {
    return `Migration failed: ${FILES_NOT_FOUND}`;
  }
  const outer = err as { name?: unknown; query?: unknown; cause?: unknown } | null;
  const cause = (outer?.cause ?? err) as Record<string, unknown> | null;
  const parts: string[] = [];
  const put = (key: string, value: unknown) => {
    if (typeof value === 'string' && value !== '') parts.push(`${key}=${value}`);
  };
  put('state', cause?.code);
  if (parts.length === 0) put('error', err instanceof Error ? err.name : 'Error');
  put('schema', cause?.schema);
  put('table', cause?.table);
  put('column', cause?.column);
  put('constraint', cause?.constraint);
  if (typeof outer?.query === 'string') {
    put('file', fileOfStatement(folder, outer.query));
    put('statement', JSON.stringify(firstLine(outer.query)));
  }
  return `Migration failed: ${parts.join(' ')}`;
}

export interface CliIo {
  log: (line: string) => void;
  error: (line: string) => void;
}

/** The command-line behaviour; returns the exit code. Used by `migrate.ts`. */
export async function migrateFromEnvironment(
  env: NodeJS.ProcessEnv,
  io: CliIo,
  folder: string = DEFAULT_MIGRATIONS_FOLDER,
  options: RunOptions = {},
): Promise<number> {
  const connectionString = env.DATABASE_URL;
  if (!connectionString || connectionString.trim() === '') {
    io.error('Migration failed: DATABASE_URL is not set');
    return 1;
  }
  try {
    await runMigrations(connectionString, folder, {
      ...options,
      onWaiting: () => {
        io.log('waiting for another migration');
        options.onWaiting?.();
      },
    });
    io.log('Migrations applied');
    return 0;
  } catch (err) {
    io.error(describeFailure(err, folder));
    return 1;
  }
}
