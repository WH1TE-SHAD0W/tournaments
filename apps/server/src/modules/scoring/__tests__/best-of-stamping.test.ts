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

// DIV-010 items 4 and 5 for playoff matches: a round is placed in its row by its distance from the final (the
// bracket's number of main rounds minus the round; 0 is the preliminary round), the division's value wins, then the
// playoff-wide values saved before, and old per-round keys are read as in a 7-round bracket (DIV-010 Default).
// The same cases are checked on the client (features/setup/__tests__/match-formats-model.test.ts).
type PlayoffCase = { name: string; settings: Record<string, unknown>; overrides: Record<string, unknown>; round: number; mainRounds: number; expected: number };
const ROWS = { preliminary: 7, roundOf64: 5, roundOf16: 3, semiFinal: 5, final: 7 };
const PLAYOFF_CASES: PlayoffCase[] = [
  { name: 'the final of a 2-round bracket', settings: { matchFormats: { playoffRows: ROWS } }, overrides: {}, round: 2, mainRounds: 2, expected: 7 },
  { name: 'the first round of a 2-round bracket is the semi-final row', settings: { matchFormats: { playoffRows: ROWS } }, overrides: {}, round: 1, mainRounds: 2, expected: 5 },
  { name: 'round 1 of a 4-round bracket (round of 16) is the round-of-16 row', settings: { matchFormats: { playoffRows: ROWS } }, overrides: {}, round: 1, mainRounds: 4, expected: 3 },
  { name: 'round 2 of a 4-round bracket (quarter-final) is the semi-final row', settings: { matchFormats: { playoffRows: ROWS } }, overrides: {}, round: 2, mainRounds: 4, expected: 5 },
  { name: 'round 1 of a 7-round bracket (1/64) is the 1/32 and 1/64 row', settings: { matchFormats: { playoffRows: ROWS } }, overrides: {}, round: 1, mainRounds: 7, expected: 5 },
  { name: 'the preliminary round 0 is its own row whatever the size', settings: { matchFormats: { playoffRows: ROWS } }, overrides: {}, round: 0, mainRounds: 3, expected: 7 },
  { name: 'a row not set falls back to the default 3', settings: { matchFormats: { playoffRows: { final: 7 } } }, overrides: {}, round: 1, mainRounds: 3, expected: 3 },
  { name: 'a division row wins over the tournament row', settings: { matchFormats: { playoffRows: { final: 7 } } }, overrides: { playoffRows: { final: 5 } }, round: 3, mainRounds: 3, expected: 5 },
  { name: 'a division row does not change another row', settings: { matchFormats: { playoffRows: { semiFinal: 5 } } }, overrides: { playoffRows: { final: 7 } }, round: 2, mainRounds: 3, expected: 5 },
  { name: 'a tournament playoff-wide value saved before covers a row not set', settings: { matchFormats: { playoff: 5, playoffRows: { final: 7 } } }, overrides: {}, round: 1, mainRounds: 3, expected: 5 },
  { name: 'a division playoff-wide value saved before beats the tournament row', settings: { matchFormats: { playoffRows: { preliminary: 5 } } }, overrides: { playoff: 7 }, round: 0, mainRounds: 3, expected: 7 },
  { name: 'a division playoff-wide value does not beat the division row', settings: {}, overrides: { playoff: 7, playoffRows: { final: 3 } }, round: 3, mainRounds: 3, expected: 3 },
  { name: 'old round 7 is read under the final row', settings: { matchFormats: { playoffRounds: { '7': 7 } } }, overrides: {}, round: 3, mainRounds: 3, expected: 7 },
  { name: 'old rounds 5 and 6 differ: the one nearer the final (6) wins', settings: { matchFormats: { playoffRounds: { '5': 3, '6': 5 } } }, overrides: {}, round: 2, mainRounds: 3, expected: 5 },
  { name: 'old round 0 is read under the preliminary row', settings: { matchFormats: { playoffRounds: { '0': 5 } } }, overrides: {}, round: 0, mainRounds: 4, expected: 5 },
  { name: 'a row key wins over an old round of that row', settings: { matchFormats: { playoffRounds: { '7': 5 }, playoffRows: { final: 3 } } }, overrides: {}, round: 3, mainRounds: 3, expected: 3 },
  { name: 'an old division round is read under its row and beats the tournament row', settings: { matchFormats: { playoffRows: { final: 3 } } }, overrides: { playoffRounds: { '7': 7 } }, round: 4, mainRounds: 4, expected: 7 },
];

describe('DIV-010 items 4 and 5: best-of of playoff matches by row counted from the final', () => {
  it('DIV-010 AC4 AC5: each playoff case resolves to the expected best-of', async () => {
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
        expect(await resolveMatchBestOf(db, divisionId, 'playoff', probe.round, probe.mainRounds), probe.name).toBe(probe.expected);
      }
    } finally {
      await cleanup();
    }
  });

  it('DIV-010 AC3 AC4: createMatch without the bracket size places the round by the division\'s highest playoff round', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await db.insert(tournaments).values({
        id: 'current',
        name: 'Slovak Open 2026',
        date: '2026-12-29',
        venue: 'Bratislava',
        status: 'Draft',
        settings: JSON.stringify({ matchFormats: { playoffRows: { semiFinal: 5, final: 7 } } }),
        refereePinHash: 'dummyhash',
      });
      await db.insert(divisions).values({ id: 'div-c', tournamentId: 'current', name: 'Kategória C', bestOfOverrides: '{}' });
      const final = await createMatch(db, { id: 'm-final', divisionId: 'div-c', stage: 'playoff', round: 3, status: 'scheduled' });
      expect(final.bestOf).toBe(7); // the highest round so far: the final
      const quarter = await createMatch(db, { id: 'm-quarter', divisionId: 'div-c', stage: 'playoff', round: 1, status: 'scheduled' });
      expect(quarter.bestOf).toBe(5); // two rounds before the final: the semi-final row
    } finally {
      await cleanup();
    }
  });
});
