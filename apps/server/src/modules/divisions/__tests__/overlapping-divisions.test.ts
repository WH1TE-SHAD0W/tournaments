import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { createTestDatabase } from '../../../lib/test-db.js';
import { addClassicDivisions } from '../../../lib/classic-divisions.test-util.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import { tournaments } from '../../tournament/schema.js';
import { createDivisionsRoutes } from '../routes.js';

describe('DIV-001 AC4: overlapping divisions', () => {
  it('DIV-001 AC4: an overlapping age range of the same sex is saved and both ranges are kept', async () => {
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
      await addClassicDivisions(db, tournamentId);
      const app = registerErrorHandlers(new Hono().route('/api/divisions', createDivisionsRoutes(db)));

      // Free mode: Muži 18–35 widened to 18–40 now overlaps Muži 36–65 for ages 36 to 40.
      const patch = await app.request(`/api/divisions/${tournamentId}-men-18-35`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-overlap-1' },
        body: JSON.stringify({ maxAge: 40 }),
      });
      expect(patch.status).toBe(200);
      expect(((await patch.json()) as { maxAge: number }).maxAge).toBe(40);

      // Both ranges stay as saved: 36 to 40 now fits two divisions.
      const list = (await (await app.request('/api/divisions')).json()) as Array<{ id: string; minAge: number; maxAge: number }>;
      const range = (id: string) => list.find((d) => d.id === id);
      expect(range(`${tournamentId}-men-18-35`)).toMatchObject({ minAge: 18, maxAge: 40 });
      expect(range(`${tournamentId}-men-36-65`)).toMatchObject({ minAge: 36, maxAge: 65 });
    } finally {
      await cleanup();
    }
  });
});
