import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { createTestDatabase } from '../../../lib/test-db.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import { tournaments } from '../../tournament/schema.js';
import { players } from '../../registration/schema.js';
import { createDivisionsRoutes } from '../routes.js';
import { createDivisionsService } from '../service.js';

describe('DIV-001 AC4 & DIV-002 AC5: overlapping divisions and players who fit two', () => {
  it('DIV-001 AC4: an overlapping age range of the same sex is saved; DIV-002 AC5: the suggestion takes the narrowest range and flags the player', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const tournamentId = 'current';
      await db.insert(tournaments).values({
        id: tournamentId,
        name: 'Slovenský pohár 2026',
        date: '2026-12-29',
        venue: 'Bratislava',
        status: 'Draft',
        refereePinHash: 'dummyhash',
      });
      await createDivisionsService().createDefaultDivisions(db, tournamentId);
      const app = registerErrorHandlers(new Hono().route('/api/divisions', createDivisionsRoutes(db)));

      // Free mode: Muži 18–35 widened to 18–40 now overlaps Muži 36–65 for ages 36 to 40.
      const patch = await app.request(`/api/divisions/${tournamentId}-men-18-35`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-overlap-1' },
        body: JSON.stringify({ maxAge: 40 }),
      });
      expect(patch.status).toBe(200);
      expect(((await patch.json()) as { maxAge: number }).maxAge).toBe(40);

      const inserted = await db
        .insert(players)
        .values([
          { tournamentId, name: 'Marek Horváth', age: 38, sex: 'male', status: 'active', source: 'admin', personalTokenHash: 'ov1', divisionId: null },
          { tournamentId, name: 'Tomáš Kováč', age: 30, sex: 'male', status: 'active', source: 'admin', personalTokenHash: 'ov2', divisionId: null },
          { tournamentId, name: 'Jozef Baláž', age: 50, sex: 'male', status: 'active', source: 'admin', personalTokenHash: 'ov3', divisionId: null },
        ])
        .returning({ id: players.id, name: players.name });
      const id = (name: string) => inserted.find((p) => p.name === name)!.id;

      const res = await app.request('/api/divisions/suggestion');
      expect(res.status).toBe(200);
      const data = (await res.json()) as {
        assignments: Array<{ playerId: string; divisionId: string }>;
        fitsTwo: string[];
      };
      const divisionOf = (playerId: string) => data.assignments.find((a) => a.playerId === playerId)?.divisionId;
      // 38 fits 18–40 (22 years) and 36–65 (29 years): the narrower 18–40 wins, flagged.
      expect(divisionOf(id('Marek Horváth'))).toBe(`${tournamentId}-men-18-35`);
      expect(divisionOf(id('Tomáš Kováč'))).toBe(`${tournamentId}-men-18-35`);
      expect(divisionOf(id('Jozef Baláž'))).toBe(`${tournamentId}-men-36-65`);
      expect(data.fitsTwo).toEqual([id('Marek Horváth')]);

      // DIV-002 AC2: nothing is assigned until the admin accepts.
      const rows = await db.select({ divisionId: players.divisionId }).from(players);
      expect(rows.every((r) => r.divisionId === null)).toBe(true);
    } finally {
      await cleanup();
    }
  });
});
