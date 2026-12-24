import { describe, it, expect } from 'vitest';
import { eq } from 'drizzle-orm';
import { createApp } from '../../../app.js';
import { players } from '../../registration/schema.js';
import { hashPersonalToken } from '../../registration/service.js';
import { addGroup, addPlayers, seedBase, symmetricGroup, withApp, type Db } from '../../playoffs/helpers.test-util.js';
import { publicPlayerPageSchema } from '../schemas.js';
import { expectPublicResponse } from './public-fields.js';

/**
 * ADM-019 items 5 and 6 (#1326): the player's own card carries the derived `ineligible` flag of DSH-006 item 4,
 * and the public cut line never lets a club player through (DSH-004 item 4). The mark itself and the word "klub"
 * stay admin-only (PRV-001 item 5).
 */

const TOKEN = 'test-token-not-real-club-0001';

/** Gives `id` the personal link token and, when asked, the club mark. */
async function linkPlayer(db: Db, id: string, clubPlayer: boolean) {
  await db.update(players).set({ personalTokenHash: hashPersonalToken(TOKEN), clubPlayer }).where(eq(players.id, id));
}

async function playerPage(db: Db) {
  const res = await createApp({ db }).request(`/api/player?token=${TOKEN}`);
  const text = await res.text();
  return { status: res.status, text, body: JSON.parse(text) };
}

describe('ADM-019 item 5 / DSH-006 item 4: the player card of a club player', () => {
  it('ADM-019 AC5: the marked player\'s own page carries ineligible: true, with no club field and no "klub" anywhere', async () => {
    await withApp(async ({ db }) => {
      await seedBase(db, { mode: 'per_group', count: 1 });
      const p = await addPlayers(db, ['a1', 'a2', 'a3']);
      await symmetricGroup(db, 'ga', [p.a1!, p.a2!, p.a3!]);
      await linkPlayer(db, p.a1!, true);
      const page = await playerPage(db);
      expect(page.status).toBe(200);
      expect(page.body.ineligible).toBe(true);
      expect(page.body.player.id).toBe(p.a1);
      // PRV-001 item 5: no club flag, no "klub", and the strict public schema accepts the body.
      expect(page.text).not.toMatch(/club/i);
      expect(page.text).not.toMatch(/klub/i);
      expect(JSON.stringify(page.body)).not.toContain('clubPlayer');
      expectPublicResponse(page.body, publicPlayerPageSchema);
    });
  });

  it('ADM-019 AC5: an unmarked player\'s page carries ineligible: false; the flag sits at the top level with the group position', async () => {
    await withApp(async ({ db }) => {
      await seedBase(db, { mode: 'per_group', count: 1 });
      const p = await addPlayers(db, ['a1', 'a2', 'a3']);
      await symmetricGroup(db, 'ga', [p.a1!, p.a2!, p.a3!]);
      await linkPlayer(db, p.a2!, false);
      const page = await playerPage(db);
      expect(page.body.ineligible).toBe(false);
      expect(page.body.group.position).toBe(2);
      expect(Object.keys(page.body)).toContain('ineligible');
      expectPublicResponse(page.body, publicPlayerPageSchema);
    });
  });
});

describe('ADM-019 item 6 / DSH-004 item 4: the public cut line is drawn under the last eligible qualifier', () => {
  it('ADM-019 AC6 / DSH-004 AC4: a club player ranked second in a group of two qualifying spots is not among qualifiers.qualified; the first and the third are', async () => {
    await withApp(async ({ db }) => {
      await seedBase(db, { mode: 'per_group', count: 2 });
      const p = await addPlayers(db, ['a1', 'a2', 'a3']);
      await symmetricGroup(db, 'ga', [p.a1!, p.a2!, p.a3!]);
      // A second (empty) group: a division of one group this small has no bracket and so no cut line (DIV-005 item 5).
      await addGroup(db, 'gb', []);
      await db.update(players).set({ clubPlayer: true }).where(eq(players.id, p.a2!));
      const res = await createApp({ db }).request('/api/public/standings');
      expect(res.status).toBe(200);
      const text = await res.text();
      const body = JSON.parse(text);
      const division = body.divisions.find((d: { id: string }) => d.id === 'd1');
      expect(division.qualifiers.qualified).toEqual([p.a1, p.a3]); // seed order: the group winner, then the third-placed player
      expect(division.qualifiers.qualified).not.toContain(p.a2);
      // The marked player keeps their rank above the line, with the derived mark only (DSH-004 item 3).
      const rows = division.groups[0].standings as Array<{ playerId: string; position: number; ineligible: boolean }>;
      expect(rows.map((r) => [r.position, r.ineligible])).toEqual([[1, false], [2, true], [3, false]]);
      // ADM-019 item 4 is admin-only: the "Preskočení" row never reaches a public answer (PRV-001 item 5).
      expect(text).not.toMatch(/skipped|klub|club/i);
    });
  });
});
