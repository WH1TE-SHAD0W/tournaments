import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { tournaments } from '../schema.js';
import { eq } from 'drizzle-orm';

describe('Tournament Table (ADM-002)', () => {
  it('ADM-002 AC1: inserts and queries a tournament with name, date, venue, status, settings, registration key hash, referee PIN hash and PIN version', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const newTournament = {
        id: 'current',
        name: 'Vianočný turnaj 2026',
        date: '2026-12-29',
        venue: 'Bratislava',
        status: 'Draft' as const,
        settings: JSON.stringify({ targetGroupSize: 4 }),
        registrationKeyHash: 'reg_hash_abc123',
        refereePinHash: 'pin_hash_xyz789',
        pinVersion: 1,
        singletonKey: true as const,
      };

      await db.insert(tournaments).values(newTournament);

      const [stored] = await db.select().from(tournaments).where(eq(tournaments.id, 'current'));
      expect(stored).toBeDefined();
      expect(stored.name).toBe('Vianočný turnaj 2026');
      expect(stored.date).toBe('2026-12-29');
      expect(stored.venue).toBe('Bratislava');
      expect(stored.status).toBe('Draft');
      expect(JSON.parse(stored.settings)).toEqual({ targetGroupSize: 4 });
      expect(stored.registrationKeyHash).toBe('reg_hash_abc123');
      expect(stored.refereePinHash).toBe('pin_hash_xyz789');
      expect(stored.pinVersion).toBe(1);
    } finally {
      await cleanup();
    }
  });

  it('ADM-002 AC3: enforces single-tournament-at-a-time constraint via unique singleton key', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await db.insert(tournaments).values({
        id: 'current',
        name: 'Prvý turnaj',
        date: '2026-12-29',
        venue: 'Nitra',
        status: 'Draft',
        settings: '{}',
        refereePinHash: 'hash1',
        singletonKey: true,
      });

      await expect(
        db.insert(tournaments).values({
          id: 'second',
          name: 'Druhý turnaj',
          date: '2026-12-30',
          venue: 'Košice',
          status: 'Draft',
          settings: '{}',
          refereePinHash: 'hash2',
          singletonKey: true,
        })
      ).rejects.toThrow();
    } finally {
      await cleanup();
    }
  });
});
