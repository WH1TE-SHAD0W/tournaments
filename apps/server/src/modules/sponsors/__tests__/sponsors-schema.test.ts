import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { createTestDatabase, type TestDatabase } from '../../../lib/test-db.js';
import { DEFAULT_MIGRATIONS_FOLDER } from '../../../db/migrate-runner.js';
import { tournaments } from '../../tournament/schema.js';
import { sponsors } from '../schema.js';

/** SPN-001 (#1388): the sponsors table and the sponsor_category enum. Made-up sponsor names. */
const T = 'current';
const OTHER = 'other00001';

async function withTournaments(run: (test: TestDatabase) => Promise<void>) {
  const test = await createTestDatabase();
  try {
    await test.db.insert(tournaments).values(
      [T, OTHER].map((id) => ({ id, name: 'Slovenský pohár 2026', date: '2026-12-29', venue: 'Bratislava', status: 'Draft' as const, refereePinHash: 'dummyhash' })),
    );
    await run(test);
  } finally {
    await test.cleanup();
  }
}

const sponsor = (extra: Partial<typeof sponsors.$inferInsert> = {}) => ({
  tournamentId: T, name: 'Pekáreň Kováč', sortOrder: 0, createdAt: new Date('2026-12-22T10:00:00Z'), ...extra,
});

describe('SPN-001: the sponsors table', () => {
  it('SPN-001 AC1: has exactly the approved columns, types, nullability and defaults', () =>
    withTournaments(async ({ pool }) => {
      const { rows } = await pool.query(
        `SELECT column_name AS name, udt_name AS type, is_nullable = 'YES' AS nullable, column_default AS "default"
         FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'sponsors' ORDER BY ordinal_position`,
      );
      const optionalText = (name: string) => ({ name, type: 'text', nullable: true, default: null });
      expect(rows).toEqual([
        { name: 'id', type: 'uuid', nullable: false, default: 'gen_random_uuid()' },
        { name: 'tournament_id', type: 'text', nullable: false, default: null },
        { name: 'name', type: 'text', nullable: false, default: null },
        { name: 'category', type: 'sponsor_category', nullable: false, default: "'other'::sponsor_category" },
        ...['public_text', 'website_url', 'logo_key', 'logo_content_type', 'catering_item', 'thank_you_text'].map(optionalText),
        { name: 'sort_order', type: 'int4', nullable: false, default: null },
        { name: 'created_at', type: 'timestamptz', nullable: false, default: null },
      ]);
    }));

  it('SPN-001 AC1, AC3: the only constraints are the primary key and the cascading tournament reference', () =>
    withTournaments(async ({ pool }) => {
      // Not-null constraints are left out: newer Postgres versions list them here too.
      const { rows } = await pool.query(
        `SELECT contype::text AS kind, pg_get_constraintdef(oid) AS definition FROM pg_constraint
         WHERE conrelid = 'sponsors'::regclass AND contype <> 'n' ORDER BY contype`,
      );
      expect(rows).toEqual([
        { kind: 'f', definition: 'FOREIGN KEY (tournament_id) REFERENCES tournaments(id) ON DELETE CASCADE' },
        { kind: 'p', definition: 'PRIMARY KEY (id)' },
      ]);
    }));

  it('SPN-001 AC1: a sponsor stored with only the required fields is "other" and has no optional value', () =>
    withTournaments(async ({ db }) => {
      const [row] = await db.insert(sponsors).values(sponsor()).returning();
      expect(row).toMatchObject({
        category: 'other', publicText: null, websiteUrl: null, logoKey: null, logoContentType: null, cateringItem: null, thankYouText: null,
      });
    }));

  it('SPN-001 AC1: deleting a tournament deletes its sponsors and no others', () =>
    withTournaments(async ({ db }) => {
      await db.insert(sponsors).values([sponsor(), sponsor({ tournamentId: OTHER, name: 'Nápoje Vlček' })]);
      await db.delete(tournaments).where(eq(tournaments.id, T));
      expect((await db.select().from(sponsors)).map((s) => s.name)).toEqual(['Nápoje Vlček']);
    }));

  it('SPN-001 AC2: the category is exactly one of main, catering, media and other', () =>
    withTournaments(async ({ db, pool }) => {
      const { rows } = await pool.query(`SELECT unnest(enum_range(NULL::sponsor_category))::text AS value`);
      expect(rows.map((r: { value: string }) => r.value)).toEqual(['main', 'catering', 'media', 'other']);
      const refused = await db.insert(sponsors).values(sponsor({ category: 'gold' as never })).then(() => null, (e: unknown) => e as { cause?: { code?: string } });
      expect(refused?.cause?.code).toBe('22P02');
    }));

  it('SPN-001 AC4: one migration makes the enum and the table and changes nothing else', () => {
    const touching = readdirSync(DEFAULT_MIGRATIONS_FOLDER)
      .filter((file) => file.endsWith('.sql'))
      .map((file) => readFileSync(join(DEFAULT_MIGRATIONS_FOLDER, file), 'utf8'))
      .filter((sql) => /sponsor/.test(sql));
    expect(touching).toHaveLength(1);
    const statements = touching[0]!.split('--> statement-breakpoint').map((s) => s.trim());
    expect(statements.map((s) => s.split(/[\s(]+/).slice(0, 3).join(' '))).toEqual([
      'CREATE TYPE "public"."sponsor_category"', 'CREATE TABLE "sponsors"', 'ALTER TABLE "sponsors"',
    ]);
  });
});
