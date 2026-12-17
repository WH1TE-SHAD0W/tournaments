import pkg from 'pg';
const { Pool, Client } = pkg;
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { resolve } from 'node:path';
import { existsSync } from 'node:fs';
import * as schema from '../db/schema.js';
import type { Db } from './db.js';


/** Upper bound for waiting until the pool's connections have really closed. */
const CLOSE_TIMEOUT_MS = 5000;

export interface TestDatabase {
  db: Db;
  pool: pkg.Pool;
  dbName: string;
  cleanup: () => Promise<void>;
}

export interface CreateTestDatabaseOptions {
  /** Set to false to get an empty database without migrations (default true). */
  migrate?: boolean;
}

/**
 * Creates a fresh PostgreSQL database for testing, runs all migrations (unless
 * `options.migrate` is false),
 * and returns a Drizzle client and cleanup function.
 * 
 * Satisfies PLT-009 AC1: unit tests against a real Postgres service container,
 * with a fresh database per test run and dropping nothing outside it.
 */
export async function createTestDatabase(
  options: CreateTestDatabaseOptions = {},
): Promise<
  TestDatabase & { connectionString: string }
> {
  const rootUrl = process.env.DATABASE_URL || 'postgres://tournaments:tournaments@localhost:5432/tournaments';
  
  const url = new URL(rootUrl);
  const dbName = `test_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
  
  const adminClient = new Client({ connectionString: rootUrl });
  await adminClient.connect();
  try {
    await adminClient.query(`CREATE DATABASE "${dbName}"`);
  } finally {
    await adminClient.end();
  }

  url.pathname = `/${dbName}`;
  const testUrl = url.toString();

  const pool = new Pool({ connectionString: testUrl });

  // pg-pool's end() resolves as soon as it has *asked* every client to close
  // (it drops them from its own list before the sockets are really closed).
  // Track each client until its connection has ended, so cleanup can wait for
  // that before force-dropping the database (otherwise the drop terminates a
  // still-open connection and its 57P01 error is unhandled).
  const openClients = new Set<pkg.Client>();
  let onAllClosed: (() => void) | undefined;
  pool.on('connect', (client: pkg.Client) => {
    openClients.add(client);
    client.once('end', () => {
      openClients.delete(client);
      if (openClients.size === 0) onAllClosed?.();
    });
  });
  const waitForClientsClosed = (timeoutMs: number): Promise<boolean> =>
    new Promise((resolveWait) => {
      if (openClients.size === 0) return resolveWait(true);
      const timer = setTimeout(() => {
        onAllClosed = undefined;
        resolveWait(false);
      }, timeoutMs);
      onAllClosed = () => {
        clearTimeout(timer);
        onAllClosed = undefined;
        resolveWait(true);
      };
    });
  const db = drizzle(pool, { schema }) as Db;

  let migrationsFolder = resolve(import.meta.dirname, '../../migrations');
  if (!existsSync(migrationsFolder)) {
    migrationsFolder = resolve(process.cwd(), 'migrations');
  }
  if (!existsSync(migrationsFolder)) {
    migrationsFolder = resolve(process.cwd(), 'apps/server/migrations');
  }

  const cleanup = async () => {
    try {
      await pool.end();
      if (!(await waitForClientsClosed(CLOSE_TIMEOUT_MS))) {
        console.error(`Test database ${dbName}: ${openClients.size} connection(s) still open after ${CLOSE_TIMEOUT_MS} ms, dropping anyway`);
      }
      const dropAdminClient = new Client({ connectionString: rootUrl });
      await dropAdminClient.connect();
      await dropAdminClient.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
      await dropAdminClient.end();
    } catch (err) {
      console.error(`Failed to cleanup test database ${dbName}:`, err);
    }
  };

  try {
    if (options.migrate !== false) {
      await migrate(db, { migrationsFolder });
    }
  } catch (err) {
    await cleanup();
    throw err;
  }

  return { db, pool, dbName, connectionString: testUrl, cleanup };
}
