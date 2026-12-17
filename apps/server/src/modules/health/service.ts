import { sql } from 'drizzle-orm';
import type { Db } from '../../lib/db.js';
import type { ListenerState } from '../live/listener.js';

export interface HealthReport {
  ok: boolean;
  database: boolean;
  live: boolean;
}

export interface HealthOptions {
  /** Time limit for the Postgres query in ms (default 2000). */
  timeoutMs?: number;
  /** The query that proves Postgres answers (default `SELECT 1`); a test seam. */
  probe?: (db: Db) => Promise<unknown>;
}

/** The part of the LISTEN client that health needs (see modules/live/listener.ts). */
export interface HealthListener {
  getState(): ListenerState;
}

/**
 * PLT-005 AC1: healthy when a query works within the time limit and the LISTEN client is connected.
 * The report carries only booleans: no host, version or data.
 */
export async function checkHealth(db: Db, listener?: HealthListener, options: HealthOptions = {}): Promise<HealthReport> {
  const timeoutMs = options.timeoutMs ?? 2000;
  const probe = options.probe ?? ((d: Db) => d.execute(sql`SELECT 1`));
  let timer: NodeJS.Timeout | undefined;
  let database = false;
  try {
    await Promise.race([
      probe(db),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
      }),
    ]);
    database = true;
  } catch {
    database = false;
  } finally {
    clearTimeout(timer);
  }
  const live = listener?.getState().status === 'connected';
  return { ok: database && live, database, live };
}
