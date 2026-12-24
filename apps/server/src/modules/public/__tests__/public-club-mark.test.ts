import { describe, it, expect } from 'vitest';
import { eq } from 'drizzle-orm';
import { createApp } from '../../../app.js';
import { players } from '../../registration/schema.js';
import { addGroup, addPlayers, seedBase, symmetricGroup, withApp } from '../../playoffs/helpers.test-util.js';

describe('DSH-004 AC3 / PRV-001 AC5: public standings carry only the "mimo postupu" mark', () => {
  it('DSH-004 AC3: the club player keeps their place with ineligible: true and is not a qualifier; PRV-001 AC5: no club flag is public', async () => {
    await withApp(async ({ db }) => {
      await seedBase(db, { mode: 'per_group', count: 1 });
      const p = await addPlayers(db, ['a1', 'a2', 'a3']);
      await symmetricGroup(db, 'ga', [p.a1!, p.a2!, p.a3!]);
      // A second (empty) group: a division of one group this small has no bracket and so no cut line (DIV-005 item 5).
      await addGroup(db, 'gb', []);
      await db.update(players).set({ clubPlayer: true }).where(eq(players.id, p.a1!));
      const res = await createApp({ db }).request('/api/public/standings');
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(text).not.toMatch(/club/i);
      const body = JSON.parse(text);
      const division = body.divisions.find((d: { id: string }) => d.id === 'd1');
      const rows = division.groups[0].standings as Array<{ playerId: string; position: number; ineligible: boolean }>;
      expect(rows[0]).toMatchObject({ playerId: p.a1, position: 1, ineligible: true });
      expect(rows.filter((r) => r.ineligible)).toHaveLength(1);
      const qualified = JSON.stringify(division.qualifiers);
      expect(qualified).not.toContain(p.a1!);
      expect(qualified).toContain(p.a2!);
    });
  });
});
