import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { tournaments } from '../../tournament/schema.js';
import { divisions } from '../../divisions/schema.js';

// DSH-007 item 4 (#1318): the public standings rank each division in the divisions screen's order (DIV-001 item 9:
// lower age, then any sex before men before women, then name), so the TV pages the standings in that order. The rank
// is a number only: no age range or sex rule reaches the public answer.
describe('DSH-007 AC4 (#1318): public standings carry the divisions screen order', () => {
  it('DSH-007 AC4: `order` follows lower age, then sex rule, then name, and the list itself is in that order (DIV-015 AC8)', async () => {
    const t = await createTestDatabase();
    try {
      await t.db.insert(tournaments).values({
        id: 'current', name: 'Rally', date: '2026-12-29', venue: 'Bratislava', status: 'Running',
        registrationKeyHash: 'h', refereePinHash: 'h', pinVersion: 1,
      });
      await t.db.insert(divisions).values([
        { id: 'd-zeny', tournamentId: 'current', name: 'Ženy', minAge: 0, maxAge: 120, sexRule: 'female', stage: 'group_stage' },
        { id: 'd-m65', tournamentId: 'current', name: 'Muži 65+', minAge: 65, maxAge: 120, sexRule: 'male', stage: 'group_stage' },
        { id: 'd-deti', tournamentId: 'current', name: 'Deti', minAge: 0, maxAge: 17, sexRule: 'any', stage: 'group_stage' },
        { id: 'd-m18', tournamentId: 'current', name: 'Muži 18–35', minAge: 18, maxAge: 35, sexRule: 'male', stage: 'group_stage' },
      ]);
      const res = await createApp({ db: t.db }).request('/api/public/standings');
      expect(res.status).toBe(200);
      const body = (await res.json()) as { divisions: Array<Record<string, unknown>> };
      // DIV-015 item 8 (#1672): the answer itself is in the divisions screen's order, as `order` says.
      expect(body.divisions.map((d) => d.id)).toEqual(['d-deti', 'd-zeny', 'd-m18', 'd-m65']);
      const byOrder = [...body.divisions].sort((a, b) => (a.order as number) - (b.order as number)).map((d) => d.id);
      expect(byOrder).toEqual(['d-deti', 'd-zeny', 'd-m18', 'd-m65']);
      expect(body.divisions.map((d) => d.order).sort()).toEqual([0, 1, 2, 3]);
      // PRV-001: a rank only, never the age range or the sex rule.
      for (const d of body.divisions) {
        expect(d).not.toHaveProperty('minAge');
        expect(d).not.toHaveProperty('maxAge');
        expect(d).not.toHaveProperty('sexRule');
      }
    } finally {
      await t.cleanup();
    }
  });

  it('DSH-007 AC4: one division asked for keeps its place among all divisions', async () => {
    const t = await createTestDatabase();
    try {
      await t.db.insert(tournaments).values({
        id: 'current', name: 'Rally', date: '2026-12-29', venue: 'Bratislava', status: 'Running',
        registrationKeyHash: 'h', refereePinHash: 'h', pinVersion: 1,
      });
      await t.db.insert(divisions).values([
        { id: 'd-deti', tournamentId: 'current', name: 'Deti', minAge: 0, maxAge: 17, sexRule: 'any', stage: 'group_stage' },
        { id: 'd-m18', tournamentId: 'current', name: 'Muži 18–35', minAge: 18, maxAge: 35, sexRule: 'male', stage: 'group_stage' },
      ]);
      const res = await createApp({ db: t.db }).request('/api/public/standings?divisionId=d-m18');
      const body = (await res.json()) as { divisions: Array<{ id: string; order: number }> };
      expect(body.divisions).toHaveLength(1);
      expect(body.divisions[0]).toMatchObject({ id: 'd-m18', order: 1 });
    } finally {
      await t.cleanup();
    }
  });
});
