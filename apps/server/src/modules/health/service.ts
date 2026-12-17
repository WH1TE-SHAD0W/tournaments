import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import type { Db } from '../../lib/db.js';
import { DEFAULT_MIGRATIONS_FOLDER } from '../../db/migrate-runner.js';
import type { ListenerState } from '../live/listener.js';

export interface HealthReport {
  ok: boolean;
  /** Postgres answers a query within the time limit. */
  database: boolean;
  /** Every migration in the image's migration folder is applied. */
  migrations: boolean;
  /** The dedicated LISTEN connection is connected. */
  live: boolean;
}

export interface HealthOptions {
  /** Time limit for the Postgres queries in ms (default 2000). */
  timeoutMs?: number;
  /** How long a result is reused in ms (default 2000), so probes cannot become load on Postgres. */
  cacheMs?: number;
  /** The query that proves Postgres answers (default `SELECT 1`); a test seam. */
  probe?: (db: Db) => Promise<unknown>;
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

async function withTimeout<T>(work: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * PLT-005 AC1: what `/health` checks. Healthy ("ok", HTTP 200) only when all three hold:
 *  - Postgres answers `SELECT 1` within the time limit,
 *  - every migration of the image's migration folder is applied (a count of the applied ones,
 *    against the folder's journal), and
 *  - the LISTEN connection is connected.
 * Anything else is "unavailable" (HTTP 503), so the status code alone is enough for Compose and
 * monitors. The report holds booleans only: no host, version, error text or data.
 *
 * The database part is cached for `cacheMs` and shared by probes that arrive meanwhile, so a flood
 * of probes costs Postgres at most two small queries per interval. The LISTEN state is in memory
 * and always current.
 */
export function createHealthChecker(db: Db, listener?: HealthListener, options: HealthOptions = {}) {
  const timeoutMs = options.timeoutMs ?? 2000;
  const cacheMs = options.cacheMs ?? 2000;
  const probe = options.probe ?? ((d: Db) => d.execute(sql`SELECT 1`));
  const folder = options.migrationsFolder ?? DEFAULT_MIGRATIONS_FOLDER;

  let cached: { at: number; value: Pick<HealthReport, 'database' | 'migrations'> } | undefined;
  let inFlight: Promise<Pick<HealthReport, 'database' | 'migrations'>> | undefined;

  async function checkDatabase(): Promise<Pick<HealthReport, 'database' | 'migrations'>> {
    try {
      await withTimeout(probe(db), timeoutMs);
    } catch {
      return { database: false, migrations: false };
    }
    try {
      const expected = expectedMigrations(folder);
      const res = await withTimeout(db.execute(sql`SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations`), timeoutMs);
      const applied = Number((res.rows[0] as { n?: unknown } | undefined)?.n);
      return { database: true, migrations: expected !== null && applied === expected };
    } catch {
      return { database: true, migrations: false };
    }
  }

  return async function check(): Promise<HealthReport> {
    const live = listener?.getState().status === 'connected';
    let part: Pick<HealthReport, 'database' | 'migrations'>;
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
    return { ok: part.database && part.migrations && live, ...part, live };
  };
}
