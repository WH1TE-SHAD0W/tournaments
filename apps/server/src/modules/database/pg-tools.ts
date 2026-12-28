import { spawn } from 'node:child_process';
import type { Readable } from 'node:stream';
import pg from 'pg';
import type { Db } from '../../lib/db.js';

/**
 * The two Postgres programs behind the database copy (ADM-023): `pg_dump` makes it, `pg_restore` turns an uploaded one
 * into text. Both are started without a shell, with fixed arguments: nothing from a request or a file is ever an
 * argument. Their error output is thrown away, because it can quote rows (PRV-005 item 11).
 */

/** A program that did not end well: which one and how, never what it said. */
export class PgToolError extends Error {
  readonly code: string;

  constructor(tool: string, exit: number | string | null) {
    const code = `${tool.toUpperCase()}_${exit ?? 'STOPPED'}`;
    super(code);
    this.name = 'PgToolError';
    this.code = code;
  }
}

/** A connection of its own to the app's database, outside the pool and its 5 s statement limit. Not connected yet. */
export function ownClient(db: Db): pg.Client {
  const base = db.$client.options as pg.PoolConfig;
  const client = new pg.Client({
    connectionString: base.connectionString,
    host: base.host,
    port: base.port,
    user: base.user,
    password: base.password,
    database: base.database,
    ssl: base.ssl,
    connectionTimeoutMillis: 5000,
    keepAlive: true,
  });
  // A connection cut between two queries emits `error`; the next query then fails and is handled.
  client.on('error', () => undefined);
  return client;
}

/** What the programs need of our environment, and nothing else (no secrets of the app). */
function toolEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return { PATH: process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin', LC_ALL: 'C', ...extra };
}

/** The connection in the environment, not in the arguments: a process list would show the password. */
function connectionEnv(client: pg.Client): Record<string, string> {
  const env: Record<string, string> = { PGHOST: client.host, PGPORT: String(client.port), PGCONNECT_TIMEOUT: '10' };
  if (client.user) env.PGUSER = client.user;
  if (client.database) env.PGDATABASE = client.database;
  if (typeof client.password === 'string' && client.password !== '') env.PGPASSWORD = client.password;
  if (client.ssl) env.PGSSLMODE = 'require';
  return env;
}

/** Every copy starts with these bytes (the custom format of `pg_dump`). */
export const DUMP_MAGIC = Buffer.from('PGDMP');

/** A full copy of the database `client` is set up for, in memory; it resolves only when `pg_dump` ended well. */
export async function dumpDatabase(client: pg.Client, timeoutMs: number): Promise<Buffer> {
  const child = spawn('pg_dump', ['--format=custom', '--no-password'], {
    env: toolEnv(connectionEnv(client)),
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: timeoutMs,
    killSignal: 'SIGKILL',
  });
  const chunks: Buffer[] = [];
  child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
  const exit = await new Promise<number | string | null>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code, signal) => resolve(code ?? signal));
  });
  const dump = Buffer.concat(chunks);
  if (exit !== 0 || !dump.subarray(0, DUMP_MAGIC.length).equals(DUMP_MAGIC)) throw new PgToolError('pg_dump', exit);
  return dump;
}

/**
 * The rows of a copy as the text `pg_restore` writes for them. It has no database: it only reads the file, and its
 * output is parsed by `readDump`, never run. `finished` resolves to whether the file was read to its end without an
 * error; `stop` ends the program early.
 */
export function openDump(dump: Buffer): { output: Readable; finished: Promise<boolean>; stop(): void } {
  const child = spawn('pg_restore', ['--data-only', '--schema=public', '--schema=drizzle', '--file=-'], {
    env: toolEnv(),
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  // A file it refuses closes its input early (EPIPE); the exit code tells.
  child.stdin.on('error', () => undefined);
  const finished = new Promise<boolean>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) => resolve(code === 0));
  });
  // Handled by whoever awaits it; without this a reader that failed first would leave it unhandled.
  finished.catch(() => undefined);
  child.stdin.end(dump);
  return {
    output: child.stdout,
    finished,
    stop() {
      child.kill('SIGKILL');
    },
  };
}
