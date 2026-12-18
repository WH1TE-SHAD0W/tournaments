import { sql, eq } from 'drizzle-orm';
import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../lib/test-db.js';
import { tournaments } from '../../modules/tournament/schema.js';
import { divisions } from '../../modules/divisions/schema.js';
import { groups } from '../../modules/divisions/group-schema.js';
import { tables } from '../../modules/tables/schema.js';

type Db = Awaited<ReturnType<typeof createTestDatabase>>['db'];

async function seed(db: Db) {
  await db.insert(tournaments).values({ id: 'current',
    name: 'Rally', date: '2026-12-29', venue: 'Bratislava', status: 'Draft', settings: '{}',
    registrationKeyHash: 'h', refereePinHash: 'h', pinVersion: 1,
  });
  const divisionId = 'div-a';
  await db.insert(divisions).values({ id: divisionId, tournamentId: 'current', name: 'Muži 18–35' });
  await db.insert(tables).values([
    { id: 't1', tournamentId: 'current', label: '1' },
    { id: 't2', tournamentId: 'current', label: '2' },
  ]);
  return divisionId;
}

describe('TAB-007 item 7 (schema part): groups.table_id stores the table a group plays on (migration 0016, #926)', () => {
  it('TAB-007 AC7: the column is a nullable text with no default, and a new group has no table', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const cols = await db.execute(sql`SELECT data_type, is_nullable, column_default FROM information_schema.columns WHERE table_name = 'groups' AND column_name = 'table_id'`);
      expect(cols.rows).toEqual([{ data_type: 'text', is_nullable: 'YES', column_default: null }]);
      const divisionId = await seed(db);
      const [g] = await db.insert(groups).values({ id: 'g1', divisionId, name: 'A' }).returning();
      expect(g!.tableId).toBeNull();
    } finally {
      await cleanup();
    }
  });

  it('TAB-007 AC7: a group takes a table, and an unknown table is refused by the foreign key', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const divisionId = await seed(db);
      await db.insert(groups).values({ id: 'g1', divisionId, name: 'A', tableId: 't1' });
      const [g] = await db.select().from(groups).where(eq(groups.id, 'g1'));
      expect(g!.tableId).toBe('t1');
      await expect(db.update(groups).set({ tableId: 'no-such-table' }).where(eq(groups.id, 'g1'))).rejects.toThrow();
    } finally {
      await cleanup();
    }
  });

  it('TAB-007 AC7: deleting a table clears its groups\' table and keeps the groups', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const divisionId = await seed(db);
      await db.insert(groups).values([
        { id: 'g1', divisionId, name: 'A', tableId: 't1' },
        { id: 'g2', divisionId, name: 'B', tableId: 't2' },
      ]);
      await db.delete(tables).where(eq(tables.id, 't1'));
      const rows = await db.select({ id: groups.id, tableId: groups.tableId }).from(groups).orderBy(groups.id);
      expect(rows).toEqual([{ id: 'g1', tableId: null }, { id: 'g2', tableId: 't2' }]);
    } finally {
      await cleanup();
    }
  });
});
