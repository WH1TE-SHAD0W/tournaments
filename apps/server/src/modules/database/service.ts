import { once } from 'node:events';
import { finished } from 'node:stream/promises';
import { count, desc, eq, inArray, sql } from 'drizzle-orm';
import { readMigrationFiles, type MigrationMeta } from 'drizzle-orm/migrator';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { from as copyFrom, type CopyStreamQuery } from 'pg-copy-streams';
import * as schema from '../../db/schema.js';
import { DEFAULT_MIGRATIONS_FOLDER, MIGRATION_LOCK_KEY } from '../../db/migrate-runner.js';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import { getTableChannel } from '../../lib/events.js';
import { auditEntries } from '../audit/schema.js';
import { auditService } from '../audit/service.js';
import { session, user } from '../auth/schema.js';
import { seedAdmins } from '../auth/seed.js';
import { matches } from '../scoring/schema.js';
import { tables } from '../tables/schema.js';
import { tournaments } from '../tournament/schema.js';
import { InvalidDumpError, MIGRATIONS_TABLE, readDump, summariseDump } from './dump-reader.js';
import { dumpDatabase, ownClient } from './pg-tools.js';

/** ADM-023 Default: the largest file an import takes. Cloudflare refuses requests over 100 MB. */
export const IMPORT_MAX_BYTES = 50 * 1024 * 1024;
/** ADM-023 Default: an import that is not finished by then is undone. */
const IMPORT_TIMEOUT_MS = 80_000;
/** An export waits for a running import, so longer than that import may take. */
const EXPORT_WAIT_MS = 85_000;
const DUMP_TIMEOUT_MS = 90_000;
/** How long an import waits for the requests that are being answered, before it says that something else runs. */
const LOCK_WAIT_MS = 5000;
/** ADM-023 item 9: added on top of the highest event number, as at a failover (PLT-015 item 7). */
const EVENT_SEQ_STEP = 1000;
/** Added to the PIN versions: more than the PIN changes of a tournament deleted since, whose versions nobody knows any more. */
const PIN_VERSION_STEP = 1000;
const LIST_LIMIT = 20;

/** Postgres advisory lock key ("dbcp"): exports share it, an import takes it alone, on every server at once. */
export const COPY_LOCK_KEY = 0x64626370;

/** The audit kinds of ADM-023 item 7. */
export const EXPORT_KIND = 'database.export';
export const IMPORT_KIND = 'database.import';
const KINDS = [EXPORT_KIND, IMPORT_KIND];

/** Rows of these tables stay out of an import: a session or a reset code that ended must not come back (ADM-023 Default). */
const NOT_RESTORED = new Set(['public.session', 'public.verification', 'public.idempotency_requests', 'public.rate_limits']);

const sqlState = (err: unknown): string => {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : '';
};
/** A lock that was not free in time, or a deadlock that Postgres ended. */
const isLockFailure = (err: unknown) => sqlState(err) === '55P03' || sqlState(err) === '40P01';
const systemBusy = () => new AppError(409, ERROR_CODES.SYSTEM_BUSY);

const quoted = (schemaName: string, name: string) => `${pg.escapeIdentifier(schemaName)}.${pg.escapeIdentifier(name)}`;

export interface CopyEntry {
  id: string;
  kind: 'export' | 'import';
  at: string;
  who: string;
  sizeBytes: number | null;
}

export interface SystemStatus {
  /** ADM-023 item 1: the newest exports and imports. */
  entries: CopyEntry[];
  /** Matches being played in any tournament: with one or more an import is refused (item 3). */
  matchesInPlay: number;
  maxImportBytes: number;
}

async function countInPlay(db: Db): Promise<number> {
  const [row] = await db.select({ n: count() }).from(matches).where(eq(matches.status, 'in_play'));
  return Number(row?.n ?? 0);
}

export async function readSystemStatus(db: Db): Promise<SystemStatus> {
  const rows = await db
    .select({ id: auditEntries.id, what: auditEntries.what, who: auditEntries.who, after: auditEntries.after, createdAt: auditEntries.createdAt })
    .from(auditEntries)
    .where(inArray(auditEntries.what, KINDS))
    .orderBy(desc(auditEntries.createdAt), desc(auditEntries.id))
    .limit(LIST_LIMIT);
  return {
    entries: rows.map((row) => {
      const size = (row.after as { sizeBytes?: unknown } | null)?.sizeBytes;
      return {
        id: row.id,
        kind: row.what === IMPORT_KIND ? ('import' as const) : ('export' as const),
        at: row.createdAt.toISOString(),
        who: row.who,
        sizeBytes: typeof size === 'number' ? size : null,
      };
    }),
    matchesInPlay: await countInPlay(db),
    maxImportBytes: IMPORT_MAX_BYTES,
  };
}

/** `choppa-20261229T080000Z.dump`: the time as in the names of `compose/restore.sh`. */
export function exportFileName(now: Date = new Date()): string {
  return `choppa-${now.toISOString().slice(0, 19).replace(/[-:]/g, '')}Z.dump`;
}

/**
 * ADM-023 item 2: a full copy of the database, in memory. It never changes anything in play; it waits for an import
 * that runs, and an import cannot start while it runs. The audit entry (item 7) is written once the copy is good.
 */
export async function exportDatabase(db: Db, who: string): Promise<Buffer> {
  const client = ownClient(db);
  try {
    await client.connect();
    await client.query(`SET lock_timeout = ${EXPORT_WAIT_MS}`);
    try {
      await client.query('SELECT pg_advisory_lock_shared($1)', [COPY_LOCK_KEY]);
    } catch (err) {
      if (isLockFailure(err)) throw new AppError(503, ERROR_CODES.SERVER_BUSY);
      throw err;
    }
    const dump = await dumpDatabase(client, DUMP_TIMEOUT_MS);
    await auditService.record(db, { who, what: EXPORT_KIND, after: { sizeBytes: dump.length } });
    return dump;
  } finally {
    // Ending the session releases the lock.
    await client.end().catch(() => undefined);
  }
}

export interface ImportInput {
  dump: Buffer;
  who: string;
  /** The importing admin's session, kept when the file holds a platform admin with the same e-mail. */
  sessionId: string;
  /**
   * Runs last inside the import's transaction, on the restored database: the route stores its answer there, so a repeat
   * of the same request finds it (PLT-001 item 2).
   */
  finish?: (tx: Db, result: ImportResult) => Promise<void>;
}

export interface ImportResult {
  sizeBytes: number;
  /** Matches that were being played when the copy was made: they are running again. */
  matchesInPlay: number;
}

export interface ImportOptions {
  timeoutMs?: number;
  lockWaitMs?: number;
  migrationsFolder?: string;
  env?: NodeJS.ProcessEnv;
}

/** The app's migrations that the copy's database had; the rest is applied after its rows are in. */
function splitMigrations(all: MigrationMeta[], inDump: number[]): { had: MigrationMeta[]; missing: MigrationMeta[] } {
  const known = new Set(all.map((m) => m.folderMillis));
  if (inDump.some((when) => !known.has(when))) throw new AppError(409, ERROR_CODES.BACKUP_NEWER_VERSION);
  const had = all.slice(0, inDump.length);
  // The same migrations in the same order; a copy with a gap was never a database of this app.
  if (had.some((m, i) => m.folderMillis !== inDump[i])) throw new InvalidDumpError();
  return { had, missing: all.slice(inDump.length) };
}

async function runMigrationSql(client: pg.Client, migrations: MigrationMeta[]): Promise<void> {
  for (const migration of migrations) {
    for (const statement of migration.sql) await client.query(statement);
  }
}

/** The app's tables in `public`, without what an extension owns. */
async function publicTables(client: pg.Client): Promise<string[]> {
  const { rows } = await client.query<{ name: string }>(
    `SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
       AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')
     ORDER BY 1`,
  );
  return rows.map((row) => row.name);
}

/**
 * Takes every table for the import alone. It waits only for `tournaments`, while it holds nothing, and lets go of
 * everything before each new try: so it never stands in a queue that a request holding another table waits behind, and
 * it cannot deadlock with one. `tournaments` is first because reads in one snapshot wait on it (`lib/db.ts`).
 */
async function lockTables(client: pg.Client, names: string[], waitMs: number): Promise<void> {
  const others = names.filter((name) => name !== 'tournaments').map((name) => quoted('public', name));
  const deadline = Date.now() + waitMs;
  for (;;) {
    await client.query('SAVEPOINT locks');
    try {
      await client.query(`SET LOCAL lock_timeout = ${Math.max(1, deadline - Date.now())}`);
      await client.query('LOCK TABLE public.tournaments IN ACCESS EXCLUSIVE MODE');
      await client.query(`LOCK TABLE ${others.join(', ')} IN ACCESS EXCLUSIVE MODE NOWAIT`);
      await client.query('RELEASE SAVEPOINT locks');
      return;
    } catch (err) {
      if (!isLockFailure(err)) throw err;
      await client.query('ROLLBACK TO SAVEPOINT locks');
      if (Date.now() >= deadline) throw systemBusy();
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
}

/** Removes the app's tables and enums; the extension, the collation and the schema stay (the app may not own them). */
async function removeTables(client: pg.Client, names: string[]): Promise<void> {
  if (names.length > 0) await client.query(`DROP TABLE ${names.map((n) => quoted('public', n)).join(', ')} CASCADE`);
  const { rows } = await client.query<{ name: string }>(
    `SELECT t.typname AS name FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
     WHERE n.nspname = 'public' AND t.typtype = 'e'`,
  );
  if (rows.length > 0) await client.query(`DROP TYPE ${rows.map((r) => quoted('public', r.name)).join(', ')}`);
}

/** Takes the foreign keys away while rows load in the file's order; the returned function puts them back, checked. */
async function withoutForeignKeys(client: pg.Client): Promise<() => Promise<void>> {
  const { rows } = await client.query<{ tab: string; name: string; def: string }>(
    `SELECT c.relname AS tab, k.conname AS name, pg_get_constraintdef(k.oid) AS def
     FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND k.contype = 'f' ORDER BY 1, 2`,
  );
  const alter = (r: { tab: string }) => `ALTER TABLE ${quoted('public', r.tab)}`;
  for (const r of rows) await client.query(`${alter(r)} DROP CONSTRAINT ${pg.escapeIdentifier(r.name)}`);
  return async () => {
    for (const r of rows) await client.query(`${alter(r)} ADD CONSTRAINT ${pg.escapeIdentifier(r.name)} ${r.def}`);
  };
}

/** Copies the file's rows into the empty tables, with statements built here from names already checked. */
async function loadRows(client: pg.Client, dump: Buffer): Promise<void> {
  let stream: CopyStreamQuery | undefined;
  let done: Promise<void> | undefined;
  /** What Postgres said about the rows; a write after that fails with an error of the library that says nothing. */
  let refusal: unknown;
  try {
    await readDump(dump, {
      table({ name, columns }) {
        if (name === MIGRATIONS_TABLE || NOT_RESTORED.has(name)) return;
        const [schemaName, table] = name.split('.') as [string, string];
        stream = client.query(copyFrom(`COPY ${quoted(schemaName, table)} (${columns.map((c) => pg.escapeIdentifier(c)).join(', ')}) FROM STDIN`));
        done = finished(stream);
        // Awaited in `end`; a failure before that must not count as unhandled.
        done.catch((err: unknown) => (refusal ??= err));
      },
      async rows(lines) {
        if (!stream) return;
        // The buffer belongs to the reader, which hands out a new one each time, so it may be kept until it is sent.
        if (!stream.write(lines)) await Promise.race([once(stream, 'drain'), done]);
      },
      async end() {
        stream?.end();
        await done;
        stream = undefined;
      },
    });
  } catch (err) {
    stream?.destroy();
    // The stream reports its own error a moment after a write can fail because of it.
    await new Promise((resolve) => setImmediate(resolve));
    throw refusal ?? err;
  }
}

/** Wrong rows for the tables: a value, a name or a reference that Postgres refuses means a damaged or changed file. */
function asRefusal(err: unknown): unknown {
  if (err instanceof InvalidDumpError) return new AppError(400, ERROR_CODES.BACKUP_INVALID);
  return /^(22|23|42)/.test(sqlState(err)) ? new AppError(400, ERROR_CODES.BACKUP_INVALID) : err;
}

/** `tx` for code that opens a transaction of its own: inside the import that is a savepoint, not a second BEGIN. */
function withSavepoints(client: pg.Client, tx: Db): Db {
  return Object.assign(Object.create(tx) as Db, {
    transaction: async <T>(work: (inner: Db) => Promise<T>): Promise<T> => {
      await client.query('SAVEPOINT step');
      const result = await work(tx); // a failure undoes the whole import
      await client.query('RELEASE SAVEPOINT step');
      return result;
    },
  });
}

/** ADM-023 item 9: every open screen reads again. Its last number may be higher than the copy's, so all go above it. */
async function announce(client: pg.Client, before: Array<{ id: string; tournament: string }>, highest: number): Promise<void> {
  const { rows } = await client.query<{ id: string; tournament: string; seq: string }>(
    'UPDATE public.tables SET event_seq = greatest(event_seq, $1) + $2 RETURNING id, tournament_id AS tournament, event_seq AS seq',
    [highest, EVENT_SEQ_STEP],
  );
  const restored = new Set(rows.map((row) => row.id));
  const all = [
    ...rows.map((row) => ({ ...row, seq: Number(row.seq) })),
    ...before.filter((row) => !restored.has(row.id)).map((row) => ({ ...row, seq: highest + EVENT_SEQ_STEP })),
  ];
  for (const { id, tournament, seq } of all) {
    for (const [i, what] of (['stage', 'queue', 'table'] as const).entries()) {
      await client.query('SELECT pg_notify($1, $2)', [
        getTableChannel(id),
        JSON.stringify({ kind: 'refresh', tournament, table: id, seq: seq + i, what }),
      ]);
    }
  }
  // Three events were numbered for each table.
  await client.query('UPDATE public.tables SET event_seq = event_seq + 2');
}

/**
 * ADM-023 items 3 to 7 and 9: replaces the database by the copy in `input.dump`, in one transaction.
 *
 * The file's own statements never run. Our migrations build the tables as they were when the copy was made, the rows go
 * in, and the newer migrations bring them up to date, exactly as a deploy would have. The role needs no special right,
 * so it works on the cluster, where the app is neither superuser nor the owner of the extension.
 */
export async function importDatabase(db: Db, input: ImportInput, options: ImportOptions = {}): Promise<ImportResult> {
  const client = ownClient(db);
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    // Cuts the connection, also under a running statement: Postgres then undoes everything.
    (client as unknown as { connection: { stream: { destroy(): void } } }).connection.stream.destroy();
  }, options.timeoutMs ?? IMPORT_TIMEOUT_MS);
  try {
    const all = readMigrationFiles({ migrationsFolder: options.migrationsFolder ?? DEFAULT_MIGRATIONS_FOLDER });
    const summary = await summariseDump(input.dump);
    const { had, missing } = splitMigrations(all, summary.migrations);

    await client.connect();
    const tx = drizzle(client, { schema }) as unknown as Db;
    await client.query('BEGIN');
    const locks = await client.query<{ ok: boolean }>('SELECT pg_try_advisory_xact_lock($1) AND pg_try_advisory_xact_lock($2) AS ok', [
      COPY_LOCK_KEY,
      MIGRATION_LOCK_KEY,
    ]);
    if (locks.rows[0]?.ok !== true) throw systemBusy();

    // Asked first without any lock, so a refusal does not hold up the taps of that match; asked again below.
    if ((await countInPlay(tx)) > 0) throw new AppError(409, ERROR_CODES.MATCH_IN_PROGRESS);

    // From here to the end nobody reads or writes a table, so no match can start after the check.
    const old = await publicTables(client);
    await lockTables(client, old, options.lockWaitMs ?? LOCK_WAIT_MS);
    if ((await countInPlay(tx)) > 0) throw new AppError(409, ERROR_CODES.MATCH_IN_PROGRESS);

    const history = await tx.select().from(auditEntries).where(inArray(auditEntries.what, KINDS));
    const tablesBefore = await tx.select({ id: tables.id, tournament: tables.tournamentId, seq: tables.eventSeq }).from(tables);
    const pinsBefore = await tx.select({ referee: tournaments.pinVersion, buffet: tournaments.buffetPinVersion }).from(tournaments);
    const highestSeq = Math.max(0, ...tablesBefore.map((row) => row.seq));
    const [ownSession] = await tx
      .select({ session, email: user.email })
      .from(session)
      .innerJoin(user, eq(user.id, session.userId))
      .where(eq(session.id, input.sessionId));

    await removeTables(client, old);
    await runMigrationSql(client, had);
    const made = await publicTables(client);
    const expected = [...made.map((name) => `public.${name}`), MIGRATIONS_TABLE].sort();
    if (JSON.stringify([...summary.tables.keys()].sort()) !== JSON.stringify(expected)) throw new InvalidDumpError();
    try {
      // A migration may have put rows in; the file has them all.
      await client.query(`TRUNCATE ${made.map((n) => quoted('public', n)).join(', ')}`);
      const restoreForeignKeys = await withoutForeignKeys(client);
      await loadRows(client, input.dump);
      await restoreForeignKeys();
      await runMigrationSql(client, missing);
    } catch (err) {
      throw timedOut ? err : asRefusal(err);
    }
    await client.query('DELETE FROM drizzle.__drizzle_migrations');
    for (const migration of all) {
      await client.query('INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1, $2)', [migration.hash, migration.folderMillis]);
    }

    if (history.length > 0) await tx.insert(auditEntries).values(history).onConflictDoNothing();
    // PIN sign-ins are cookies that hold a version: above every version used before, none of them opens anything again.
    await client.query(
      'UPDATE public.tournaments SET pin_version = greatest(pin_version, $1) + $3, buffet_pin_version = greatest(buffet_pin_version, $2) + $3',
      [Math.max(0, ...pinsBefore.map((row) => row.referee)), Math.max(0, ...pinsBefore.map((row) => row.buffet)), PIN_VERSION_STEP],
    );
    // As at a start of the server (ADM-001 item 3), in this transaction: a restored database always has the owner's account.
    await seedAdmins(withSavepoints(client, tx), options.env ?? process.env);
    if (ownSession) {
      const [admin] = await tx
        .select({ id: user.id })
        .from(user)
        .where(sql`${user.email} = ${ownSession.email} AND ${user.role} = 'platform_admin'`);
      if (admin) await tx.insert(session).values({ ...ownSession.session, userId: admin.id });
    }
    const result: ImportResult = { sizeBytes: input.dump.length, matchesInPlay: await countInPlay(tx) };
    await auditService.record(tx, { who: input.who, what: IMPORT_KIND, after: { sizeBytes: result.sizeBytes } });
    await announce(client, tablesBefore, highestSeq);
    await input.finish?.(tx, result);
    // Not during the COMMIT: cut there, nobody could say whether it happened.
    clearTimeout(timer);
    if (timedOut) throw new AppError(503, ERROR_CODES.SERVER_BUSY);
    await client.query('COMMIT');

    await client.query('ANALYZE').catch(() => undefined);
    return result;
  } catch (err) {
    if (timedOut) throw new AppError(503, ERROR_CODES.SERVER_BUSY);
    throw err instanceof InvalidDumpError ? asRefusal(err) : err;
  } finally {
    clearTimeout(timer);
    // Without a COMMIT, ending the session undoes the transaction.
    await client.end().catch(() => undefined);
  }
}
