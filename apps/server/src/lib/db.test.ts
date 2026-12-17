import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import pg from 'pg';
import * as schema from '../db/schema.js';
import { closeDb, createDb, createPool } from './db.js';

describe('lib/db plumbing', () => {
  it('throws when connectionString is empty', () => {
    assert.throws(() => createPool(''), /DATABASE_URL/);
  });

  it('wires pg.Pool into Drizzle with the combined schema barrel', async () => {
    const pool = createPool('postgres://tournaments:tournaments@localhost:5432/tournaments');
    assert.ok(pool instanceof pg.Pool);

    const db = createDb(pool);
    assert.equal(db.$client, pool);
    assert.ok(Object.keys(schema).length > 0);
    assert.ok('tournaments' in schema);

    await closeDb(pool);
  });
});

describe('lib/db pool errors (#776)', () => {
  async function withDatabase<T>(fn: (url: string) => Promise<T>): Promise<T> {
    const { createTestDatabase } = await import('./test-db.js');
    const ctx = await createTestDatabase();
    try {
      return await fn(ctx.connectionString);
    } finally {
      await ctx.cleanup();
    }
  }

  const named = (url: string) => `${url}${url.includes('?') ? '&' : '?'}application_name=pool-776`;

  /** Ends every other connection of the database this pool talks to, from a separate connection. */
  async function endOthers(url: string, onlyIdle: boolean): Promise<void> {
    // only the connections of the pool under test (its application_name), never the test database's own
    const admin = new pg.Client({ connectionString: url });
    await admin.connect();
    try {
      await admin.query(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
         WHERE datname = current_database() AND pid <> pg_backend_pid()
           AND application_name = 'pool-776'
           ${onlyIdle ? "AND state = 'idle'" : ''}`,
      );
    } finally {
      await admin.end();
    }
  }

  it('#776: a Postgres connection that is cut while idle does not stop the process, and the next query works', async () => {
    await withDatabase(async (url) => {
      const lines: string[] = [];
      const logger = (await import('./logger.js')).createLogger((l) => lines.push(l));
      const pool = createPool(named(url), logger);
      const crashes: unknown[] = [];
      const onCrash = (e: unknown) => crashes.push(e);
      process.on('uncaughtException', onCrash);
      try {
        await pool.query('SELECT 1'); // one idle connection now sits in the pool
        await endOthers(url, true);
        await new Promise((r) => setTimeout(r, 300));
        assert.deepEqual(crashes, []);
        assert.deepEqual((await pool.query('SELECT 2 AS n')).rows, [{ n: 2 }]);
        assert.ok(lines.some((l) => l.includes('"code":"57P01"')), 'only the error code is logged');
        assert.ok(!lines.join('').includes(url));
      } finally {
        process.off('uncaughtException', onCrash);
        await pool.end();
      }
    });
  });

  it('#776: a connection that dies while checked out between two queries does not stop the process', async () => {
    await withDatabase(async (url) => {
      const pool = createPool(named(url), (await import('./logger.js')).createLogger(() => undefined));
      const crashes: unknown[] = [];
      const onCrash = (e: unknown) => crashes.push(e);
      process.on('uncaughtException', onCrash);
      try {
        const client = await pool.connect();
        await client.query('BEGIN');
        await endOthers(url, false);
        await new Promise((r) => setTimeout(r, 300));
        assert.deepEqual(crashes, []);
        await assert.rejects(client.query('SELECT 1')); // the transaction fails cleanly
        client.release(true);
        assert.deepEqual((await pool.query('SELECT 3 AS n')).rows, [{ n: 3 }]);
      } finally {
        process.off('uncaughtException', onCrash);
        await pool.end();
      }
    });
  });
});
