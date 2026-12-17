import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../lib/test-db.js';
import { divisions } from './schema.js';
import { tournaments } from '../tournament/schema.js';
import { getOrCreateTournament } from '../tournament/service.js';
import { eq } from 'drizzle-orm';

describe('Division Table & Rules (DIV-001, DIV-004)', () => {
  it('DIV-001 AC1: should create default divisions (kids under 18, men 18-35, men 36-65, men 65+, women 18+) automatically upon new tournament creation', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const tourn = await getOrCreateTournament(db);
      expect(tourn).toBeDefined();

      const divs = await db.select().from(divisions).where(eq(divisions.tournamentId, tourn.id));
      expect(divs).toHaveLength(5);

      // The five default divisions, Slovak names (I18N-001) with the ids, age ranges and sex rules of DIV-001.
      const expected = [
        { id: `${tourn.id}-kids`, name: 'Deti', minAge: 0, maxAge: 17, sexRule: 'any' },
        { id: `${tourn.id}-men-18-35`, name: 'Muži 18–35', minAge: 18, maxAge: 35, sexRule: 'male' },
        { id: `${tourn.id}-men-36-65`, name: 'Muži 36–65', minAge: 36, maxAge: 65, sexRule: 'male' },
        { id: `${tourn.id}-men-65plus`, name: 'Muži 65+', minAge: 66, maxAge: 120, sexRule: 'male' },
        { id: `${tourn.id}-women`, name: 'Ženy', minAge: 18, maxAge: 120, sexRule: 'female' },
      ];
      const byId = new Map(divs.map((d) => [d.id, d]));
      for (const want of expected) {
        expect(byId.get(want.id), `division ${want.id}`).toMatchObject({
          name: want.name,
          minAge: want.minAge,
          maxAge: want.maxAge,
          sexRule: want.sexRule,
        });
      }
      expect(divs.map((d) => d.name).sort()).toEqual(expected.map((e) => e.name).sort());
    } finally {
      await cleanup();
    }
  });

  it('DIV-001 & DIV-004: should insert and query division with stage, rules, and start time', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const tournamentId = `test-tourn-${Date.now()}`;
      await db.insert(tournaments).values({
        id: tournamentId,
        name: 'Slovak Open 2026',
        date: '2026-12-29',
        venue: 'Bratislava',
        status: 'Draft',
        refereePinHash: 'dummyhash',
        pinVersion: 1,
      });

      const divisionId = `div-men-${Date.now()}`;
      const startTime = new Date();

      await db.insert(divisions).values({
        id: divisionId,
        tournamentId,
        name: 'Men 18–35',
        minAge: 18,
        maxAge: 35,
        sexRule: 'male',
        groupSize: 4,
        groupCount: 2,
        qualifiersCount: 2,
        bracketMode: 'byes',
        tieDecider: 'head_to_head',
        bestOfOverrides: JSON.stringify({ group: 3, playoff: 5 }),
        stage: 'started',
        startTime,
      });

      const [saved] = await db.select().from(divisions).where(eq(divisions.id, divisionId));
      expect(saved).toBeDefined();
      expect(saved.name).toBe('Men 18–35');
      expect(saved.minAge).toBe(18);
      expect(saved.maxAge).toBe(35);
      expect(saved.sexRule).toBe('male');
      expect(saved.stage).toBe('started');
      expect(saved.startTime).toBeDefined();
    } finally {
      await cleanup();
    }
  });
});
