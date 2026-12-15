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

      const kids = divs.find((d) => d.name === 'kids');
      expect(kids).toBeDefined();
      expect(kids?.minAge).toBe(0);
      expect(kids?.maxAge).toBe(17);
      expect(kids?.sexRule).toBe('any');

      const men1 = divs.find((d) => d.name === 'men 18–35');
      expect(men1).toBeDefined();
      expect(men1?.minAge).toBe(18);
      expect(men1?.maxAge).toBe(35);
      expect(men1?.sexRule).toBe('male');

      const men2 = divs.find((d) => d.name === 'men 36–65');
      expect(men2).toBeDefined();
      expect(men2?.minAge).toBe(36);
      expect(men2?.maxAge).toBe(65);
      expect(men2?.sexRule).toBe('male');

      const men3 = divs.find((d) => d.name === 'men 65+');
      expect(men3).toBeDefined();
      expect(men3?.minAge).toBe(66);
      expect(men3?.maxAge).toBe(120);
      expect(men3?.sexRule).toBe('male');

      const women = divs.find((d) => d.name === 'women');
      expect(women).toBeDefined();
      expect(women?.minAge).toBe(18);
      expect(women?.maxAge).toBe(120);
      expect(women?.sexRule).toBe('female');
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
        bracketMode: 'single_elimination',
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
