import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { createTestDatabase } from '../../../lib/test-db.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import type { Db } from '../../../lib/db.js';
import { tournaments } from '../../tournament/schema.js';
import { players } from '../../registration/schema.js';
import { divisions } from '../schema.js';
import { groupMemberships, groups } from '../group-schema.js';
import { createDivisionsService } from '../service.js';
import { createDivisionsRoutes } from '../routes.js';

const NAMES = ['Ján Novák', 'Peter Horváth', 'Martin Kováč', 'Jozef Varga', 'Michal Tóth', 'Tomáš Nagy'];

/**
 * Two divisions of six players each, both in `stage`. With `drawn`, their groups are generated but not locked
 * (the stage `started`); without it the divisions have no groups (stage `pool`).
 */
async function setup(stage: 'pool' | 'started') {
  const { db, cleanup } = await createTestDatabase();
  await db.insert(tournaments).values({ id: 'current', name: 'Slovenský pohár', date: '2026-12-29', venue: 'Bratislava', refereePinHash: 'dummy-hash' });
  const service = createDivisionsService();
  const ids: Record<string, string[]> = { 'div-a': [], 'div-b': [] };
  for (const div of ['div-a', 'div-b']) {
    await db.insert(divisions).values({ id: div, tournamentId: 'current', name: div, groupSize: 3 });
    for (let i = 0; i < NAMES.length; i++) {
      const id = randomUUID();
      ids[div].push(id);
      await db.insert(players).values({ tournamentId: 'current', id, name: NAMES[i], age: 25, sex: 'male', divisionId: div, status: 'active', source: 'admin', personalTokenHash: `hash-${id}`, arrivedAt: new Date() });
    }
    if (stage === 'started') {
      await service.runDivisionDraw(db, div, { seed: 1 });
      await db.update(divisions).set({ stage: 'started' }).where(eq(divisions.id, div));
    }
  }
  const app = registerErrorHandlers(new Hono().route('/api/divisions', createDivisionsRoutes(db)));
  return { db, cleanup, app, ids };
}

async function postMove(app: { request: (path: string, init?: RequestInit) => Response | Promise<Response> }, body: unknown) {
  const res = await app.request('/api/divisions/move-players', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-request-id': `req-${randomUUID()}` },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
}

async function divisionOf(db: Db, playerId: string) {
  const [p] = await db.select().from(players).where(eq(players.id, playerId));
  return p.divisionId;
}

/** The first group of a started division: a move into it names one (DIV-014 item 3). */
const groupIn = async (db: Db, divisionId: string) => (await db.select().from(groups).where(eq(groups.divisionId, divisionId)))[0]!.id;

describe('DIV-003 AC1: a bulk move is allowed until the groups lock', () => {
  it('DIV-003 AC1: a bulk move in stage pool moves every selected player', async () => {
    const { db, cleanup, app, ids } = await setup('pool');
    try {
      const chosen = [ids['div-a'][0], ids['div-a'][1]];
      const res = await postMove(app, { playerIds: chosen, targetDivisionId: 'div-b' });
      expect(res.status).toBe(200);
      expect(res.json.movedCount).toBe(2);
      for (const id of chosen) expect(await divisionOf(db, id)).toBe('div-b');
      expect(await divisionOf(db, ids['div-a'][2])).toBe('div-a');
    } finally {
      await cleanup();
    }
  });

  it('DIV-003 AC1: a bulk move out of a started division (groups generated, not locked) is allowed', async () => {
    const { db, cleanup, app, ids } = await setup('started');
    try {
      const chosen = [ids['div-a'][0], ids['div-a'][1]];
      const res = await postMove(app, { playerIds: chosen, targetDivisionId: 'div-b', targetGroupId: await groupIn(db, 'div-b') });
      expect(res.status).toBe(200);
      expect(res.json.movedCount).toBe(2);
      for (const id of chosen) {
        expect(await divisionOf(db, id)).toBe('div-b');
        // The players leave the groups of their old division.
        const memberships = await db
          .select({ groupId: groupMemberships.groupId })
          .from(groupMemberships)
          .where(eq(groupMemberships.playerId, id));
        const groupIds = (await db.select({ id: groups.id }).from(groups).where(eq(groups.divisionId, 'div-a'))).map((g) => g.id);
        expect(memberships.filter((m) => groupIds.includes(m.groupId))).toHaveLength(0);
      }
    } finally {
      await cleanup();
    }
  });

  it('DIV-003 AC1: a bulk move into a started division (groups generated, not locked) is allowed', async () => {
    const { db, cleanup, app, ids } = await setup('started');
    try {
      const chosen = [ids['div-b'][0], ids['div-b'][1]];
      const res = await postMove(app, { playerIds: chosen, targetDivisionId: 'div-a', targetGroupId: await groupIn(db, 'div-a') });
      expect(res.status).toBe(200);
      for (const id of chosen) expect(await divisionOf(db, id)).toBe('div-a');
    } finally {
      await cleanup();
    }
  });
});
