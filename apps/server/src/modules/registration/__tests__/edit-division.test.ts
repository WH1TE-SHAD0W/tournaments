import { describe, it, expect } from 'vitest';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { createTestDatabase } from '../../../lib/test-db.js';
import { addClassicDivisions } from '../../../lib/classic-divisions.test-util.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import { getOrCreateTournament } from '../../tournament/service.js';
import { divisions } from '../../divisions/schema.js';
import { groups, groupMemberships } from '../../divisions/group-schema.js';
import { matches } from '../../scoring/schema.js';
import { createRegistrationRoutes } from '../routes.js';
import { players } from '../schema.js';
import { addPlayerByHand, editPlayer } from '../service.js';

describe('DIV-003 AC2 & ADM-003: an edit cannot move a player', () => {
  it('DIV-003 AC2: a different divisionId is refused (400, field divisionId) for a player in a locked group, in an open group and without a place; the same one is accepted', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await addClassicDivisions(db, (await getOrCreateTournament(db)).id);
      const [home, away] = await db.select().from(divisions).limit(2);
      const mk = async (name: string) => (await addPlayerByHand(db, { name, age: 30, sex: 'M' })).player.id;
      const locked = await mk('Peter Malý');
      const lockedOpp = await mk('Ján Varga');
      const open = await mk('Eva Kráľová');
      const free = await mk('Lucia Szabová');
      for (const id of [locked, lockedOpp, open]) await db.update(players).set({ divisionId: home.id }).where(eq(players.id, id));
      await db.insert(groups).values([
        { id: 'gl', divisionId: home.id, name: 'A', locked: true },
        { id: 'go', divisionId: home.id, name: 'B', locked: false },
      ]);
      await db.insert(groupMemberships).values([
        { id: 'ml1', groupId: 'gl', playerId: locked, position: 1 },
        { id: 'ml2', groupId: 'gl', playerId: lockedOpp, position: 2 },
        { id: 'mo1', groupId: 'go', playerId: open, position: 1 },
      ]);
      await db.insert(matches).values({ id: 'lm', divisionId: home.id, groupId: 'gl', stage: 'group', round: 1, playerAId: locked, playerBId: lockedOpp, status: 'scheduled' });

      for (const [id, target] of [[locked, away.id], [open, away.id], [free, away.id], [open, null]] as const) {
        await expect(editPlayer(db, id, { divisionId: target })).rejects.toMatchObject({ status: 400, code: 'VALIDATION_ERROR', field: 'divisionId' });
      }
      // nothing moved: divisions, places and the match are as before
      const rows = await db.select().from(players);
      expect(rows.find((p) => p.id === locked)?.divisionId).toBe(home.id);
      expect(rows.find((p) => p.id === open)?.divisionId).toBe(home.id);
      expect(rows.find((p) => p.id === free)?.divisionId).toBeNull();
      expect((await db.select().from(groupMemberships)).map((m) => m.playerId).sort()).toEqual([locked, lockedOpp, open].sort());
      expect((await db.select().from(matches))[0]).toMatchObject({ playerAId: locked, playerBId: lockedOpp, groupId: 'gl' });

      // the same value, or none, still edits (a form sends the whole record back)
      expect(await editPlayer(db, locked, { divisionId: home.id, name: 'Peter Malý ml.' })).toMatchObject({ name: 'Peter Malý ml.' });
      expect(await editPlayer(db, free, { divisionId: null, name: 'Lucia Szabová ml.' })).toMatchObject({ name: 'Lucia Szabová ml.' });

      // over HTTP: the same answer with the field named
      const app = registerErrorHandlers(new Hono().route('/api/admin/players', createRegistrationRoutes(db)));
      const res = await app.request(`/api/admin/players/${locked}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-edit-div' },
        body: JSON.stringify({ divisionId: away.id }),
      });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ code: 'VALIDATION_ERROR', field: 'divisionId' });
    } finally {
      await cleanup();
    }
  });
});
