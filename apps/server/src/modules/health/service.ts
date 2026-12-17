import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import type { Db } from '../../lib/db.js';
import { DEFAULT_MIGRATIONS_FOLDER } from '../../db/migrate-runner.js';
import type { ListenerState } from '../live/listener.js';

export interface HealthReport {
  ok: boolean;
  /** Postgres answers a query within the time limit. */
  database: boolean;
  /** The database has applied at least every migration in the image's migration folder (a newer database is fine: a rollback runs an older image on it). */
  migrations: boolean;
  /** The dedicated LISTEN connection is connected. */
  live: boolean;
}

export interface HealthOptions {
  /** One shared deadline for the whole database check in ms (default 2000): connect and both queries. */
  timeoutMs?: number;
  /** How long a result is reused in ms (default 2000), so probes cannot become load on Postgres. */
  cacheMs?: number;
  /** The query that proves Postgres answers (default `SELECT 1`), run on the check's own connection; a test seam. */
  probe?: (client: pg.Client) => Promise<unknown>;
  /** Migration folder whose journal says how many migrations must be applied (default: the image's). */
  migrationsFolder?: string;
}

/** The part of the LISTEN client that health needs (see modules/live/listener.ts). */
export interface HealthListener {
  getState(): ListenerState;
}

function expectedMigrations(folder: string): number | null {
  try {
    const journal = JSON.parse(readFileSync(join(folder, 'meta', '_journal.json'), 'utf8')) as { entries?: unknown[] };
    return Array.isArray(journal.entries) ? journal.entries.length : null;
  } catch {
    return null;
  }
}

/** Close a client for certain: destroy its socket (a hung query would make a polite `end()` wait), then wait for 'end'. */
function discard(client: pg.Client, ended: { value: boolean }): Promise<void> {
  if (ended.value) return Promise.resolve();
  return new Promise((resolve) => {
    const cap = setTimeout(resolve, 1000);
    client.once('end', () => {
      clearTimeout(cap);
      resolve();
    });
    const stream = (client as unknown as { connection?: { stream?: { destroy(): void } } }).connection?.stream;
    if (stream) stream.destroy();
    else client.end().then(undefined, () => undefined);
  });
}

type DatabasePart = Pick<HealthReport, 'database' | 'migrations'>;

/**
 * PLT-005 AC1: what `/health` checks. Healthy ("ok", HTTP 200) only when all three hold:
 *  - Postgres answers `SELECT 1` within the deadline,
 *  - the database has applied at least as many migrations as the image's migration folder lists
 *    (a count against the folder's journal; `>=`, so a rollback to an older image on a newer
 *    database stays healthy), and
 *  - the LISTEN connection is connected.
 * Anything else is "unavailable" (HTTP 503), so the status code alone is enough for Compose and
 * monitors. The report holds booleans only: no host, version, error text or data.
 *
 * The database part runs on its own connection, never on the app's pool, so a full or exhausted
 * pool cannot make the server look dead and a hanging database cannot use the pool up. One shared
 * deadline covers connect and both queries; when it passes the connection is destroyed (and the
 * server cancels the query with the same `statement_timeout`). The result is cached for `cacheMs`
 * and shared by probes that arrive meanwhile, and no new check starts before the previous one has
 * really ended, so a flood of probes costs Postgres at most one connection and two small queries per
 * interval. The LISTEN state is in memory and is read after the database answer.
 */
export function createHealthChecker(db: Db, listener?: HealthListener, options: HealthOptions = {}) {
  const timeoutMs = options.timeoutMs ?? 2000;
  const cacheMs = options.cacheMs ?? 2000;
  const probe = options.probe ?? ((client: pg.Client) => client.query('SELECT 1'));
  const expected = expectedMigrations(options.migrationsFolder ?? DEFAULT_MIGRATIONS_FOLDER);
  const base = db.$client.options as pg.PoolConfig;

  let cached: { at: number; value: DatabasePart } | undefined;
  let inFlight: Promise<DatabasePart> | undefined;

  async function checkDatabase(): Promise<DatabasePart> {
    const client = new pg.Client({
      connectionString: base.connectionString,
      host: base.host,
      port: base.port,
      user: base.user,
      password: base.password,
      database: base.database,
      ssl: base.ssl,
      connectionTimeoutMillis: timeoutMs,
      query_timeout: timeoutMs,
      statement_timeout: timeoutMs,
    });
    const ended = { value: false };
    client.on('end', () => {
      ended.value = true;
    });
    client.on('error', () => undefined);
    let reached = false;
    let timer: NodeJS.Timeout | undefined;
    try {
      const work = (async () => {
        await client.connect();
        await probe(client);
        reached = true;
        const res = await client.query('SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations');
        const applied = Number((res.rows[0] as { n?: unknown } | undefined)?.n);
        return { database: true, migrations: expected !== null && applied >= expected };
      })();
      work.catch(() => undefined);
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
      });
      return await Promise.race([work, deadline]);
    } catch {
      return { database: reached, migrations: false };
    } finally {
      clearTimeout(timer);
      await discard(client, ended);
    }
  }

  return async function check(): Promise<HealthReport> {
    let part: DatabasePart;
    if (cached && Date.now() - cached.at < cacheMs) {
      part = cached.value;
    } else {
      if (!inFlight) {
        const started = checkDatabase();
        inFlight = started;
        const clear = () => {
          inFlight = undefined;
        };
        started.then(clear, clear);
      }
      part = await inFlight;
      cached = { at: Date.now(), value: part };
    }
    const live = listener?.getState().status === 'connected';
    return { ok: part.database && part.migrations && live, ...part, live };
  };
}
