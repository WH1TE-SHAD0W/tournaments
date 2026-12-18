import { theTournamentId } from '../../../lib/test-tournament.js';
import { getOrCreateTournament } from '../../tournament/service.js';
import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { getAdminPlayers } from '../service.js';
import { players } from '../schema.js';

const ISO_MILLISECONDS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

describe('REG-005 AC2: the admin list gives the registration time as ISO text', () => {
  it('REG-005 AC2: createdAt and updatedAt are ISO 8601 UTC text, so the review order and its date read the same in every browser', async () => {
    const { db, cleanup } = await createTestDatabase();
    await getOrCreateTournament(db); // players need a tournament since #1024
    try {
      await db.insert(players).values({ tournamentId: theTournamentId,
        name: 'Ján Varga',
        age: 12,
        sex: 'M',
        status: 'waitlist',
        source: 'qr',
        personalTokenHash: 'hash-not-real',
        createdAt: new Date('2026-12-02T09:00:00.123Z'),
        updatedAt: new Date('2026-12-02T09:00:00.123Z'),
      });
      const [row] = await getAdminPlayers(db);
      expect(row.createdAt).toMatch(ISO_MILLISECONDS);
      expect(row.updatedAt).toMatch(ISO_MILLISECONDS);
      expect(row.createdAt).toBe('2026-12-02T09:00:00.123Z');
    } finally {
      await cleanup();
    }
  });
});
