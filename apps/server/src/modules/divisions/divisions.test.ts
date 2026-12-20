import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../lib/test-db.js';
import { divisions } from './schema.js';
import { tournaments } from '../tournament/schema.js';
import { getOrCreateTournament } from '../tournament/service.js';
import { eq } from 'drizzle-orm';

describe('Division Table & Rules (DIV-001, DIV-004)', () => {
  it('DIV-001 AC1: a new tournament starts with phase 1 holding one division, Deti 0–18, any sex', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const tourn = await getOrCreateTournament(db);
      expect(tourn).toBeDefined();

      const divs = await db.select().from(divisions).where(eq(divisions.tournamentId, tourn.id));
      expect(divs).toHaveLength(1);
      expect(divs[0]).toMatchObject({ id: `${tourn.id}-kids`, name: 'Deti', minAge: 0, maxAge: 18, sexRule: 'any', stage: 'pool', phase: 1 });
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
