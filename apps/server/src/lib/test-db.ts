import pkg from 'pg';
const { Pool, Client } = pkg;
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { resolve } from 'node:path';
import { existsSync } from 'node:fs';
import * as schema from '../db/schema.js';
import type { Db } from './db.js';


export interface TestDatabase {
  db: Db;
  pool: pkg.Pool;
  dbName: string;
  cleanup: () => Promise<void>;
}

/**
 * Creates a fresh PostgreSQL database for testing, runs all migrations,
 * and returns a Drizzle client and cleanup function.
 * 
 * Satisfies PLT-009 AC1: unit tests against a real Postgres service container,
 * with a fresh database per test run and dropping nothing outside it.
 */
export async function createTestDatabase(): Promise<TestDatabase & { connectionString: string }> {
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
      const dropAdminClient = new Client({ connectionString: rootUrl });
      await dropAdminClient.connect();
      await dropAdminClient.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
      await dropAdminClient.end();
    } catch (err) {
      console.error(`Failed to cleanup test database ${dbName}:`, err);
    }
  };

  try {
    await migrate(db, { migrationsFolder });
  } catch (err) {
    await cleanup();
    throw err;
  }

  return { db, pool, dbName, connectionString: testUrl, cleanup };
}
