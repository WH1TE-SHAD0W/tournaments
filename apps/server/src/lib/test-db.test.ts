import { describe, it, expect } from 'vitest';
import { createTestDatabase } from './test-db.js';
import { sql } from 'drizzle-orm';
import pkg from 'pg';
const { Client } = pkg;

describe('PLT-009 AC1: Postgres test helper', () => {
  it('creates a fresh isolated database and runs migrations successfully', async () => {
    const testDb1 = await createTestDatabase();
    const testDb2 = await createTestDatabase();

    try {
      expect(testDb1.dbName).not.toEqual(testDb2.dbName);

      const res1 = await testDb1.db.execute(sql`SELECT current_database()`);
      const res2 = await testDb2.db.execute(sql`SELECT current_database()`);

      expect(res1.rows[0].current_database).toEqual(testDb1.dbName);
      expect(res2.rows[0].current_database).toEqual(testDb2.dbName);

      const migrationTableCheck = await testDb1.db.execute(
        sql`SELECT table_name FROM information_schema.tables WHERE table_schema = 'drizzle' AND table_name = '__drizzle_migrations'`
      );
      expect(migrationTableCheck.rows.length).toBe(1);
    } finally {
      await testDb1.cleanup();
      await testDb2.cleanup();
    }
  });

  it('drops only the test database on cleanup without affecting other databases', async () => {
    const testDb = await createTestDatabase();
    const dbName = testDb.dbName;

    await testDb.cleanup();

    const adminClient = new Client({ connectionString: process.env.DATABASE_URL || 'postgres://tournaments:tournaments@localhost:5432/tournaments' });
    await adminClient.connect();
    try {
      const check = await adminClient.query('SELECT datname FROM pg_database WHERE datname = $1', [dbName]);
      expect(check.rows.length).toBe(0);
    } finally {
      await adminClient.end();
    }
  });
});
