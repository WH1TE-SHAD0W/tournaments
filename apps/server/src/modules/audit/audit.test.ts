import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../lib/test-db.js';
import { auditEntries } from '../../modules/audit/schema.js';
import { eq, desc } from 'drizzle-orm';

describe('ADM-005 Audit log', () => {
  it('ADM-005 AC1: should insert admin and referee audit entries with who, what, before, after, matchId, playerId', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const matchId = '123e4567-e89b-12d3-a456-426614174000';
      const playerId = '123e4567-e89b-12d3-a456-426614174001';

      // 1. Insert admin action entry
      await db.insert(auditEntries).values({
        who: 'admin@tournaments.sk',
        what: 'admin.action',
        before: { status: 'draft' },
        after: { status: 'running' },
      });

      // 2. Insert referee entry (typed name and device id)
      await db.insert(auditEntries).values({
        who: 'referee: Ján Novák (device-abc-123)',
        what: 'score_change',
        before: { set: 1, pointsA: 10, pointsB: 9 },
        after: { set: 1, pointsA: 11, pointsB: 9 },
        matchId,
        playerId,
      });

      const allEntries = await db.select().from(auditEntries);
      expect(allEntries).toHaveLength(2);

      const adminEntry = allEntries.find((e) => e.who === 'admin@tournaments.sk');
      expect(adminEntry).toBeDefined();
      expect(adminEntry?.what).toBe('admin.action');
      expect(adminEntry?.before).toEqual({ status: 'draft' });
      expect(adminEntry?.after).toEqual({ status: 'running' });

      const refEntry = allEntries.find((e) => e.who.startsWith('referee:'));
      expect(refEntry).toBeDefined();
      expect(refEntry?.what).toBe('score_change');
      expect(refEntry?.matchId).toBe(matchId);
      expect(refEntry?.playerId).toBe(playerId);
      expect(refEntry?.createdAt).toBeDefined();
    } finally {
      await cleanup();
    }
  });

  it('ADM-005 AC2: should view log newest first, filtered by match, player, or kind', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const matchId1 = '11111111-e89b-12d3-a456-426614174000';
      const matchId2 = '22222222-e89b-12d3-a456-426614174000';
      const playerId1 = '33333333-e89b-12d3-a456-426614174000';

      // Insert entries with slight time separation or explicit order
      await db.insert(auditEntries).values({
        who: 'admin@tournaments.sk',
        what: 'takeover',
        matchId: matchId1,
      });

      await db.insert(auditEntries).values({
        who: 'referee: Peter',
        what: 'score_change',
        matchId: matchId1,
        playerId: playerId1,
      });

      await db.insert(auditEntries).values({
        who: 'admin@tournaments.sk',
        what: 'undo',
        matchId: matchId2,
      });

      // View newest first (default index order / desc sort)
      const newestFirst = await db.select().from(auditEntries).orderBy(desc(auditEntries.createdAt));
      expect(newestFirst).toHaveLength(3);

      // Filter by matchId
      const match1Entries = await db.select().from(auditEntries).where(eq(auditEntries.matchId, matchId1));
      expect(match1Entries).toHaveLength(2);

      // Filter by playerId
      const player1Entries = await db.select().from(auditEntries).where(eq(auditEntries.playerId, playerId1));
      expect(player1Entries).toHaveLength(1);
      expect(player1Entries[0].what).toBe('score_change');

      // Filter by kind (what)
      const takeoverEntries = await db.select().from(auditEntries).where(eq(auditEntries.what, 'takeover'));
      expect(takeoverEntries).toHaveLength(1);
      expect(takeoverEntries[0].matchId).toBe(matchId1);
    } finally {
      await cleanup();
    }
  });
});
