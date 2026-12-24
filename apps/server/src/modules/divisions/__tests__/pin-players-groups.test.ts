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
import { divisions } from '../schema.js';
import { groups, groupMemberships } from '../group-schema.js';
import { createDivisionsService, isDivisionDrawn } from '../service.js';
import { createDivisionsRoutes } from '../routes.js';

/** DIV-006 AC2: whether a draw closed the division (the rule `reassignByAge` and a start keep to). */
async function drawn(db: Db, divisionId: string): Promise<boolean> {
  const [div] = await db.select({ id: divisions.id, stage: divisions.stage }).from(divisions).where(eq(divisions.id, divisionId));
  return isDivisionDrawn(db, div!);
}

const NAMES = [
  'Ján Novák', 'Peter Horváth', 'Martin Kováč', 'Jozef Varga', 'Michal Tóth', 'Tomáš Nagy',
  'Lukáš Baláž', 'Marek Szabó', 'Andrej Molnár', 'Filip Lukáč', 'Adam Kollár', 'Samuel Hudák',
];

async function setup(playerCount: number, divisionIds: string[] = ['div-a']) {
  const { db, cleanup } = await createTestDatabase();
  await db.insert(tournaments).values({ id: 'current', name: 'Slovenský pohár', date: '2026-12-29', venue: 'Bratislava', refereePinHash: 'dummy-hash' });
  for (const id of divisionIds) {
    await db.insert(divisions).values({ id, tournamentId: 'current', name: id, groupSize: 4 });
  }
  const ids: string[] = [];
  for (let i = 0; i < playerCount; i++) {
    const id = randomUUID();
    ids.push(id);
    await db.insert(players).values({ tournamentId: 'current', id, name: NAMES[i % NAMES.length], age: 25, sex: 'male', divisionId: divisionIds[0], status: 'active', source: 'admin', personalTokenHash: `hash-${i}`, arrivedAt: new Date() });
  }
  return { db, cleanup, ids, service: createDivisionsService() };
}

async function membershipsOf(db: Db, divisionId: string) {
  const gs = await db.select().from(groups).where(eq(groups.divisionId, divisionId));
  const ms = await db.select().from(groupMemberships);
  const byPlayer = new Map<string, { groupId: string; pinned: boolean; preAssigned: boolean }>();
  for (const m of ms) if (gs.some((g) => g.id === m.groupId)) byPlayer.set(m.playerId, m);
  const sizes = gs.map((g) => ms.filter((m) => m.groupId === g.id).length).sort((a, b) => b - a);
  return { gs, byPlayer, sizes };
}

async function code(p: Promise<unknown>): Promise<{ status: number; code: string; field?: string }> {
  try {
    await p;
  } catch (e) {
    if (e instanceof AppError) return { status: e.status, code: e.code, field: e.field };
    throw e;
  }
  throw new Error('expected a refusal');
}

describe('DIV-006 AC2: pre-assign and pin players and groups', () => {
  it('DIV-006 AC2: a placed player and a pinned player stay put on every re-draw, others are still shuffled', async () => {
    const { db, cleanup, ids, service } = await setup(10);
    try {
      await service.runDivisionDraw(db, 'div-a', { seed: 1 });
      const first = await membershipsOf(db, 'div-a');
      const groupOf = (pid: string) => first.byPlayer.get(pid)!.groupId;
      const pinnedPlayer = ids[0];
      const placedPlayer = ids[1];
      const pinnedAt = groupOf(pinnedPlayer);
      const targetGroup = first.gs.find((g) => g.id !== groupOf(placedPlayer))!.id;

      await service.setPlayerPin(db, 'div-a', { playerId: pinnedPlayer, pinned: true });
      await service.placePlayerInGroup(db, 'div-a', { playerId: placedPlayer, groupId: targetGroup });

      const layouts = new Set<string>();
      for (const seed of [2, 3, 4, 5, 6, 7]) {
        await service.runDivisionDraw(db, 'div-a', { seed });
        const cur = await membershipsOf(db, 'div-a');
        expect(cur.byPlayer.get(pinnedPlayer)).toMatchObject({ groupId: pinnedAt, pinned: true });
        expect(cur.byPlayer.get(placedPlayer)).toMatchObject({ groupId: targetGroup, preAssigned: true, pinned: false });
        expect(cur.byPlayer.size).toBe(10);
        expect(cur.sizes[0] - cur.sizes[cur.sizes.length - 1]).toBeLessThanOrEqual(1);
        layouts.add(ids.slice(2).map((p) => cur.byPlayer.get(p)!.groupId).join());
      }
      expect(layouts.size).toBeGreaterThan(1);
    } finally {
      await cleanup();
    }
  });

  it('DIV-006 AC2: placing works before the first draw and the draw reuses the groups it created', async () => {
    const { db, cleanup, ids, service } = await setup(10);
    try {
      expect((await membershipsOf(db, 'div-a')).gs).toHaveLength(0);
      await service.placePlayerInGroup(db, 'div-a', { playerId: ids[3], groupNumber: 2 });
      const before = await membershipsOf(db, 'div-a');
      expect(before.gs.map((g) => g.name).sort()).toEqual(['Skupina A', 'Skupina B', 'Skupina C']);
      const groupB = before.gs.find((g) => g.name === 'Skupina B')!;
      expect(before.byPlayer.get(ids[3])).toMatchObject({ groupId: groupB.id, preAssigned: true });

      for (const seed of [11, 12, 13]) {
        await service.runDivisionDraw(db, 'div-a', { seed });
        const cur = await membershipsOf(db, 'div-a');
        expect(cur.gs.map((g) => g.id).sort()).toEqual(before.gs.map((g) => g.id).sort());
        expect(cur.byPlayer.get(ids[3])!.groupId).toBe(groupB.id);
        expect(cur.byPlayer.size).toBe(10);
      }
    } finally {
      await cleanup();
    }
  });

  it('DIV-006 AC2: a group pin alone keeps its members, the group is filled to its normal size, and removing the pin releases them', async () => {
    const { db, cleanup, ids, service } = await setup(10);
    try {
      await service.runDivisionDraw(db, 'div-a', { seed: 5 });
      const drawn = await membershipsOf(db, 'div-a');
      const groupA = drawn.gs.find((g) => g.name === 'Skupina A')!;
      const members = [...drawn.byPlayer.entries()].filter(([, m]) => m.groupId === groupA.id).map(([p]) => p).sort();
      // The members carry no flag of their own: only the group pin holds them.
      expect([...drawn.byPlayer.values()].every((m) => !m.pinned && !m.preAssigned)).toBe(true);
      await service.setGroupPin(db, 'div-a', { groupId: groupA.id, pinned: true });

      for (const seed of [21, 22, 23, 24]) {
        await service.runDivisionDraw(db, 'div-a', { seed });
        const cur = await membershipsOf(db, 'div-a');
        const inA = [...cur.byPlayer.entries()].filter(([, m]) => m.groupId === groupA.id).map(([p]) => p).sort();
        expect(inA).toEqual(members);
        expect(cur.sizes).toEqual([4, 3, 3]);
      }

      await service.setGroupPin(db, 'div-a', { groupId: groupA.id, pinned: false });
      const moved = new Set<string>();
      for (let seed = 50; seed < 62; seed++) {
        await service.runDivisionDraw(db, 'div-a', { seed });
        const cur = await membershipsOf(db, 'div-a');
        for (const p of members) if (cur.byPlayer.get(p)!.groupId !== groupA.id) moved.add(p);
      }
      expect(moved.size).toBeGreaterThan(0);
      expect(ids.length).toBe(10);
    } finally {
      await cleanup();
    }
  });

  it('DIV-006 AC2: a pinned group is filled to its normal size and pins that force a tiny group draw with a warning code', async () => {
    const { db, cleanup, ids, service } = await setup(7);
    try {
      for (let i = 0; i < 5; i++) await service.placePlayerInGroup(db, 'div-a', { playerId: ids[i], groupNumber: 1 });
      const res = await service.runDivisionDraw(db, 'div-a', { seed: 3 });
      const cur = await membershipsOf(db, 'div-a');
      expect(cur.sizes).toEqual([5, 2]);
      expect(res.unevenWarning).toBe('UNEVEN_GROUP_SIZES');
      const ok = await setup(10);
      try {
        expect((await ok.service.runDivisionDraw(ok.db, 'div-a', { seed: 1 })).unevenWarning).toBeUndefined();
      } finally {
        await ok.cleanup();
      }
    } finally {
      await cleanup();
    }
  });

  it('DIV-006 AC2: unpinning a player and a group lets them be shuffled again', async () => {
    const { db, cleanup, ids, service } = await setup(10);
    try {
      await service.placePlayerInGroup(db, 'div-a', { playerId: ids[0], groupNumber: 1 });
      const groupA = (await membershipsOf(db, 'div-a')).gs.find((g) => g.name === 'Skupina A')!;
      await service.setGroupPin(db, 'div-a', { groupId: groupA.id, pinned: true });
      expect((await service.setGroupPin(db, 'div-a', { groupId: groupA.id, pinned: false })).pinned).toBe(false);
      await service.setPlayerPin(db, 'div-a', { playerId: ids[0], pinned: true });
      const released = await service.setPlayerPin(db, 'div-a', { playerId: ids[0], pinned: false });
      expect(released).toMatchObject({ pinned: false, preAssigned: false });
      const seen = new Set<string>();
      for (let seed = 30; seed < 42; seed++) {
        await service.runDivisionDraw(db, 'div-a', { seed });
        seen.add((await membershipsOf(db, 'div-a')).byPlayer.get(ids[0])!.groupId);
      }
      expect(seen.size).toBeGreaterThan(1);
    } finally {
      await cleanup();
    }
  });

  it('DIV-006 AC2: refuses locked groups, inactive or foreign players, foreign groups and unknown ids with codes', async () => {
    const { db, cleanup, ids, service } = await setup(8, ['div-a', 'div-b']);
    try {
      const other = randomUUID();
      await db.insert(players).values({ tournamentId: 'current', id: other, name: 'Rastislav Šimko', age: 30, sex: 'male', divisionId: 'div-b', status: 'active', source: 'admin', personalTokenHash: 'h-other', arrivedAt: new Date() });
      await service.runDivisionDraw(db, 'div-a', { seed: 1 });
      await service.placePlayerInGroup(db, 'div-b', { playerId: other, groupNumber: 1 });
      const [groupA] = (await membershipsOf(db, 'div-a')).gs;
      const [groupB] = (await membershipsOf(db, 'div-b')).gs;

      expect(await code(service.placePlayerInGroup(db, 'div-a', { playerId: other, groupId: groupA.id }))).toMatchObject({ status: 400, code: 'VALIDATION_ERROR', field: 'playerId' });
      expect(await code(service.placePlayerInGroup(db, 'div-a', { playerId: ids[0], groupId: groupB.id }))).toMatchObject({ status: 400, code: 'VALIDATION_ERROR', field: 'groupId' });
      expect(await code(service.placePlayerInGroup(db, 'div-a', { playerId: ids[0], groupId: 'nope' }))).toMatchObject({ status: 404, code: 'NOT_FOUND' });
      expect(await code(service.placePlayerInGroup(db, 'div-a', { playerId: ids[0], groupNumber: 9 }))).toMatchObject({ status: 400, field: 'groupNumber' });
      expect(await code(service.setGroupPin(db, 'div-a', { groupId: groupB.id, pinned: true }))).toMatchObject({ status: 400, field: 'groupId' });
      expect(await code(service.setPlayerPin(db, 'div-a', { playerId: other, pinned: true }))).toMatchObject({ status: 400, field: 'playerId' });
      expect(await code(service.placePlayerInGroup(db, 'nope', { playerId: ids[0], groupId: groupA.id }))).toMatchObject({ status: 404 });

      await db.update(players).set({ status: 'withdrawn' }).where(eq(players.id, ids[7]));
      await db.delete(groupMemberships).where(eq(groupMemberships.playerId, ids[7]));
      expect(await code(service.placePlayerInGroup(db, 'div-a', { playerId: ids[7], groupId: groupA.id }))).toMatchObject({ status: 400, field: 'playerId' });

      await service.lockDivisionGroupsAndGenerateFixtures(db, 'div-a');
      expect(await code(service.placePlayerInGroup(db, 'div-a', { playerId: ids[0], groupId: groupA.id }))).toMatchObject({ status: 409, code: 'MATCH_LOCKED' });
      expect(await code(service.setPlayerPin(db, 'div-a', { playerId: ids[0], pinned: true }))).toMatchObject({ status: 409, code: 'MATCH_LOCKED' });
      expect(await code(service.setPlayerPin(db, 'div-a', { playerId: ids[0], pinned: false }))).toMatchObject({ status: 409, code: 'MATCH_LOCKED' });
      expect(await code(service.setGroupPin(db, 'div-a', { groupId: groupA.id, pinned: true }))).toMatchObject({ status: 409, code: 'MATCH_LOCKED' });
    } finally {
      await cleanup();
    }
  });

  it('DIV-006 AC2: a pinned player who is withdrawn or moved loses the place and the pin, and the next draw refills it', async () => {
    const { db, cleanup, ids, service } = await setup(9, ['div-a', 'div-b']);
    try {
      await service.runDivisionDraw(db, 'div-a', { seed: 1 });
      await service.setPlayerPin(db, 'div-a', { playerId: ids[0], pinned: true });
      await service.setPlayerPin(db, 'div-a', { playerId: ids[1], pinned: true });
      await withdrawPlayer(db, ids[0]);
      await service.movePlayersDivision(db, { playerId: ids[1], targetDivisionId: 'div-b' });
      await service.runDivisionDraw(db, 'div-a', { seed: 2 });
      const cur = await membershipsOf(db, 'div-a');
      expect(cur.byPlayer.has(ids[0])).toBe(false);
      expect(cur.byPlayer.has(ids[1])).toBe(false);
      expect(cur.byPlayer.size).toBe(7);
      expect(cur.sizes[0] - cur.sizes[cur.sizes.length - 1]).toBeLessThanOrEqual(1);
    } finally {
      await cleanup();
    }
  });

  it('DIV-006 AC2: every change writes an audit entry with the player id, and a repeated request id changes nothing', async () => {
    const { db, cleanup, ids } = await setup(8);
    try {
      const app = registerErrorHandlers(new Hono().route('/api/divisions', createDivisionsRoutes(db)));
      const post = (path: string, rid: string, body: unknown) =>
        app.request(`/api/divisions/div-a/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-request-id': rid }, body: JSON.stringify(body) });

      const placed = await post('place-player', 'rid-place-1', { playerId: ids[0], groupNumber: 1 });
      expect(placed.status).toBe(200);
      const firstBody = await placed.text();
      const replay = await post('place-player', 'rid-place-1', { playerId: ids[0], groupNumber: 1 });
      expect(replay.status).toBe(200);
      expect(await replay.text()).toBe(firstBody);
      expect((await db.select().from(groupMemberships)).filter((m) => m.playerId === ids[0])).toHaveLength(1);

      const pinned = await post('pin-player', 'rid-pin-1', { playerId: ids[0], pinned: true });
      expect(pinned.status).toBe(200);
      await post('pin-player', 'rid-pin-1', { playerId: ids[0], pinned: true });
      const groupId = (JSON.parse(firstBody) as { groupId: string }).groupId;
      expect((await post('pin-group', 'rid-pg-1', { groupId, pinned: true })).status).toBe(200);

      const bad = await post('place-player', 'rid-bad', { playerId: ids[0] });
      expect(bad.status).toBe(400);

      const audit = await db.select().from(auditEntries);
      const mine = audit.filter((a) => a.what.startsWith('division.place_player') || a.what.includes('pin_'));
      expect(mine.filter((a) => a.what === 'division.place_player')).toHaveLength(1);
      expect(mine.filter((a) => a.what === 'division.pin_player')).toHaveLength(1);
      expect(mine.filter((a) => a.what === 'division.pin_group')).toHaveLength(1);
      expect(mine.filter((a) => a.what !== 'division.pin_group').every((a) => a.playerId === ids[0])).toBe(true);
      const pinEntry = mine.find((a) => a.what === 'division.pin_player')!;
      expect(pinEntry.before).toMatchObject({ fixed: false, placed: true });
      expect(pinEntry.after).toMatchObject({ fixed: true, placed: true });
      const placeEntry = mine.find((a) => a.what === 'division.place_player')!;
      expect(placeEntry.after).toMatchObject({ fixed: false, placed: true });
    } finally {
      await cleanup();
    }
  });

  it('DIV-006 AC2: a pin made while a re-draw runs is never lost', async () => {
    const { db, cleanup, ids, service } = await setup(10);
    try {
      await service.runDivisionDraw(db, 'div-a', { seed: 1 });
      for (let round = 0; round < 8; round++) {
        const pid = ids[round];
        await Promise.all([
          service.runDivisionDraw(db, 'div-a', { seed: 100 + round }),
          service.setPlayerPin(db, 'div-a', { playerId: pid, pinned: true }),
          service.runDivisionDraw(db, 'div-a', { seed: 200 + round }),
        ]);
        const cur = await membershipsOf(db, 'div-a');
        expect(cur.byPlayer.size).toBe(10);
        expect(cur.byPlayer.get(pid)!.pinned).toBe(true);
      }
      const pinnedAt = (await membershipsOf(db, 'div-a')).byPlayer;
      const snapshot = ids.slice(0, 8).map((p) => pinnedAt.get(p)!.groupId);
      await service.runDivisionDraw(db, 'div-a', { seed: 999 });
      const after = (await membershipsOf(db, 'div-a')).byPlayer;
      expect(ids.slice(0, 8).map((p) => after.get(p)!.groupId)).toEqual(snapshot);
    } finally {
      await cleanup();
    }
  });

  it('DIV-006 AC2: a start keeps the drawn, swapped and moved layout exactly', async () => {
    const { db, cleanup, ids, service } = await setup(10);
    try {
      await service.runDivisionDraw(db, 'div-a', { seed: 8 });
      const before = await membershipsOf(db, 'div-a');
      const [a, b] = [...before.byPlayer.entries()].filter(([p]) => ids.includes(p));
      const other = [...before.byPlayer.entries()].find(([p, m]) => m.groupId !== a[1].groupId && p !== b[0])!;
      await service.swapPlayers(db, { player1Id: a[0], player2Id: other[0] });
      const target = before.gs.find((g) => g.id !== a[1].groupId && g.id !== other[1].groupId) ?? before.gs[0];
      await service.movePlayer(db, { playerId: b[0], targetGroupId: target.id });
      const laidOut = await membershipsOf(db, 'div-a');
      const layout = (m: typeof laidOut) => ids.map((p) => `${p}:${m.byPlayer.get(p)!.groupId}`).join();
      await service.startDivision(db, 'div-a', { seed: 99 });
      expect(layout(await membershipsOf(db, 'div-a'))).toBe(layout(laidOut));
    } finally {
      await cleanup();
    }
  });

  it('DIV-006 AC2: placing one player then starting or changing the stage gives every player a group; locking refuses until all are placed', async () => {
    const { db, cleanup, ids, service } = await setup(10, ['div-a', 'div-b']);
    try {
      await service.placePlayerInGroup(db, 'div-a', { playerId: ids[0], groupNumber: 1 });
      // Locking with unplaced players refuses with a code and locks nothing.
      expect(await code(service.lockDivisionGroupsAndGenerateFixtures(db, 'div-a'))).toMatchObject({ status: 409, code: 'INVALID_STATE' });
      expect((await membershipsOf(db, 'div-a')).gs.some((g) => g.locked)).toBe(false);

      await service.startDivision(db, 'div-a', { seed: 4 });
      const started = await membershipsOf(db, 'div-a');
      expect(started.byPlayer.size).toBe(10);
      expect(started.byPlayer.get(ids[0])).toMatchObject({ preAssigned: true });
      expect(started.sizes).toEqual([4, 3, 3]);
      await service.lockDivisionGroupsAndGenerateFixtures(db, 'div-a');

      // Same through the stage change on another division.
      await db.update(players).set({ divisionId: 'div-b' }).where(eq(players.id, ids[1]));
      await db.update(players).set({ divisionId: 'div-b' }).where(eq(players.id, ids[2]));
      await db.update(players).set({ divisionId: 'div-b' }).where(eq(players.id, ids[3]));
      await service.placePlayerInGroup(db, 'div-b', { playerId: ids[1], groupNumber: 1 });
      await service.updateDivisionStage(db, 'div-b', { stage: 'started' });
      expect((await membershipsOf(db, 'div-b')).byPlayer.size).toBe(3);
    } finally {
      await cleanup();
    }
  });

  it('DIV-006 AC2: placing a player does not close the division to the reassignment by age; a draw does; unpinning before the draw unplaces', async () => {
    const { db, cleanup, ids, service } = await setup(10);
    try {
      expect(await drawn(db, 'div-a')).toBe(false);
      await service.placePlayerInGroup(db, 'div-a', { playerId: ids[0], groupNumber: 1 });
      expect(await drawn(db, 'div-a')).toBe(false);

      await service.setPlayerPin(db, 'div-a', { playerId: ids[0], pinned: false });
      expect((await membershipsOf(db, 'div-a')).byPlayer.size).toBe(0);

      await service.placePlayerInGroup(db, 'div-a', { playerId: ids[0], groupNumber: 1 });
      await service.runDivisionDraw(db, 'div-a', { seed: 2 });
      expect(await drawn(db, 'div-a')).toBe(true);
      // After the draw, unpinning only releases the flags.
      await service.setPlayerPin(db, 'div-a', { playerId: ids[0], pinned: false });
      expect((await membershipsOf(db, 'div-a')).byPlayer.size).toBe(10);
    } finally {
      await cleanup();
    }
  });

  it('DIV-006 AC2: a draw against a group lock, a draw against a move and two starts never interleave', async () => {
    const { db, cleanup, service } = await setup(10);
    try {
      await service.runDivisionDraw(db, 'div-a', { seed: 1 });
      const [r1, r2] = await Promise.allSettled([service.runDivisionDraw(db, 'div-a', { seed: 2 }), service.lockDivisionGroupsAndGenerateFixtures(db, 'div-a')]);
      expect(r2.status).toBe('fulfilled');
      if (r1.status === 'rejected') expect((r1.reason as AppError).code).toBe('MATCH_LOCKED');
      const locked = await membershipsOf(db, 'div-a');
      const expectedMatches = locked.sizes.reduce((n, k) => n + (k * (k - 1)) / 2, 0);
      const { matches } = await import('../../scoring/schema.js');
      const matchRows = await db.select().from(matches);
      expect(matchRows.length).toBe(expectedMatches);
      for (const m of matchRows) {
        // Both players of every match sit in the match's own group in the final layout.
        expect(locked.byPlayer.get(m.playerAId!)!.groupId).toBe(m.groupId);
        expect(locked.byPlayer.get(m.playerBId!)!.groupId).toBe(m.groupId);
      }
      expect(locked.gs.every((g) => g.locked)).toBe(true);
    } finally {
      await cleanup();
    }

    const second = await setup(10);
    try {
      await second.service.runDivisionDraw(second.db, 'div-a', { seed: 1 });
      const cur = await membershipsOf(second.db, 'div-a');
      const [pid, m] = [...cur.byPlayer.entries()][0];
      const target = cur.gs.find((g) => g.id !== m.groupId)!;
      await Promise.all([
        second.service.runDivisionDraw(second.db, 'div-a', { seed: 7 }),
        second.service.movePlayer(second.db, { playerId: pid, targetGroupId: target.id }),
      ]);
      const after = await membershipsOf(second.db, 'div-a');
      expect(after.byPlayer.size).toBe(10);
      expect((await second.db.select().from(groupMemberships)).length).toBe(10);
    } finally {
      await second.cleanup();
    }

    const third = await setup(10);
    try {
      const results = await Promise.allSettled([
        third.service.startDivision(third.db, 'div-a', { seed: 1 }),
        third.service.startDivision(third.db, 'div-a', { seed: 2 }),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const failed = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
      expect((failed.reason as AppError).status).toBe(409);
      expect((await third.db.select().from(groupMemberships)).length).toBe(10);
    } finally {
      await third.cleanup();
    }
  });
});
