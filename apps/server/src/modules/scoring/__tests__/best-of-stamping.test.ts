import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { tournaments } from '../../tournament/schema.js';
import { divisions } from '../../divisions/schema.js';
import { matches } from '../schema.js';
import { createMatch, resolveMatchBestOf } from '../service.js';
import { eq } from 'drizzle-orm';

describe('DIV-010 AC3: Stamping match best-of upon creation and immutability on later settings changes', () => {
  it('DIV-010 AC3: should stamp each match with its best-of when created, and a later settings change does not alter already-created matches', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      // 1. Create tournament with initial group stage best-of 3
      const [t] = await db.insert(tournaments).values({
        id: 'current',
        name: 'Slovak Open 2026',
        date: '2026-12-29',
        venue: 'Bratislava',
        status: 'Draft',
        settings: JSON.stringify({
          matchFormats: {
            group: 3,
          },
        }),
        refereePinHash: 'dummyhash',
      }).returning();

      // 2. Create division
      const [div] = await db.insert(divisions).values({
        id: 'div-test',
        tournamentId: t.id,
        name: 'Men Singles',
        bestOfOverrides: JSON.stringify({}),
      }).returning();

      // 3. Resolve and create first match (should be best of 3)
      const bestOfInitial = await resolveMatchBestOf(db, div.id, 'group', 1);
      expect(bestOfInitial).toBe(3);

      const match1 = await createMatch(db, {
        id: 'match-1',
        divisionId: div.id,
        stage: 'group',
        round: 1,
        status: 'scheduled',
      });
      expect(match1.bestOf).toBe(3);

      // 4. Later change tournament settings and division overrides to best of 7
      await db.update(tournaments)
        .set({
          settings: JSON.stringify({
            matchFormats: {
              group: 7,
            },
          }),
        })
        .where(eq(tournaments.id, t.id));

      await db.update(divisions)
        .set({
          bestOfOverrides: JSON.stringify({
            group: 7,
          }),
        })
        .where(eq(divisions.id, div.id));

      // 5. Verify existing already-created match1 still has bestOf = 3 (unchanged!)
      const [fetchedMatch1] = await db.select().from(matches).where(eq(matches.id, 'match-1'));
      expect(fetchedMatch1.bestOf).toBe(3);

      // 6. Create a new match2 after the settings change (should be best of 7)
      const match2 = await createMatch(db, {
        id: 'match-2',
        divisionId: div.id,
        stage: 'group',
        round: 1,
        status: 'scheduled',
      });
      expect(match2.bestOf).toBe(7);
    } finally {
      await cleanup();
    }
  });
});

// DIV-010 items 1 and 2 for playoff matches: the round number picks the value (0 = preliminary round, 1 = first round of
// the bracket), a division's own round value wins, and a stage-wide `playoff` value covers the rounds not set.
// The same cases are checked on the client (features/setup/__tests__/match-formats-model.test.ts).
const PLAYOFF_CASES: Array<{ name: string; settings: Record<string, unknown>; overrides: Record<string, unknown>; round: number; expected: number }> = [
  { name: 'preliminary round 0 takes its tournament value', settings: { matchFormats: { group: 3, playoffRounds: { '0': 5, '1': 5, '3': 7 } } }, overrides: {}, round: 0, expected: 5 },
  { name: 'first round 1 takes its tournament value', settings: { matchFormats: { group: 3, playoffRounds: { '0': 5, '1': 5, '3': 7 } } }, overrides: {}, round: 1, expected: 5 },
  { name: 'a later round 3 takes its tournament value', settings: { matchFormats: { group: 3, playoffRounds: { '0': 5, '1': 5, '3': 7 } } }, overrides: {}, round: 3, expected: 7 },
  { name: 'a round not set falls back to the default 3', settings: { matchFormats: { group: 3, playoffRounds: { '0': 5, '1': 5, '3': 7 } } }, overrides: {}, round: 2, expected: 3 },
  { name: 'a stage-wide tournament playoff value covers the round not set', settings: { matchFormats: { group: 3, playoff: 5, playoffRounds: { '3': 7 } } }, overrides: {}, round: 2, expected: 5 },
  { name: 'a division round value wins over the tournament round', settings: { matchFormats: { group: 3, playoffRounds: { '1': 5 } } }, overrides: { playoffRounds: { '1': 3 } }, round: 1, expected: 3 },
  { name: 'a division round value does not change the preliminary round', settings: { matchFormats: { group: 3, playoffRounds: { '0': 5, '1': 5 } } }, overrides: { playoffRounds: { '1': 3 } }, round: 0, expected: 5 },
  { name: 'a legacy division playoff value beats the tournament round it does not name', settings: { matchFormats: { group: 3, playoffRounds: { '0': 5, '1': 5 } } }, overrides: { playoff: 7, playoffRounds: { '1': 3 } }, round: 0, expected: 7 },
  { name: 'a legacy division playoff value does not beat the division round value', settings: { matchFormats: { group: 3 } }, overrides: { playoff: 7, playoffRounds: { '1': 3 } }, round: 1, expected: 3 },
];

describe('DIV-010 AC1/AC2: best-of of playoff matches by round, with division overrides', () => {
  it('DIV-010 AC1 AC2: each playoff round case resolves and stamps the expected best-of', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await db.insert(tournaments).values({
        id: 'current',
        name: 'Slovak Open 2026',
        date: '2026-12-29',
        venue: 'Bratislava',
        status: 'Draft',
        settings: '{}',
        refereePinHash: 'dummyhash',
      });
      for (const [index, probe] of PLAYOFF_CASES.entries()) {
        await db.update(tournaments).set({ settings: JSON.stringify(probe.settings) }).where(eq(tournaments.id, 'current'));
        const divisionId = `div-playoff-${index}`;
        await db.insert(divisions).values({
          id: divisionId,
          tournamentId: 'current',
          name: `Kategória ${index}`,
          bestOfOverrides: JSON.stringify(probe.overrides),
        });
        expect(await resolveMatchBestOf(db, divisionId, 'playoff', probe.round), probe.name).toBe(probe.expected);
        const created = await createMatch(db, {
          id: `match-playoff-${index}`,
          divisionId,
          stage: 'playoff',
          round: probe.round,
          status: 'scheduled',
        });
        expect(created.bestOf, probe.name).toBe(probe.expected);
      }
    } finally {
      await cleanup();
    }
  });
});
