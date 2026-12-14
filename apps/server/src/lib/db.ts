import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from '../db/schema.js';

/** Drizzle database instance bound to the combined module schema. */
export type Db = NodePgDatabase<typeof schema> & {
  $client: pg.Pool;
};

/**
 * Create a PostgreSQL connection pool for the server.
 * A single shared pool is created at startup and passed to Drizzle.
 */
export function createPool(connectionString: string): pg.Pool {
  if (!connectionString) {
    throw new Error('DATABASE_URL connection string is required');
  }
  return new pg.Pool({ connectionString });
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
