import { getTableName, is } from 'drizzle-orm';
import { PgTable } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { createTestDatabase } from '../lib/test-db.js';
import * as schema from './schema.js';

/**
 * Every table and why Postgres holds it (PRV-003 item 3). A new table fails the tests below until it is listed here.
 * There is no kind for a log, an error, a stack trace or a request: such a table must not exist.
 */
type Kind = 'business data' | 'sign-in data' | 'audit log' | 'technical' | 'applied migrations';

const TABLES: Record<string, Kind> = {
  'public.tournaments': 'business data',
  'public.players': 'business data',
  'public.divisions': 'business data',
  'public.groups': 'business data',
  'public.group_memberships': 'business data',
  'public.tables': 'business data',
  'public.matches': 'business data',
  'public.games': 'business data',
  'public.live_match_states': 'business data',
  'public.issue_flags': 'business data',
  'public.refreshments': 'business data',
  'public.diploma_template': 'business data',
  'public.sponsors': 'business data',
  'public.registry_searches': 'business data', // answers of the SSTZ register, kept 7 days (DET-002)
  'public.player_detections': 'business data', // each player's check in the register and its queue (DET-005)
  'public.user': 'sign-in data',
  'public.account': 'sign-in data',
  'public.session': 'sign-in data',
  'public.verification': 'sign-in data',
  'public.audit_entries': 'audit log',
  'public.idempotency_requests': 'technical', // stored request replies (PLT-001 item 2)
  'public.rate_limits': 'technical', // rate-limit counters (PLT-004 item 1)
  'drizzle.__drizzle_migrations': 'applied migrations',
};

describe('PRV-003 item 3: Postgres holds only business data and what a running server needs', () => {
  it('PRV-003 item 3: every table of the schema is in the list with its kind', () => {
    const inSchema = Object.values(schema as Record<string, unknown>)
      .filter((value): value is PgTable => is(value, PgTable))
      .map((table) => `public.${getTableName(table)}`);
    const listed = Object.keys(TABLES).filter((name) => TABLES[name] !== 'applied migrations');
    expect(inSchema.sort()).toEqual(listed.sort());
  });

  it('PRV-003 item 3: every table of the migrated database is in the list, and only two are technical', async () => {
    const t = await createTestDatabase();
    try {
      const { rows } = await t.pool.query<{ name: string }>(
        `SELECT table_schema || '.' || table_name AS name FROM information_schema.tables
         WHERE table_schema NOT IN ('pg_catalog', 'information_schema')`,
      );
      expect(rows.map((row) => row.name).sort()).toEqual(Object.keys(TABLES).sort());
    } finally {
      await t.cleanup();
    }
    expect(Object.keys(TABLES).filter((name) => TABLES[name] === 'technical')).toHaveLength(2);
  });
});
