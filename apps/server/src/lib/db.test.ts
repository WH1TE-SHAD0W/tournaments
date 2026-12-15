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
