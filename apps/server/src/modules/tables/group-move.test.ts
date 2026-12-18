import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { eq } from 'drizzle-orm';
import { bergerRounds } from '@tournaments/rules';
import { createTestDatabase } from '../../lib/test-db.js';
import type { Db } from '../../lib/db.js';
import { registerErrorHandlers } from '../../lib/errors.js';
import { tournaments } from '../tournament/schema.js';
import { players } from '../registration/schema.js';
import { divisions } from '../divisions/schema.js';
import { groups, groupMemberships } from '../divisions/group-schema.js';
import { matches } from '../scoring/schema.js';
import { auditEntries } from '../audit/schema.js';
import { adminBoardSchema } from '../live/admin-board-schema.js';
import { tables } from './schema.js';
import { tablesService } from './service.js';
import { createTablesRoutes } from './routes.js';

const NAMES = ['Ján Novák', 'Peter Kováč', 'Mária Horváthová', 'Zuzana Kováčová', 'Martin Varga', 'Eva Tóthová'];

interface GroupSpec { size: number; tableId?: string | null; assignedAt?: Date }

/** One division in its group stage with groups A, B, C… (synthetic players, Berger matches in the pool). */
async function world(db: Db, tableIds: string[], specs: GroupSpec[]) {
  await db.insert(tournaments).values({ id: 'current', name: 'Slovak Open 2026', date: '2026-12-29', venue: 'Bratislava', status: 'Running', refereePinHash: 'dummyhash' });
  for (const id of tableIds) await db.insert(tables).values({ id, tournamentId: 'current', label: `Stôl ${id}` });
  const divId = randomUUID();
  await db.insert(divisions).values({ id: divId, tournamentId: 'current', name: 'Muži 18–35', stage: 'group_stage' });
  const groupIds: string[] = [];
  for (const [g, spec] of specs.entries()) {
    const groupId = randomUUID();
    groupIds.push(groupId);
    await db.insert(groups).values({ id: groupId, divisionId: divId, name: String.fromCharCode(65 + g), locked: true, tableId: spec.tableId ?? null, ...(spec.assignedAt ? { updatedAt: spec.assignedAt } : {}) });
    const pids: string[] = [];
    for (let i = 0; i < spec.size; i++) {
      const pid = randomUUID();
      pids.push(pid);
      await db.insert(players).values({ tournamentId: 'current', id: pid, name: `${NAMES[i]} ${g + 1}`, age: 30, sex: 'M', divisionId: divId, personalTokenHash: `h-${pid}` });
      await db.insert(groupMemberships).values({ id: randomUUID(), groupId, playerId: pid, position: i + 1 });
    }
    for (const [r, round] of bergerRounds(spec.size).entries()) {
      for (const pair of round) {
        await db.insert(matches).values({ id: randomUUID(), divisionId: divId, groupId, stage: 'group', round: r + 1, playerAId: pids[pair[0] - 1], playerBId: pids[pair[1] - 1], status: 'scheduled', bestOf: 3 });
      }
    }
  }
  return { divId, groupIds };
}

function appFor(db: Db) {
  const mw = async (c: { set: (k: string, v: unknown) => void }, next: () => Promise<void>) => {
    c.set('user', { email: 'admin1@example.test' });
    await next();
  };
  return registerErrorHandlers(new Hono().use('*', mw as never).route('/api/tables', createTablesRoutes(db)));
}

type Body = { code?: string; field?: string; reason?: { code?: string }; changed?: boolean; affectedTableIds?: string[] };

async function move(app: ReturnType<typeof appFor>, body: unknown, requestId = `req-${randomUUID()}`) {
  const res = await app.request('/api/tables/group-moves', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-request-id': requestId },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Body };
}

const at = (minute: number) => new Date(Date.UTC(2026, 11, 29, 8, minute));
const tableOfGroup = async (db: Db) => new Map((await db.select().from(groups)).map((g) => [g.id, g.tableId]));
const queuedOn = async (db: Db, tableId: string) =>
  (await db.select().from(matches).where(eq(matches.tableId, tableId))).sort((a, b) => (a.queuePosition ?? 0) - (b.queuePosition ?? 0));
const seqOf = async (db: Db) => new Map((await db.select().from(tables)).map((t) => [t.id, t.eventSeq]));
const snapshot = async (db: Db) => ({
  groups: (await db.select().from(groups)).map((g) => [g.id, g.tableId, g.updatedAt.toISOString()]).sort(),
  matches: (await db.select().from(matches)).map((m) => [m.id, m.tableId, m.queuePosition, m.status, m.version]).sort(),
  seq: [...(await seqOf(db)).entries()].sort(),
  audit: (await db.select().from(auditEntries)).length,
});

describe('TAB-007: the admin sees and moves whole groups', () => {
  it('TAB-007 AC2: each table on the control room board lists its groups in the order it plays them, with the division and matches left; a shared group is on both tables', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      // t1 plays A (6 matches) then B (6); t2 plays C (10).
      const w = await world(db, ['t1', 't2'], [
        { size: 4, tableId: 't1', assignedAt: at(0) },
        { size: 4, tableId: 't1', assignedAt: at(1) },
        { size: 5, tableId: 't2', assignedAt: at(2) },
      ]);
      const [A, B, C] = w.groupIds;
      await tablesService.dealQueues(db);
      const res = await appFor(db).request('/api/tables/board');
      expect(res.status).toBe(200);
      const board = adminBoardSchema.parse(await res.json());
      const of = (id: string) => board.tables.find((t) => t.id === id)!.groups;
      expect(of('t1').map((g) => [g.id, g.name, g.divisionName, g.matchesLeft, g.shared])).toEqual([
        [A, 'A', 'Muži 18–35', 6, false],
        [B, 'B', 'Muži 18–35', 6, false],
      ]);
      expect(of('t2').map((g) => [g.id, g.tableId, g.matchesLeft, g.shared])).toEqual([[C, 't2', 10, false]]);
      expect(of('t1').every((g) => g.divisionId === w.divId && g.started === false)).toBe(true);
    } finally { await cleanup(); }
    // One group of 10 matches on two tables: once it is in play, t2 runs out and shares it (RUL-012 item 6), so both tables show it.
    const second = await createTestDatabase();
    try {
      const w = await world(second.db, ['t1', 't2'], [{ size: 5, tableId: 't1', assignedAt: at(0) }]);
      await tablesService.dealQueues(second.db);
      // Its first match goes in play: the group is now in play, so the free t2 shares it.
      const head = (await queuedOn(second.db, 't1'))[0];
      await second.db.update(matches).set({ status: 'in_play' }).where(eq(matches.id, head.id));
      await second.db.update(tables).set({ status: 'in_play' }).where(eq(tables.id, 't1'));
      await tablesService.dealQueues(second.db);
      const board = adminBoardSchema.parse(await (await appFor(second.db).request('/api/tables/board')).json());
      for (const t of board.tables) expect(t.groups.map((g) => [g.id, g.tableId, g.matchesLeft, g.shared])).toEqual([[w.groupIds[0], 't1', 10, true]]);
      expect(board.tables.every((t) => t.groups[0].started)).toBe(true);
    } finally { await second.cleanup(); }
  }, 60000);

  it('TAB-007 AC3 & AC5: a group moved before it starts leaves the old queue (its called match loses the call), goes behind the groups on the new table, both queues refill; one audit entry and an event on each affected table', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db, ['t1', 't2'], [
        { size: 4, tableId: 't1', assignedAt: at(0) },
        { size: 4, tableId: 't1', assignedAt: at(1) },
        { size: 4, tableId: 't2', assignedAt: at(2) },
      ]);
      const [A, B, C] = w.groupIds;
      await tablesService.dealQueues(db);
      const calledA = (await queuedOn(db, 't1'))[0];
      expect([calledA.groupId, calledA.status]).toEqual([A, 'called']);
      const before = await seqOf(db);

      const r = await move(appFor(db), { groupId: A, fromTableId: 't1', toTableId: 't2' });
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ changed: true, affectedTableIds: ['t1', 't2'] });

      expect((await tableOfGroup(db)).get(A)).toBe('t2');
      // t1 now plays B; t2 still plays C first, A waits behind it.
      expect((await queuedOn(db, 't1')).map((m) => m.groupId)).toEqual([B, B, B]);
      expect((await queuedOn(db, 't1'))[0].status).toBe('called');
      expect((await queuedOn(db, 't2')).map((m) => m.groupId)).toEqual([C, C, C]);
      const old = (await db.select().from(matches).where(eq(matches.id, calledA.id)))[0];
      expect([old.tableId, old.queuePosition, old.status]).toEqual([null, null, 'scheduled']);
      expect(old.version).toBeGreaterThan(calledA.version);

      const after = await seqOf(db);
      // t1: its `queue` event, then the `match` event of calling B's first match; t2: its `queue` event.
      expect((after.get('t1') ?? 0) - (before.get('t1') ?? 0)).toBe(2);
      expect((after.get('t2') ?? 0) - (before.get('t2') ?? 0)).toBe(1);
      const audit = (await db.select().from(auditEntries)).filter((e) => e.what === 'group.move');
      expect(audit).toHaveLength(1);
      expect(audit[0].who).toBe('admin1@example.test');
      expect(audit[0].before).toMatchObject({ groupId: A, tableId: 't1' });
      expect(audit[0].after).toEqual({ groupId: A, tableId: 't2' });
      // t1 does not take A straight back when it refills (it has B to play).
      expect((await tableOfGroup(db)).get(A)).toBe('t2');
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-007 AC3: a table left with no group after the move does not take the moved group straight back', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db, ['t1', 't2'], [
        { size: 4, tableId: 't1', assignedAt: at(0) },
        { size: 4, tableId: 't2', assignedAt: at(1) },
      ]);
      const [A, C] = w.groupIds;
      await tablesService.dealQueues(db);
      const r = await move(appFor(db), { groupId: A, fromTableId: 't1', toTableId: 't2' });
      expect(r.status).toBe(200);
      expect((await tableOfGroup(db)).get(A)).toBe('t2');
      expect(await queuedOn(db, 't1')).toEqual([]);
      expect((await queuedOn(db, 't2')).map((m) => m.groupId)).toEqual([C, C, C]);
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-007 AC4: moving a started group, or to a table out of service, is refused with the reason and changes nothing; its single matches can still be moved (TAB-004)', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db, ['t1', 't2', 't3'], [
        { size: 4, tableId: 't1', assignedAt: at(0) },
        { size: 4, tableId: 't2', assignedAt: at(1) },
      ]);
      const [A, B] = w.groupIds;
      await tablesService.dealQueues(db);
      await db.update(tables).set({ status: 'out_of_service' }).where(eq(tables.id, 't3'));
      const app = appFor(db);

      let snap = await snapshot(db);
      const oos = await move(app, { groupId: B, fromTableId: 't2', toTableId: 't3' });
      expect(oos.status).toBe(409);
      expect(oos.body).toEqual({ code: 'CONFLICT', reason: { code: 'table_out_of_service', tableId: 't3' } });
      expect(await snapshot(db)).toEqual(snap);

      // A starts: its first match goes in play.
      const first = (await queuedOn(db, 't1'))[0];
      await db.update(matches).set({ status: 'in_play' }).where(eq(matches.id, first.id));
      await db.update(tables).set({ status: 'in_play' }).where(eq(tables.id, 't1'));
      snap = await snapshot(db);
      const started = await move(app, { groupId: A, fromTableId: 't1', toTableId: 't2' });
      expect(started.status).toBe(409);
      expect(started.body).toEqual({ code: 'CONFLICT', reason: { code: 'group_started', groupId: A } });
      expect(await snapshot(db)).toEqual(snap);

      // A single queued match of the started group can still go to another table.
      const second = (await queuedOn(db, 't1'))[1];
      const single = await app.request('/api/tables/queue-changes', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-request-id': `req-${randomUUID()}` },
        body: JSON.stringify({ kind: 'move', matchId: second.id, version: second.version, toTableId: 't2', toIndex: 3 }),
      });
      expect(single.status).toBe(200);
      expect((await db.select().from(matches).where(eq(matches.id, second.id)))[0].tableId).toBe('t2');
      expect((await tableOfGroup(db)).get(A)).toBe('t1');
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-007 AC6: a group match the admin moved to another table plays there; the group keeps its table and the dealing does not move it back', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db, ['t1', 't2'], [
        { size: 4, tableId: 't1', assignedAt: at(0) },
        { size: 4, tableId: 't2', assignedAt: at(1) },
      ]);
      const [A] = w.groupIds;
      await tablesService.dealQueues(db);
      const third = (await queuedOn(db, 't1'))[2];
      const res = await appFor(db).request('/api/tables/queue-changes', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-request-id': `req-${randomUUID()}` },
        body: JSON.stringify({ kind: 'move', matchId: third.id, version: third.version, toTableId: 't2', toIndex: 3 }),
      });
      expect(res.status).toBe(200);
      await tablesService.dealQueues(db);
      await tablesService.dealQueues(db);
      expect((await db.select().from(matches).where(eq(matches.id, third.id)))[0].tableId).toBe('t2');
      expect((await tableOfGroup(db)).get(A)).toBe('t1');
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-007 AC3: unknown ids are 404, a group that moved since the admin saw it is 409 STALE_VERSION, a bad body is 400, the same table changes nothing, and a repeated request id returns the first result', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db, ['t1', 't2', 't3'], [
        { size: 4, tableId: 't1', assignedAt: at(0) },
        { size: 4, tableId: 't2', assignedAt: at(1) },
      ]);
      const [A] = w.groupIds;
      await tablesService.dealQueues(db);
      const app = appFor(db);

      expect((await move(app, { groupId: randomUUID(), fromTableId: 't1', toTableId: 't2' })).status).toBe(404);
      expect((await move(app, { groupId: A, fromTableId: 't1', toTableId: 't9' })).status).toBe(404);
      const bad = await move(app, { groupId: A, toTableId: 't2' });
      expect(bad.status).toBe(400);
      expect(JSON.stringify(bad.body)).not.toContain(A);

      const snap = await snapshot(db);
      const stale = await move(app, { groupId: A, fromTableId: 't2', toTableId: 't3' });
      expect([stale.status, stale.body.code]).toEqual([409, 'STALE_VERSION']);
      const same = await move(app, { groupId: A, fromTableId: 't1', toTableId: 't1' });
      expect([same.status, same.body.changed]).toEqual([200, false]);
      expect(await snapshot(db)).toEqual(snap);

      const first = await move(app, { groupId: A, fromTableId: 't1', toTableId: 't3' }, 'req-group-move-once');
      expect([first.status, first.body.changed]).toEqual([200, true]);
      const again = await move(app, { groupId: A, fromTableId: 't1', toTableId: 't3' }, 'req-group-move-once');
      expect(again).toEqual(first);
      expect((await db.select().from(auditEntries)).filter((e) => e.what === 'group.move')).toHaveLength(1);
    } finally { await cleanup(); }
  }, 60000);
});
