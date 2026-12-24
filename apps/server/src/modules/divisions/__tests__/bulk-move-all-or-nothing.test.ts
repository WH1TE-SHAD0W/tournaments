import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { createTestDatabase } from '../../../lib/test-db.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import type { Db } from '../../../lib/db.js';
import { tournaments } from '../../tournament/schema.js';
import { players } from '../../registration/schema.js';
import { tables } from '../../tables/schema.js';
import { auditEntries } from '../../audit/schema.js';
import { matches } from '../../scoring/schema.js';
import { divisions } from '../schema.js';
import { groups, groupMemberships } from '../group-schema.js';
import { createDivisionsService } from '../service.js';
import { createDivisionsRoutes } from '../routes.js';

const NAMES = ['Ján Novák', 'Peter Horváth', 'Martin Kováč', 'Jozef Varga', 'Michal Tóth', 'Tomáš Nagy', 'Lukáš Baláž', 'Marek Szabó'];

/** Two locked divisions with eight players each (groups of four), two tables; the same real server route as the app. */
async function setup() {
  const { db, cleanup } = await createTestDatabase();
  await db.insert(tournaments).values({ id: 'current', name: 'Slovenský pohár', date: '2026-12-29', venue: 'Bratislava', refereePinHash: 'dummy-hash' });
  await db.insert(tables).values([
    { id: 'tbl-1', tournamentId: 'current', label: 'Stôl 1', status: 'free' },
    { id: 'tbl-2', tournamentId: 'current', label: 'Stôl 2', status: 'free' },
  ]);
  const service = createDivisionsService();
  const ids: Record<string, string[]> = { 'div-a': [], 'div-b': [] };
  for (const div of ['div-a', 'div-b']) {
    await db.insert(divisions).values({ id: div, tournamentId: 'current', name: div, groupSize: 4 });
    for (let i = 0; i < 8; i++) {
      const id = randomUUID();
      ids[div].push(id);
      await db.insert(players).values({ tournamentId: 'current', id, name: NAMES[i], age: 25, sex: 'male', divisionId: div, status: 'active', source: 'admin', personalTokenHash: `hash-${id}`, arrivedAt: new Date() });
    }
    await service.runDivisionDraw(db, div, { seed: 1 });
    await service.lockDivisionGroupsAndGenerateFixtures(db, div);
  }
  const app = registerErrorHandlers(new Hono().route('/api/divisions', createDivisionsRoutes(db)));
  return { db, cleanup, app, ids };
}

/** Posts a bulk move with its own request id, as the screen does; returns the status and the JSON answer. */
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

async function groupOf(db: Db, playerId: string) {
  const [m] = await db.select().from(groupMemberships).where(eq(groupMemberships.playerId, playerId));
  return m?.groupId;
}

describe('DIV-003 AC2: a bulk move after the lock is one transaction', () => {
  it('DIV-003 AC2: when one selected player has a finished match, nobody moves and no audit entry is written', async () => {
    const { db, cleanup, app, ids } = await setup();
    try {
      const [group] = await db.select().from(groups).where(eq(groups.divisionId, 'div-a'));
      const [target] = await db.select().from(groups).where(eq(groups.divisionId, 'div-b'));
      const [playedId, freeId] = (await db.select().from(groupMemberships).where(eq(groupMemberships.groupId, group.id))).map((m) => m.playerId);
      const [played] = await db.select().from(matches).where(eq(matches.playerAId, playedId)).limit(1);
      await db.update(matches).set({ status: 'completed' }).where(eq(matches.id, played.id));
      const before = await db.select().from(auditEntries);

      const res = await postMove(app, { playerIds: [freeId, playedId], targetDivisionId: 'div-b', targetGroupId: target.id });

      expect(res).toEqual({ status: 409, json: { code: 'MATCH_LOCKED', field: 'playerId' } });
      expect(await divisionOf(db, freeId)).toBe('div-a');
      expect(await groupOf(db, freeId)).toBe(group.id);
      expect(await divisionOf(db, playedId)).toBe('div-a');
      expect((await db.select().from(auditEntries)).length).toBe(before.length);
      expect(ids['div-b']).toHaveLength(8);
    } finally {
      await cleanup();
    }
  });

  it('DIV-003 AC2: a locked target division without a target group is refused with 400 and nobody moves', async () => {
    const { db, cleanup, app, ids } = await setup();
    try {
      const res = await postMove(app, { playerIds: [ids['div-a'][0]], targetDivisionId: 'div-b' });
      expect(res).toEqual({ status: 400, json: { code: 'VALIDATION_ERROR', field: 'targetGroupId' } });
      expect(await divisionOf(db, ids['div-a'][0])).toBe('div-a');
    } finally {
      await cleanup();
    }
  });

  it('DIV-003 AC2: with a locked target group, every selected player moves into it and the answer counts them', async () => {
    const { db, cleanup, app, ids } = await setup();
    try {
      const [target] = await db.select().from(groups).where(eq(groups.divisionId, 'div-b'));
      const chosen = [ids['div-a'][0], ids['div-a'][1]];
      const res = await postMove(app, { playerIds: chosen, targetDivisionId: 'div-b', targetGroupId: target.id });
      expect(res.status).toBe(200);
      expect(res.json.movedCount).toBe(2);
      for (const id of chosen) {
        expect(await divisionOf(db, id)).toBe('div-b');
        expect(await groupOf(db, id)).toBe(target.id);
      }
    } finally {
      await cleanup();
    }
  });

  it('DIV-003 AC2: a selection with an unknown player is refused with 404 and nobody moves', async () => {
    const { db, cleanup, app, ids } = await setup();
    try {
      const res = await postMove(app, { playerIds: [ids['div-a'][0], randomUUID()], targetDivisionId: 'div-b' });
      expect(res).toEqual({ status: 404, json: { code: 'NOT_FOUND', field: 'playerIds' } });
      expect(await divisionOf(db, ids['div-a'][0])).toBe('div-a');
    } finally {
      await cleanup();
    }
  });
});
