import { theTournamentId } from '../../../lib/test-tournament.js';
import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { getOrCreateTournament } from '../../tournament/service.js';
import { players } from '../schema.js';
import { addPlayerByHand, findPossibleDuplicates, listDuplicatePairs, previewBulkImport } from '../service.js';
import { mergePlayers } from '../merge.js';

// The REG-004 rule is the same name, the same age AND the same sex (owner decision, 17 Dec 2026): same names are common
// in a village. Synthetic Slovak names (docs/05-slovak.md); the token hashes are fake.

describe('REG-004 AC1: a possible duplicate needs the same name, age and sex', () => {
  it('REG-004 AC1: the same name and age with another sex is not flagged, makes no pair, gives no import hint, and cannot be merged', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const man = await addPlayerByHand(db, { name: 'Martin Čulák', age: 30, sex: 'M' });
      const woman = await addPlayerByHand(db, { name: 'Martin Čulák', age: 30, sex: 'F' });
      expect(woman.player.isDuplicate).toBe(false);
      expect(await listDuplicatePairs(db)).toEqual([]);
      expect(await findPossibleDuplicates(db, { name: 'Martin Čulák', age: 30, sex: 'F' })).toEqual([woman.player.id]);
      const preview = await previewBulkImport(db, 'Meno;Vek;Pohlavie\nMartin Čulák;30;M\n');
      expect(preview[0]).toMatchObject({ status: 'possible_duplicate', matchesPlayerId: man.player.id });
      const noHint = await previewBulkImport(db, 'Meno;Vek;Pohlavie\nMartin Čulák;31;M\n');
      expect(noHint[0].status).toBe('valid');
      await expect(mergePlayers(db, man.player.id, woman.player.id)).rejects.toMatchObject({ reason: 'NOT_A_DUPLICATE' });
      expect(await db.select().from(players)).toHaveLength(2);
    } finally {
      await cleanup();
    }
  });

  it('REG-004 AC2: three players with the same name, age and sex give three pairs', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      for (let i = 0; i < 3; i++) await addPlayerByHand(db, { name: 'Ján Varga', age: 12, sex: 'M' });
      expect(await listDuplicatePairs(db)).toHaveLength(3);
    } finally {
      await cleanup();
    }
  });

  it('REG-004 AC1: a record without a sex is never a possible duplicate, in the lookup, the pairs or the import', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const created = new Date('2026-12-01T08:00:00Z');
      await db.insert(players).values([
        { tournamentId: theTournamentId, id: '55555555-5555-4555-8555-555555555551', name: 'Eva Kráľová', age: 28, sex: null, status: 'active', source: 'admin', personalTokenHash: 'hash-not-real', createdAt: created, updatedAt: created },
        { tournamentId: theTournamentId, id: '55555555-5555-4555-8555-555555555552', name: 'Eva Kráľová', age: 28, sex: null, status: 'active', source: 'admin', personalTokenHash: 'hash-not-real', createdAt: created, updatedAt: created },
      ]);
      expect(await findPossibleDuplicates(db, { name: 'Eva Kráľová', age: 28, sex: null })).toEqual([]);
      expect(await listDuplicatePairs(db)).toEqual([]);
      const preview = await previewBulkImport(db, 'Meno;Vek;Pohlavie\nEva Kráľová;28;\n');
      // a row without a sex is refused as invalid by the import; it never gets the duplicate hint either
      expect(preview[0].status).not.toBe('possible_duplicate');
    } finally {
      await cleanup();
    }
  });

  it('REG-004 AC1: two equal people (same name, age and sex) are never merged: both stay, and both are imported on their own rows', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const first = await addPlayerByHand(db, { name: 'Peter Malý', age: 40, sex: 'M' });
      const second = await addPlayerByHand(db, { name: 'Peter Malý', age: 40, sex: 'M' });
      expect(second.player.isDuplicate).toBe(true);
      expect(await db.select().from(players)).toHaveLength(2);
      const pairs = await listDuplicatePairs(db);
      expect(pairs).toHaveLength(1);
      expect([pairs[0].a.id, pairs[0].b.id].sort()).toEqual([first.player.id, second.player.id].sort());
      // The import still accepts the row (a flagged possible duplicate is importable), so both people can be in the pool.
      const preview = await previewBulkImport(db, 'Meno;Vek;Pohlavie\nPeter Malý;40;M\n');
      expect(preview[0].status).toBe('possible_duplicate');
    } finally {
      await cleanup();
    }
  });
});
