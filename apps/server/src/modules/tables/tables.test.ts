import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../lib/test-db.js';
import { tables } from './schema.js';
import { tournaments } from '../tournament/schema.js';
import { eq } from 'drizzle-orm';

describe('Table Table & Status (TAB-001)', () => {
  it('TAB-001 AC1 & AC2: should insert and query tables with label, status, and event sequence', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const tournamentId = `test-tourn-${Date.now()}`;
      await db.insert(tournaments).values({
        id: tournamentId,
        name: 'Slovak Open 2026',
        date: '2026-12-29',
        venue: 'Bratislava',
        status: 'Draft',
        refereePinHash: 'dummyhash',
        pinVersion: 1,
      });

      const tableId = `table-1-${Date.now()}`;
      await db.insert(tables).values({
        id: tableId,
        tournamentId,
        label: 'Table 1',
        status: 'free',
        eventSeq: 0,
      });

      const [saved] = await db.select().from(tables).where(eq(tables.id, tableId));
      expect(saved).toBeDefined();
      expect(saved.label).toBe('Table 1');
      expect(saved.status).toBe('free');
      expect(saved.eventSeq).toBe(0);

      // Update status to out_of_service (TAB-001 AC2)
      await db.update(tables).set({ status: 'out_of_service', eventSeq: 1 }).where(eq(tables.id, tableId));
      const [updated] = await db.select().from(tables).where(eq(tables.id, tableId));
      expect(updated.status).toBe('out_of_service');
      expect(updated.eventSeq).toBe(1);
    } finally {
      await cleanup();
    }
  });
});
