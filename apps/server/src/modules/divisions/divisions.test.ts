import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../lib/test-db.js';
import { divisions } from './schema.js';
import { tournaments } from '../tournament/schema.js';
import { eq } from 'drizzle-orm';

describe('Division Table & Rules (DIV-001, DIV-004)', () => {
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
