import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { createTestDatabase } from '../../../lib/test-db.js';
import { registerErrorHandlers, AppError } from '../../../lib/errors.js';
import type { Db } from '../../../lib/db.js';
import { tournaments } from '../../tournament/schema.js';
import { players } from '../../registration/schema.js';
import { withdrawPlayer } from '../../registration/service.js';
import { auditEntries } from '../../audit/schema.js';
import { matches } from '../../scoring/schema.js';
import { divisions } from '../schema.js';
import { groups, groupMemberships } from '../group-schema.js';
import { createDivisionsService } from '../service.js';
import { createDivisionsRoutes } from '../routes.js';

const NAMES = ['Ján Novák', 'Peter Horváth', 'Martin Kováč', 'Jozef Varga', 'Michal Tóth', 'Tomáš Nagy', 'Lukáš Baláž', 'Marek Szabó', 'Andrej Molnár', 'Filip Lukáč', 'Adam Kollár', 'Samuel Hudák'];

async function setup(playerCount: number, divisionIds: string[] = ['div-a']) {
  const { db, cleanup } = await createTestDatabase();
  await db.insert(tournaments).values({ id: 'current', name: 'Slovenský pohár', date: '2026-12-29', venue: 'Bratislava', refereePinHash: 'dummy-hash' });
  for (const id of divisionIds) await db.insert(divisions).values({ id, tournamentId: 'current', name: id, groupSize: 4 });
  const ids: string[] = [];
  for (let i = 0; i < playerCount; i++) ids.push(await addPlayer(db, i, divisionIds[0]));
  return { db, cleanup, ids, service: createDivisionsService() };
}

async function addPlayer(db: Db, i: number, divisionId: string) {
  const id = randomUUID();
  await db.insert(players).values({ tournamentId: 'current', id, name: NAMES[i % NAMES.length], age: 25, sex: 'male', divisionId, status: 'active', source: 'admin', personalTokenHash: `hash-${id}` });
  return id;
}

async function layout(db: Db, divisionId: string) {
  const gs = await db.select().from(groups).where(eq(groups.divisionId, divisionId));
  const ms = (await db.select().from(groupMemberships)).filter((m) => gs.some((g) => g.id === m.groupId));
  return { gs, ms, byPlayer: new Map(ms.map((m) => [m.playerId, m])), sizes: gs.map((g) => ms.filter((m) => m.groupId === g.id).length).sort((a, b) => b - a) };
}

async function failure(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    if (e instanceof AppError) return { status: e.status, code: e.code, field: e.field };
    throw e;
  }
  throw new Error('expected a refusal');
}

describe('DIV-006 AC2: drawn rule, start, lock and validation', () => {
  it('DIV-006 AC2: pinning every member of a drawn division does not undraw it, and unpinning keeps drawn places', async () => {
    const { db, cleanup, ids, service } = await setup(10);
    try {
      await service.runDivisionDraw(db, 'div-a', { seed: 1 });
      for (const id of ids) await service.setPlayerPin(db, 'div-a', { playerId: id, pinned: true });
      const closed = async () => ((await service.getDivisionSuggestion(db, 'current', { includeAssigned: true })).counts.find((c) => c.divisionId === 'div-a')?.count ?? 0) === 0;
      expect(await closed()).toBe(true);
      const res = await service.setPlayerPin(db, 'div-a', { playerId: ids[0], pinned: false });
      expect(res).toMatchObject({ pinned: false, preAssigned: false });
      expect(res.groupId).not.toBeNull();
      expect((await layout(db, 'div-a')).ms).toHaveLength(10);
      // Unpinning an already unpinned player changes nothing.
      expect((await service.setPlayerPin(db, 'div-a', { playerId: ids[0], pinned: false })).groupId).not.toBeNull();
      expect((await layout(db, 'div-a')).ms).toHaveLength(10);
      expect(await closed()).toBe(true);
    } finally {
      await cleanup();
    }
  });

  it('DIV-006 AC2: a really removed place answers and audits groupId null; a started division keeps placed players', async () => {
    const { db, cleanup, ids, service } = await setup(10);
    try {
      await service.placePlayerInGroup(db, 'div-a', { playerId: ids[0], groupNumber: 1 });
      const res = await service.setPlayerPin(db, 'div-a', { playerId: ids[0], pinned: false });
      expect(res.groupId).toBeNull();
      expect((await layout(db, 'div-a')).ms).toHaveLength(0);
      const entry = (await db.select().from(auditEntries)).find((a) => a.what === 'division.unpin_player')!;
      expect(entry.after).toMatchObject({ groupId: null, fixed: false, placed: false });
      expect(entry.playerId).toBe(ids[0]);

      await service.placePlayerInGroup(db, 'div-a', { playerId: ids[0], groupNumber: 1 });
      await db.update(divisions).set({ stage: 'started' }).where(eq(divisions.id, 'div-a'));
      expect((await service.setPlayerPin(db, 'div-a', { playerId: ids[0], pinned: false })).groupId).not.toBeNull();
      expect((await layout(db, 'div-a')).ms).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });

  it('DIV-006 AC2: a pinned group of two members is filled to its normal size', async () => {
    const { db, cleanup, ids, service } = await setup(10);
    try {
      await service.placePlayerInGroup(db, 'div-a', { playerId: ids[0], groupNumber: 1 });
      await service.placePlayerInGroup(db, 'div-a', { playerId: ids[1], groupNumber: 1 });
      const groupA = (await layout(db, 'div-a')).gs.find((g) => g.name === 'Skupina A')!;
      await service.setGroupPin(db, 'div-a', { groupId: groupA.id, pinned: true });
      await service.runDivisionDraw(db, 'div-a', { seed: 4 });
      const cur = await layout(db, 'div-a');
      expect(cur.ms.filter((m) => m.groupId === groupA.id)).toHaveLength(4);
      expect(cur.sizes).toEqual([4, 3, 3]);
    } finally {
      await cleanup();
    }
  });

  it('DIV-006 AC2: start keeps every group of a drawn division after withdrawals and returns the warning', async () => {
    const { db, cleanup, ids, service } = await setup(10);
    try {
      await service.runDivisionDraw(db, 'div-a', { seed: 1 });
      await withdrawPlayer(db, ids[0]);
      await withdrawPlayer(db, ids[1]);
      const before = await layout(db, 'div-a');
      const res = await service.startDivision(db, 'div-a', { seed: 9 });
      const after = await layout(db, 'div-a');
      expect(after.gs).toHaveLength(before.gs.length);
      expect(after.ms.map((m) => `${m.playerId}:${m.groupId}`).sort()).toEqual(before.ms.map((m) => `${m.playerId}:${m.groupId}`).sort());
      expect(res.unevenWarning).toBe('UNEVEN_GROUP_SIZES');
    } finally {
      await cleanup();
    }
  });

  it('DIV-006 AC2: start of an undrawn division with early placement and later growth uses the normal draw', async () => {
    const { db, cleanup, ids, service } = await setup(3);
    try {
      await service.placePlayerInGroup(db, 'div-a', { playerId: ids[0], groupNumber: 1 });
      expect((await layout(db, 'div-a')).gs).toHaveLength(1);
      for (let i = 3; i < 10; i++) await addPlayer(db, i, 'div-a');
      const res = await service.startDivision(db, 'div-a', { seed: 2 });
      const cur = await layout(db, 'div-a');
      expect(cur.gs).toHaveLength(3);
      expect(cur.sizes).toEqual([4, 3, 3]);
      expect(cur.byPlayer.get(ids[0])).toMatchObject({ preAssigned: true });
      expect(res.unevenWarning).toBeUndefined();
    } finally {
      await cleanup();
    }
  });

  it('DIV-008 AC2: a second group lock is refused and creates no fixtures again, one after the other and at the same time', async () => {
    const { db, cleanup, service } = await setup(10);
    try {
      await service.runDivisionDraw(db, 'div-a', { seed: 1 });
      const app = registerErrorHandlers(new Hono().route('/api/divisions', createDivisionsRoutes(db)));
      const lock = (rid: string) => app.request('/api/divisions/div-a/lock', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-request-id': rid }, body: '{}' });
      const first = await lock('lock-1');
      expect(first.status).toBe(200);
      const count = async () => (await db.select().from(matches)).length;
      const expected = await count();
      expect(expected).toBe(4 * 3 / 2 + 2 * (3 * 2 / 2));
      expect((await lock('lock-1')).status).toBe(200); // same request id: the first result, nothing new
      expect((await lock('lock-2')).status).toBe(409); // different request id: refused with a code
      expect(await count()).toBe(expected);
      expect(await failure(service.lockDivisionGroupsAndGenerateFixtures(db, 'div-a'))).toMatchObject({ status: 409, code: 'MATCH_LOCKED' });
    } finally {
      await cleanup();
    }

    const second = await setup(10);
    try {
      await second.service.runDivisionDraw(second.db, 'div-a', { seed: 1 });
      const app = registerErrorHandlers(new Hono().route('/api/divisions', createDivisionsRoutes(second.db)));
      const lock = (rid: string) => app.request('/api/divisions/div-a/lock', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-request-id': rid }, body: '{}' });
      const results = await Promise.allSettled([lock('c-1'), lock('c-2'), lock('c-3'), lock('c-3')]);
      const statuses = results.map((r) => (r.status === 'fulfilled' ? r.value.status : 0));
      expect(statuses.filter((s) => s === 200).length).toBeGreaterThanOrEqual(1);
      expect(statuses.every((s) => s === 200 || s === 409)).toBe(true);
      expect((await second.db.select().from(matches)).length).toBe(12);
    } finally {
      await second.cleanup();
    }
  });

  it('DIV-008 AC1: locking refuses a member who is no longer an active player of the division', async () => {
    const { db, cleanup, ids, service } = await setup(10);
    try {
      await service.startDivision(db, 'div-a', { seed: 1 });
      // A player who is inactive but still sits in a group (set directly: the withdrawal flow would take the place out).
      await db.update(players).set({ status: 'withdrawn' }).where(eq(players.id, ids[0]));
      expect(await failure(service.lockDivisionGroupsAndGenerateFixtures(db, 'div-a'))).toMatchObject({ status: 409, code: 'INVALID_STATE' });
      expect((await db.select().from(matches)).length).toBe(0);
      expect((await layout(db, 'div-a')).ms).toHaveLength(10);
    } finally {
      await cleanup();
    }

    const second = await setup(10);
    try {
      await second.service.runDivisionDraw(second.db, 'div-a', { seed: 1 });
      await second.service.splitDivision(second.db, {
        sourceDivisionId: 'div-a',
        newDivision: { id: 'div-n', tournamentId: 'current', name: 'div-n', minAge: 0, maxAge: 120, sexRule: 'any', groupSize: 4, qualifiersCount: 2, bracketMode: 'byes', tieDecider: 'head_to_head', bestOfOverrides: '{}' },
        playerIds: [second.ids[0]],
      });
      // DIV-003 AC1: the split takes the moved player out of div-a's group in the same transaction, so no member of
      // div-a is left who belongs to another division and the lock goes through.
      expect((await layout(second.db, 'div-a')).byPlayer.has(second.ids[0])).toBe(false);
      expect((await layout(second.db, 'div-a')).ms).toHaveLength(9);
      await second.service.lockDivisionGroupsAndGenerateFixtures(second.db, 'div-a');
      expect((await second.db.select().from(matches)).length).toBeGreaterThan(0);
    } finally {
      await second.cleanup();
    }
  });

  it('DIV-007 AC1: a swap of two players of different divisions is refused with 400', async () => {
    const { db, cleanup, ids, service } = await setup(8, ['div-a', 'div-b']);
    try {
      const b1 = await addPlayer(db, 8, 'div-b');
      const b2 = await addPlayer(db, 9, 'div-b');
      const b3 = await addPlayer(db, 10, 'div-b');
      await service.runDivisionDraw(db, 'div-a', { seed: 1 });
      await service.runDivisionDraw(db, 'div-b', { seed: 1 });
      expect(await failure(service.swapPlayers(db, { player1Id: ids[0], player2Id: b1 }))).toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });
      expect([b2, b3].length).toBe(2);
    } finally {
      await cleanup();
    }
  });

  it('DIV-004 AC1: the stage is not accepted on create or update, and group_stage needs locked groups', async () => {
    const { db, cleanup, service } = await setup(10);
    try {
      const app = registerErrorHandlers(new Hono().route('/api/divisions', createDivisionsRoutes(db)));
      const send = (method: string, path: string, rid: string, body: string, ct = 'application/json') =>
        app.request(`/api/divisions${path}`, { method, headers: { 'Content-Type': ct, 'x-request-id': rid }, body });

      const created = await send('POST', '', 'v-1', JSON.stringify({ id: 'div-x', name: 'x', stage: 'completed' }));
      expect(created.status).toBe(201);
      expect(((await created.json()) as { stage: string }).stage).toBe('pool');
      const patched = await send('PATCH', '/div-x', 'v-2', JSON.stringify({ name: 'y', stage: 'completed' }));
      expect(patched.status).toBe(200);
      expect(((await patched.json()) as { stage: string }).stage).toBe('pool');

      expect((await send('PATCH', '/div-a/stage', 'v-3', JSON.stringify({ stage: 'group_stage' }))).status).toBe(409);
      await service.runDivisionDraw(db, 'div-a', { seed: 1 });
      expect((await send('PATCH', '/div-a/stage', 'v-4', JSON.stringify({ stage: 'group_stage' }))).status).toBe(409);

      // Validation: uuid ids, groupCount of 1 or more, malformed JSON.
      expect((await send('POST', '/swap', 'v-5', JSON.stringify({ player1Id: 'x', player2Id: 'y' }))).status).toBe(400);
      expect((await send('POST', '/move', 'v-6', JSON.stringify({ playerId: 'x', targetGroupId: 'g' }))).status).toBe(400);
      expect((await send('PATCH', '/div-x', 'v-7', JSON.stringify({ groupCount: 0 }))).status).toBe(400);
      expect((await send('POST', '', 'v-8', JSON.stringify({ id: 'div-z', name: 'z', groupCount: 0 }))).status).toBe(400);
      expect((await send('PATCH', '/div-x', 'v-9', '{')).status).toBe(400);
      expect((await send('POST', '', 'v-10', '{')).status).toBe(400);
    } finally {
      await cleanup();
    }
  });

  it('DIV-006 AC2: players placed by hand alone keep the division open, and unpinning one removes the place', async () => {
    const { db, cleanup, ids, service } = await setup(2);
    try {
      await service.placePlayerInGroup(db, 'div-a', { playerId: ids[0], groupNumber: 1 });
      await service.placePlayerInGroup(db, 'div-a', { playerId: ids[1], groupNumber: 1 });
      const open = async () => (await service.getDivisionSuggestion(db, 'current', { includeAssigned: true })).counts.find((c) => c.divisionId === 'div-a')?.count ?? 0;
      expect(await open()).toBe(2);
      const res = await service.setPlayerPin(db, 'div-a', { playerId: ids[0], pinned: false });
      expect(res.groupId).toBeNull();
      expect((await layout(db, 'div-a')).ms).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });

  it('DIV-006 AC2: a drawn division with everyone pinned plus one late player stays closed, and unpinning keeps the place', async () => {
    const { db, cleanup, ids, service } = await setup(10);
    try {
      await service.runDivisionDraw(db, 'div-a', { seed: 1 });
      for (const id of ids) await service.setPlayerPin(db, 'div-a', { playerId: id, pinned: true });
      await addPlayer(db, 10, 'div-a');
      const counts = (await service.getDivisionSuggestion(db, 'current', { includeAssigned: true })).counts;
      expect(counts.find((c) => c.divisionId === 'div-a')?.count ?? 0).toBe(0);
      expect((await service.setPlayerPin(db, 'div-a', { playerId: ids[0], pinned: false })).groupId).not.toBeNull();
      expect((await layout(db, 'div-a')).ms).toHaveLength(10);
    } finally {
      await cleanup();
    }
  });

  it('DIV-009 AC1: a withdrawal after the start but before the lock takes the place out, so the lock goes through', async () => {
    const { db, cleanup, ids, service } = await setup(10);
    try {
      await service.startDivision(db, 'div-a', { seed: 1 });
      await withdrawPlayer(db, ids[0]);
      expect((await layout(db, 'div-a')).byPlayer.has(ids[0])).toBe(false);
      const res = await service.lockDivisionGroupsAndGenerateFixtures(db, 'div-a');
      expect(res.matchesCount).toBeGreaterThan(0);
    } finally {
      await cleanup();
    }
  });

  it('DIV-009 AC1: a withdrawal of a player without a place and a first draw at the same time never leave him placed', async () => {
    for (let round = 0; round < 6; round++) {
      const { db, cleanup, ids, service } = await setup(10);
      try {
        await Promise.all([service.runDivisionDraw(db, 'div-a', { seed: round }), withdrawPlayer(db, ids[9])]);
        const cur = await layout(db, 'div-a');
        expect(cur.byPlayer.has(ids[9])).toBe(false);
        expect(cur.ms).toHaveLength(9);
      } finally {
        await cleanup();
      }
    }
  });
});
