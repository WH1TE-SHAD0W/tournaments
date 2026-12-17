import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../lib/test-db.js';
import { tournaments } from '../tournament/schema.js';
import { tablesService } from './service.js';

describe('LIV-002 AC2: creating a table sends its table event', () => {
  it('LIV-002 AC2: a new table gets its table event in the same transaction, so an open TV learns of it', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await db.insert(tournaments).values({
        id: 'current',
        name: 'Slovak Open 2026',
        date: '2026-12-29',
        venue: 'Bratislava',
        status: 'Running',
        refereePinHash: 'dummyhash',
        settings: '{}',
      });
      const created = await tablesService.createTable(db, { tournamentId: 'current', label: 'Stôl 1', status: 'free' });
      // The table starts at sequence 0; the insert's table event makes it 1 (nothing else changes an empty table).
      expect(created.eventSeq).toBe(1);
    } finally {
      await cleanup();
    }
  }, 60000);
});
