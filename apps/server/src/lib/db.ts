import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from '../db/schema.js';
import { createLogger, type Logger } from './logger.js';

/** Drizzle database instance bound to the combined module schema. */
export type Db = NodePgDatabase<typeof schema> & {
  $client: pg.Pool;
};

function errorCode(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : 'unknown';
}

/** PLT-017 item 1: a connection attempt gives up after 2 s, so a request never waits on a database that moved. */
export const DB_CONNECT_TIMEOUT_MS = 2000;
/** PLT-017 item 1: Postgres cancels a statement after 5 s (SQLSTATE 57014). */
export const DB_STATEMENT_TIMEOUT_MS = 5000;

/**
 * Create a PostgreSQL connection pool for the server.
 * A single shared pool is created at startup and passed to Drizzle.
 *
 * A connection that dies without a running query (a Postgres restart cuts the idle ones, or a client
 * that is checked out between two queries of a transaction) emits `error`; with no listener Node throws
 * it and stops the whole server (#776). Both the pool and every client it makes therefore have a
 * listener that logs only the error code (never the message, which can hold the connection string);
 * the pool drops the dead connection and the next query opens a new one.
 *
 * PLT-017 item 1: every connection gives up connecting after `DB_CONNECT_TIMEOUT_MS` and has the server-side
 * `statement_timeout` of `DB_STATEMENT_TIMEOUT_MS`; TCP keep-alive finds a peer that went silent. There is no
 * client-side `query_timeout`: it would hand a client back to the pool while its query still runs on it.
 */
export function createPool(connectionString: string, logger: Logger = createLogger()): pg.Pool {
  if (!connectionString) {
    throw new Error('DATABASE_URL connection string is required');
  }
  const pool = new pg.Pool({
    connectionString,
    connectionTimeoutMillis: DB_CONNECT_TIMEOUT_MS,
    statement_timeout: DB_STATEMENT_TIMEOUT_MS,
    keepAlive: true,
  });
  pool.on('error', (err) => {
    logger.warn('database pool connection error', { code: errorCode(err) });
  });
  pool.on('connect', (client) => {
    // pg-pool only listens to idle clients; this covers one that is checked out between two queries
    client.on('error', (err) => {
      logger.warn('database client connection error', { code: errorCode(err) });
    });
  });
  return pool;
}

/**
 * Wrap a `pg.Pool` with Drizzle ORM using the combined module schema.
 */
export function createDb(pool: pg.Pool): Db {
  return drizzle(pool, { schema });
}

/**
 * Drain and close all connections in the PostgreSQL pool on shutdown.
 */
export async function closeDb(pool: pg.Pool): Promise<void> {
  await pool.end();
}
