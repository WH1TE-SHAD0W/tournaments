import { eq } from 'drizzle-orm';
import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../lib/test-db.js';
import { tournaments } from '../../modules/tournament/schema.js';
import { divisions } from '../../modules/divisions/schema.js';
import { tables } from '../../modules/tables/schema.js';
import { matches, issueFlags } from '../../modules/scoring/schema.js';

describe('SCO-010 AC3: issue_flags table (migration 0013, #184)', () => {
  it('SCO-010 AC3: stores kind, referee name, table, match and times; a deleted table or match sets the link to null; open means resolved_at is null', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await db.insert(tournaments).values({ id: 'current',
        name: 'Rally', date: '2026-12-29', venue: 'Bratislava', status: 'Draft', settings: '{}',
        registrationKeyHash: 'h', refereePinHash: 'h', pinVersion: 1,
      });
      await db.insert(divisions).values({ id: 'd1', tournamentId: 'current', name: 'Muži' });
      await db.insert(tables).values({ id: 'tbl-1', tournamentId: 'current', label: 'Stôl 1', status: 'free' });
      await db.insert(matches).values({ id: 'm-1', divisionId: 'd1', round: 1 });

      const [flag] = await db.insert(issueFlags).values({ kind: 'table_problem', refereeName: 'Rozhodca Eva', tableId: 'tbl-1', matchId: 'm-1' }).returning();
      expect(flag).toMatchObject({ kind: 'table_problem', refereeName: 'Rozhodca Eva', tableId: 'tbl-1', matchId: 'm-1', resolvedAt: null });
      expect(flag!.createdAt).toBeInstanceOf(Date);
      expect(flag!.id).toMatch(/^[0-9a-f-]{36}$/);

      await db.delete(matches).where(eq(matches.id, 'm-1'));
      await db.delete(tables).where(eq(tables.id, 'tbl-1'));
      const [after] = await db.select().from(issueFlags).where(eq(issueFlags.id, flag!.id));
      expect(after).toMatchObject({ tableId: null, matchId: null, refereeName: 'Rozhodca Eva' });

      const resolved = new Date('2026-12-29T11:00:00Z');
      await db.update(issueFlags).set({ resolvedAt: resolved }).where(eq(issueFlags.id, flag!.id));
      const [done] = await db.select().from(issueFlags).where(eq(issueFlags.id, flag!.id));
      expect(done!.resolvedAt).toEqual(resolved);

      await expect(db.insert(issueFlags).values({ kind: 'injury' } as never)).rejects.toThrow();
    } finally {
      await cleanup();
    }
  });
});
