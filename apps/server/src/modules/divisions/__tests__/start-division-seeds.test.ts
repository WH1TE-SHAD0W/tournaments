import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { eq } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import { tournaments } from '../../tournament/schema.js';
import { players } from '../../registration/schema.js';
import { auditEntries } from '../../audit/schema.js';
import { divisions } from '../schema.js';
import { groups, groupMemberships } from '../group-schema.js';
import { createDivisionsRoutes } from '../routes.js';
import { createDivisionsService } from '../service.js';

type Db = Awaited<ReturnType<typeof createTestDatabase>>['db'];

async function setup(db: Db, playerCount = 12, opts: { second?: boolean } = {}) {
  if (!opts.second) await db.insert(tournaments).values({
    id: 'current',
    name: 'Slovenský pohár 2026',
    date: '2026-12-29',
    venue: 'Bratislava',
    status: 'Running',
    refereePinHash: 'dummyhash',
  });
  const app = registerErrorHandlers(new Hono().route('/api/divisions', createDivisionsRoutes(db)));
  const service = createDivisionsService();
  const divId = randomUUID();
  await service.createDivision(db, {
    id: divId,
    tournamentId: 'current',
    name: opts.second ? 'Muži 36–65' : 'Muži 18–35',
    minAge: opts.second ? 36 : 18,
    maxAge: opts.second ? 65 : 35,
    sexRule: 'male',
    groupSize: 4,
    qualifiersCount: 2,
    bracketMode: 'byes',
    tieDecider: 'head_to_head',
    bestOfOverrides: '{}',
    stage: 'pool',
  });
  const ids: string[] = [];
  for (let i = 1; i <= playerCount; i++) {
    const id = randomUUID();
    ids.push(id);
    await db.insert(players).values({
      tournamentId: 'current',
      id,
      name: `Hráč ${i}`,
      age: (opts.second ? 40 : 20) + (i % 10),
      sex: 'M',
      status: 'active',
      source: 'admin',
      divisionId: divId,
      personalTokenHash: `token-seed-${divId}-${i}`, arrivedAt: new Date(),
    });
  }
  let n = 0;
  const post = (path: string, body: unknown) =>
    app.request(`/api/divisions/${divId}/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-request-id': `req-seeds-${divId}-${++n}` },
      body: JSON.stringify(body),
    });
  return { app, divId, ids, post };
}

async function placesOf(db: Db, divId: string) {
  const rows = await db
    .select({ playerId: groupMemberships.playerId, position: groupMemberships.position, pinned: groupMemberships.pinned, name: groups.name })
    .from(groupMemberships)
    .innerJoin(groups, eq(groupMemberships.groupId, groups.id))
    .where(eq(groups.divisionId, divId));
  return new Map(rows.map((r) => [r.playerId, r]));
}

describe('DIV-011: seeds picked when a division starts', () => {
  it('DIV-011 AC3, AC7 & RUL-006 AC5: seeds are spread in snake order and take the first Berger positions', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { divId, ids, post } = await setup(db);
      const seeds = [ids[4], ids[1], ids[8], ids[10], ids[0]];
      const res = await post('start', { seed: 7, seedPlayerIds: seeds });
      expect(res.status).toBe(200);
      const places = await placesOf(db, divId);
      expect(places.size).toBe(12);
      expect(seeds.map((id) => places.get(id)?.name)).toEqual(['Skupina A', 'Skupina B', 'Skupina C', 'Skupina C', 'Skupina B']);
      expect(seeds.map((id) => places.get(id)?.position)).toEqual([1, 1, 1, 2, 2]);
      const [div] = await db.select().from(divisions).where(eq(divisions.id, divId));
      expect(div.stage).toBe('started');
    } finally {
      await cleanup();
    }
  });

  it('DIV-011 AC1 & AC2: picking no seeds starts the division as before; only picked players are pinned as seeds', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { divId, ids, post } = await setup(db);
      const res = await post('start', { seed: 7 });
      expect(res.status).toBe(200);
      const places = await placesOf(db, divId);
      expect(places.size).toBe(12);
      expect([...places.values()].every((p) => !p.pinned)).toBe(true);
      const audit = (await db.select().from(auditEntries)).find((a) => a.what === 'division.start');
      expect(JSON.stringify(audit?.after ?? {})).not.toContain('seedPlayerIds');

      const second = await setup(db, ids.length, { second: true });
      const res2 = await second.post('start', { seed: 7, seedPlayerIds: [second.ids[3]] });
      expect(res2.status).toBe(200);
      const places2 = await placesOf(db, second.divId);
      expect([...places2.entries()].filter(([, p]) => p.pinned).map(([id]) => id)).toEqual([second.ids[3]]);
    } finally {
      await cleanup();
    }
  });

  it('DIV-011 AC4: a pre-assigned, pinned, duplicate or foreign seed is refused with VALIDATION_ERROR on seeds', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { divId, ids, post } = await setup(db);
      expect((await post('place-player', { playerId: ids[0], groupNumber: 1 })).status).toBe(200);
      expect((await post('place-player', { playerId: ids[1], groupNumber: 2 })).status).toBe(200);
      expect((await post('pin-player', { playerId: ids[1], pinned: true })).status).toBe(200);
      for (const seedPlayerIds of [[ids[0]], [ids[2], ids[1]], [ids[2], ids[2]], [randomUUID()]]) {
        const res = await post('start', { seedPlayerIds });
        expect(res.status).toBe(400);
        expect(await res.json()).toEqual({ code: 'VALIDATION_ERROR', field: 'seeds' });
      }
      const [div] = await db.select().from(divisions).where(eq(divisions.id, divId));
      expect(div.stage).toBe('pool');
      expect((await db.select().from(auditEntries)).some((a) => a.what === 'division.start')).toBe(false);
    } finally {
      await cleanup();
    }
  });

  it('DIV-011 AC5: the seed order goes to the start audit entry, not to the division', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { divId, ids, post } = await setup(db);
      const seeds = [ids[6], ids[2]];
      expect((await post('start', { seedPlayerIds: seeds })).status).toBe(200);
      const audit = (await db.select().from(auditEntries)).find((a) => a.what === 'division.start');
      const after = (typeof audit?.after === 'string' ? JSON.parse(audit.after) : audit?.after) as Record<string, unknown>;
      expect(after.seedPlayerIds).toEqual(seeds);
      const [div] = await db.select().from(divisions).where(eq(divisions.id, divId));
      expect(JSON.stringify(div)).not.toContain(ids[6]);
    } finally {
      await cleanup();
    }
  });

  it('DIV-011 AC6: a later re-shuffle keeps the seeded players in their groups', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { divId, ids, post } = await setup(db);
      const seeds = [ids[0], ids[1], ids[2], ids[3]];
      expect((await post('start', { seed: 1, seedPlayerIds: seeds })).status).toBe(200);
      const before = await placesOf(db, divId);
      for (const seed of [2, 3, 4]) {
        expect((await post('draw', { seed, seedPlayerIds: [ids[5]] })).status).toBe(200);
        const after = await placesOf(db, divId);
        for (const id of seeds) expect(after.get(id)?.name).toBe(before.get(id)?.name);
        // A re-shuffle takes no new seeds.
        expect(after.get(ids[5])?.pinned).toBe(false);
      }
    } finally {
      await cleanup();
    }
  });

  it('DIV-011 AC1: seeds picked for a division that was already drawn still take effect at the start', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { divId, ids, post } = await setup(db);
      expect((await post('draw', { seed: 5 })).status).toBe(200);
      const seeds = [ids[11], ids[10], ids[9]];
      expect((await post('start', { seed: 6, seedPlayerIds: seeds })).status).toBe(200);
      const places = await placesOf(db, divId);
      expect(seeds.map((id) => places.get(id)?.name)).toEqual(['Skupina A', 'Skupina B', 'Skupina C']);
      expect(places.size).toBe(12);
    } finally {
      await cleanup();
    }
  });

  it('DIV-011 AC4: a player of another division, a withdrawn player or a member of a pinned group cannot be a seed', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { divId, ids, post } = await setup(db);
      const other = await setup(db, 4, { second: true });
      await db.update(players).set({ status: 'withdrawn' }).where(eq(players.id, ids[11]));
      expect((await post('place-player', { playerId: ids[0], groupNumber: 1 })).status).toBe(200);
      const [groupA] = await db.select().from(groups).where(eq(groups.divisionId, divId));
      expect((await post('pin-group', { groupId: groupA.id, pinned: true })).status).toBe(200);
      for (const seedPlayerIds of [[other.ids[0]], [ids[11]], [ids[0]]]) {
        const res = await post('start', { seedPlayerIds });
        expect(res.status).toBe(400);
        expect(await res.json()).toEqual({ code: 'VALIDATION_ERROR', field: 'seeds' });
      }
    } finally {
      await cleanup();
    }
  });

  it('DIV-011 AC7 & RUL-006 AC5: a seeded start keeps a pre-assigned player in place, after the seed in its group', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { divId, ids, post } = await setup(db);
      expect((await post('place-player', { playerId: ids[0], groupNumber: 1 })).status).toBe(200);
      expect((await post('place-player', { playerId: ids[1], groupNumber: 2 })).status).toBe(200);
      expect((await post('pin-player', { playerId: ids[1], pinned: true })).status).toBe(200);
      expect((await post('start', { seed: 9, seedPlayerIds: [ids[5], ids[6]] })).status).toBe(200);
      const places = await placesOf(db, divId);
      expect(places.get(ids[0])?.name).toBe('Skupina A');
      expect(places.get(ids[1])?.name).toBe('Skupina B');
      expect(places.get(ids[5])).toMatchObject({ name: 'Skupina A', position: 1 });
      expect(places.get(ids[6])).toMatchObject({ name: 'Skupina B', position: 1 });
      expect(places.get(ids[0])?.position).toBe(2);
      expect(places.get(ids[1])?.position).toBe(2);
    } finally {
      await cleanup();
    }
  });
});
