import { describe, it, expect } from 'vitest';
import { auditEntries } from '../../audit/schema.js';
import { players } from '../../registration/schema.js';
import { withExports } from './fixture.js';

const ROUTES = ['placings.csv', 'results.pdf', 'diplomas.pdf'] as const;

describe('PLT-001: the division exports are reads, not mutations', () => {
  it('PLT-001: every export answers a plain GET without a request id, writes no audit entry and changes no player', async () => {
    await withExports(async ({ db, get }) => {
      const before = await db.select().from(players);
      for (const route of ROUTES) {
        const res = await get(`d-m/${route}`);
        expect(res.status).toBe(200);
        // Twice, to show a repeat is the same read, not a replayed mutation.
        expect((await get(`d-m/${route}`)).status).toBe(200);
      }
      expect(await db.select().from(auditEntries)).toEqual([]);
      expect(await db.select().from(players)).toEqual(before);
    });
  });

  it('PLT-001: a division id over 100 characters is refused with 400 VALIDATION_ERROR on the param, never echoed', async () => {
    await withExports(async ({ get }) => {
      const long = 'x'.repeat(101);
      for (const route of ROUTES) {
        const res = await get(`${long}/${route}`);
        expect(res.status).toBe(400);
        const body = await res.text();
        expect(JSON.parse(body)).toMatchObject({ field: 'divisionId' });
        expect(body).not.toContain(long);
      }
    });
  });
});
