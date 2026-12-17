import { describe, it, expect, vi } from 'vitest';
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

  it('cleanup waits until every pool connection has closed before it connects to drop the database', async () => {
    const testDb = await createTestDatabase();
    const stillOpen = new Set<object>();
    testDb.pool.on('connect', (client) => {
      stillOpen.add(client);
      client.once('end', () => stillOpen.delete(client));
    });
    await Promise.all(Array.from({ length: 8 }, () => testDb.pool.query('SELECT pg_sleep(0.02)')));
    expect(stillOpen.size).toBeGreaterThan(1);

    // cleanup() connects an admin client to drop the database; at that moment
    // none of the pool's connections may still be open.
    const openAtConnect: number[] = [];
    const originalConnect = Client.prototype.connect;
    const spy = vi.spyOn(Client.prototype, 'connect').mockImplementation(function (
      this: InstanceType<typeof Client>,
      ...args: unknown[]
    ) {
      openAtConnect.push(stillOpen.size);
      return (originalConnect as (...a: unknown[]) => unknown).apply(this, args);
    } as typeof Client.prototype.connect);
    try {
      await testDb.cleanup();
    } finally {
      spy.mockRestore();
    }
    expect(openAtConnect).toEqual([0]);
  });
});
