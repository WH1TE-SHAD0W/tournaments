import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { liveMatchStates } from '../live-schema.js';
import { tables } from '../../tables/schema.js';
import { matches } from '../schema.js';
import { divisions } from '../../divisions/schema.js';
import { tournaments } from '../../tournament/schema.js';
import { eq } from 'drizzle-orm';

describe('LIV-001 & RUL-003: LiveMatchState table and table sequence number', () => {
  it('LIV-001 AC1 & AC3 and RUL-003 AC4: should create live match state with current set, points, first server, timeout end, last tap seq, and undo history', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const [t] = await db.insert(tournaments).values({ id: 'current',
        name: 'Live Tournament',
        date: '2026-12-29',
        venue: 'Bratislava',
        refereePinHash: 'hash',
      }).returning();

      const [div] = await db.insert(divisions).values({
        id: 'div-1',
        tournamentId: t.id,
        name: 'Open',
      }).returning();

      const [tbl] = await db.insert(tables).values({
        id: 'table-1',
        tournamentId: t.id,
        label: '1',
        eventSeq: 5,
      }).returning();

      expect(tbl.eventSeq).toBe(5);

      const [m] = await db.insert(matches).values({
        id: 'match-1',
        divisionId: div.id,
        round: 1,
        tableId: tbl.id,
        status: 'in_play',
      }).returning();

      const timeoutTime = new Date(Date.now() + 60000);
      const undoHistoryData = [{ set: 1, pointsA: 2, pointsB: 1 }];

      const [liveState] = await db.insert(liveMatchStates).values({
        matchId: m.id,
        currentSet: 1,
        pointsA: 2,
        pointsB: 1,
        firstServer: 'A',
        timeoutEnd: timeoutTime,
        lastTapSeq: 12,
        undoHistory: undoHistoryData,
      }).returning();

      expect(liveState.matchId).toBe(m.id);
      expect(liveState.currentSet).toBe(1);
      expect(liveState.pointsA).toBe(2);
      expect(liveState.pointsB).toBe(1);
      expect(liveState.firstServer).toBe('A');
      expect(liveState.timeoutEnd).toBeDefined();
      expect(liveState.lastTapSeq).toBe(12);
      expect(liveState.undoHistory).toEqual(undoHistoryData);

      // Verify table event seq
      const [fetchedTable] = await db.select().from(tables).where(eq(tables.id, tbl.id));
      expect(fetchedTable.eventSeq).toBe(5);
    } finally {
      await cleanup();
    }
  });
});
