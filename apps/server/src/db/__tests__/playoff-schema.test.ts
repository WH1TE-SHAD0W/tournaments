import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { sql, eq } from 'drizzle-orm';
import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../lib/test-db.js';
import { tournaments } from '../../modules/tournament/schema.js';
import { divisions } from '../../modules/divisions/schema.js';
import { players } from '../../modules/registration/schema.js';
import { matches } from '../../modules/scoring/schema.js';

async function seedTournament(db: Awaited<ReturnType<typeof createTestDatabase>>['db']) {
  await db.insert(tournaments).values({ id: 'current',
    name: 'Rally', date: '2026-12-29', venue: 'Bratislava', status: 'Draft', settings: '{}',
    registrationKeyHash: 'h', refereePinHash: 'h', pinVersion: 1,
  });
}

describe('playoff schema (migration 0012, #186)', () => {
  it('BRK-002 AC1 / BRK-004 AC3: new columns, defaults and the stored values of the owner\'s answer', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedTournament(db);
      const [div] = await db.insert(divisions).values({ id: 'd1', tournamentId: 'current', name: 'Muži' }).returning();
      expect(div!.bracketMode).toBe('byes');
      expect(div!.qualifiersMode).toBe('per_group');
      expect(div!.tieDecider).toBe('head_to_head');
      expect(div!.tieDraw).toBeNull();
      const draw = { seed: 'abc', playerIds: ['00000000-0000-4000-8000-000000000001'] };
      await db.update(divisions).set({ bracketMode: 'play_in', qualifiersMode: 'total', tieDraw: draw }).where(eq(divisions.id, 'd1'));
      const [after] = await db.select().from(divisions).where(eq(divisions.id, 'd1'));
      expect(after).toMatchObject({ bracketMode: 'play_in', qualifiersMode: 'total', tieDraw: draw });

      await db.insert(matches).values([
        { id: 'm-final', divisionId: 'd1', stage: 'playoff', round: 2 },
        { id: 'm-dec', divisionId: 'd1', stage: 'decider', round: 1 },
        { id: 'm-semi', divisionId: 'd1', stage: 'playoff', round: 1, nextMatchId: 'm-final', nextMatchSlot: 'B', loserNextMatchSlot: 'A' },
      ]);
      const [semi] = await db.select().from(matches).where(eq(matches.id, 'm-semi'));
      expect(semi).toMatchObject({ nextMatchSlot: 'B', loserNextMatchSlot: 'A' });
      const [final] = await db.select().from(matches).where(eq(matches.id, 'm-final'));
      expect(final).toMatchObject({ nextMatchSlot: null, loserNextMatchSlot: null });

      const [p] = await db.insert(players).values({ tournamentId: 'current', name: 'Ján Mrkvička', age: 30, sex: 'M', personalTokenHash: 'x' }).returning();
      expect(p!.finalPlacing).toBeNull();
      await db.update(players).set({ finalPlacing: 4 }).where(eq(players.id, p!.id));
      await expect(db.update(players).set({ finalPlacing: 5 }).where(eq(players.id, p!.id))).rejects.toThrow();
      await expect(db.update(players).set({ finalPlacing: 0 }).where(eq(players.id, p!.id))).rejects.toThrow();
    } finally {
      await cleanup();
    }
  });

  it('BRK-004 AC3: the migration turns every old bracket mode into byes and keeps the rest of the row', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedTournament(db);
      for (const [id, mode] of [['d1', 'single_elimination'], ['d2', 'double_elimination'], ['d3', 'play_in']] as const) {
        await db.execute(sql`INSERT INTO divisions (id, tournament_id, name, bracket_mode, tie_decider, qualifiers_count) VALUES (${id}, 'current', ${id}, ${mode}, 'sets_diff', 3)`);
      }
      const file = readFileSync(resolve(import.meta.dirname, '../../../migrations/0012_worthless_silver_sable.sql'), 'utf8');
      const update = file.split('--> statement-breakpoint').map((s) => s.trim()).find((s) => s.includes('UPDATE "divisions"'));
      expect(update).toBeDefined();
      await db.execute(sql.raw(update!.split('\n').filter((l) => !l.startsWith('--')).join('\n')));
      const rows = await db.select({ id: divisions.id, mode: divisions.bracketMode, decider: divisions.tieDecider, q: divisions.qualifiersCount }).from(divisions).orderBy(divisions.id);
      expect(rows).toEqual([
        { id: 'd1', mode: 'byes', decider: 'sets_diff', q: 3 },
        { id: 'd2', mode: 'byes', decider: 'sets_diff', q: 3 },
        { id: 'd3', mode: 'play_in', decider: 'sets_diff', q: 3 },
      ]);
    } finally {
      await cleanup();
    }
  });
});
