import { sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from '../db/schema.js';
import { createLogger, type Logger } from './logger.js';
import { outsideRequests } from './request-id.js';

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
    outsideRequests(() => logger.warn('database pool connection error', { code: errorCode(err) }));
  });
  pool.on('connect', (client) => {
    // pg-pool only listens to idle clients; this covers one that is checked out between two queries
    client.on('error', (err) => {
      outsideRequests(() => logger.warn('database client connection error', { code: errorCode(err) }));
    });
  });
  return pool;
}

/**
 * Wrap a `pg.Pool` with Drizzle ORM using the combined module schema.
 *
 * Transactions borrow and return their connection here, not in Drizzle (#1553, PLT-017): drizzle-orm 0.45 sends `begin`
 * before its own `try`/`finally`, so a connection cut at that moment (a failover) was never given back, and ten of them
 * left the pool empty until a restart. On one client Drizzle only sends `begin`, `commit` and `rollback`.
 */
export function createDb(pool: pg.Pool): Db {
  const db: Db = drizzle(pool, { schema });
  /** Drizzle on each pooled connection, made once per connection: the pool uses a connection many times. */
  const onClient = new WeakMap<pg.PoolClient, NodePgDatabase<typeof schema>>();

  db.transaction = async (work, config) => {
    const client = await pool.connect();
    let clientDb = onClient.get(client);
    if (!clientDb) {
      clientDb = drizzle(client, { schema });
      onClient.set(client, clientDb);
    }

    // When anything but the work itself fails (`begin`, `commit`, `rollback`), the connection's state is not known, so it
    // is closed and the pool opens a new one. After a refused piece of work and a clean rollback it goes back to the pool.
    let reusable = false;
    let workFailure: { err: unknown } | undefined;
    try {
      const result = await clientDb.transaction(async (tx) => {
        try {
          // ADM-023: a read in one snapshot that waits for a running import would find the new tables empty, because its
          // snapshot is older than their rows (a player's phone would forget its link). This lock is waited for before
          // the snapshot is taken: LOCK takes none, and an import holds this table from its first moment to its end.
          if (config?.isolationLevel === 'repeatable read') await tx.execute(sql`LOCK TABLE tournaments IN ACCESS SHARE MODE`);
          return await work(tx);
        } catch (err) {
          workFailure = { err };
          throw err;
        }
      }, config);
      reusable = true;
      return result;
    } catch (err) {
      reusable = workFailure !== undefined && workFailure.err === err;
      throw err;
    } finally {
      client.release(!reusable);
    }
  };
  return db;
}

/**
 * Drain and close all connections in the PostgreSQL pool on shutdown.
 */
export async function closeDb(pool: pg.Pool): Promise<void> {
  await pool.end();
}
