import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { eq, asc } from 'drizzle-orm';
import { createTestDatabase } from '../../lib/test-db.js';
import type { Db } from '../../lib/db.js';
import { registerErrorHandlers } from '../../lib/errors.js';
import { tournaments } from '../tournament/schema.js';
import { players } from '../registration/schema.js';
import { divisions } from '../divisions/schema.js';
import { groups } from '../divisions/group-schema.js';
import { matches } from '../scoring/schema.js';
import { auditEntries } from '../audit/schema.js';
import { tables } from './schema.js';
import { createTablesRoutes } from './routes.js';

const NAMES = ['Ján Novák', 'Peter Kováč', 'Mária Horváthová', 'Zuzana Kováčová', 'Martin Varga', 'Eva Tóthová', 'Tomáš Baláž', 'Lucia Molnárová', 'Michal Szabo', 'Katarína Hudecová'];

type Status = 'scheduled' | 'called' | 'in_play';

async function world(db: Db, stage: 'pool' | 'group_stage' = 'pool', tableCount = 3) {
  await db.insert(tournaments).values({ id: 'current', name: 'Slovak Open 2026', date: '2026-12-29', venue: 'Bratislava', status: 'Running', refereePinHash: 'dummyhash' });
  for (let i = 1; i <= tableCount; i++) await db.insert(tables).values({ id: `t${i}`, tournamentId: 'current', label: `Stôl ${i}` });
  const divId = randomUUID();
  await db.insert(divisions).values({ id: divId, tournamentId: 'current', name: 'Divízia', stage });
  const groupId = randomUUID();
  await db.insert(groups).values({ id: groupId, divisionId: divId, name: 'A', locked: true });
  const pids: string[] = [];
  for (let i = 0; i < 20; i++) {
    const id = randomUUID();
    pids.push(id);
    await db.insert(players).values({ tournamentId: 'current', id, name: `${NAMES[i % NAMES.length]} ${i}`, age: 30, sex: 'M', divisionId: divId, personalTokenHash: `h-${id}` });
  }
  /** Inserts a match between two player indexes; table null = not queued. */
  const mk = async (a: number, b: number, tableId: string | null, pos: number | null, status: Status = 'scheduled') => {
    const id = randomUUID();
    await db.insert(matches).values({ id, divisionId: divId, groupId, stage: 'group', round: 1, playerAId: pids[a], playerBId: pids[b], tableId, queuePosition: pos, status, bestOf: 3 });
    return id;
  };
  return { divId, groupId, pids, mk };
}

function appFor(db: Db) {
  const mw = async (c: { set: (k: string, v: unknown) => void }, next: () => Promise<void>) => {
    c.set('user', { email: 'admin1@example.test' });
    await next();
  };
  return registerErrorHandlers(new Hono().use('*', mw as never).route('/api/tables', createTablesRoutes(db)));
}

type ResponseBody = { code?: string; field?: string; reason?: { code?: string }; match?: { id: string; version: number } };

let rid = 0;
async function post(app: ReturnType<typeof appFor>, body: unknown, requestId = `req-${++rid}-${randomUUID()}`) {
  const res = await app.request('/api/tables/queue-changes', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-request-id': requestId },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as ResponseBody };
}

const queueOf = async (db: Db, t: string) =>
  (await db.select().from(matches).where(eq(matches.tableId, t)).orderBy(asc(matches.queuePosition))).map((m) => [m.id, m.queuePosition]);
const seq = async (db: Db) => new Map((await db.select().from(tables)).map((t) => [t.id, t.eventSeq]));
const version = async (db: Db, id: string) => (await db.select().from(matches).where(eq(matches.id, id)))[0].version;

describe('TAB-004: the admin rearranges queues', () => {
  it('TAB-004 AC1 & AC3: move a match to another table, positions renumbered, audited, one event per affected table', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const a1 = await w.mk(0, 1, 't1', 1); const a2 = await w.mk(2, 3, 't1', 2);
      const b1 = await w.mk(4, 5, 't2', 1);
      const before = await seq(db);
      const res = await post(appFor(db), { kind: 'move', matchId: a1, version: 1, toTableId: 't2', toIndex: 1 });
      expect(res.status).toBe(200);
      expect(await queueOf(db, 't1')).toEqual([[a2, 1]]);
      expect(await queueOf(db, 't2')).toEqual([[b1, 1], [a1, 2]]);
      const after = await seq(db);
      // A `queue` event and a `match` event (a new head was called) on each table that changed.
      expect(after.get('t1')).toBe(before.get('t1')! + 2);
      expect(after.get('t2')).toBe(before.get('t2')! + 2);
      expect(after.get('t3')).toBe(before.get('t3'));
      expect(await version(db, a1)).toBe(2);
      expect(await version(db, a2)).toBe(3); // shifted up (version raised) and called as t1's new head
      expect(await version(db, b1)).toBe(2); // t2's head, called by the change
      const audit = (await db.select().from(auditEntries)).filter((e) => e.what === 'queue.move');
      expect(audit).toHaveLength(1);
      expect(audit[0].matchId).toBe(a1);
      expect(audit[0].who).toBe('admin1@example.test');
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-004 AC1: reorder a table queue and swap two matches across tables', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const a1 = await w.mk(0, 1, 't1', 1); const a2 = await w.mk(2, 3, 't1', 2); const a3 = await w.mk(4, 5, 't1', 3);
      const b1 = await w.mk(6, 7, 't2', 1);
      const app = appFor(db);
      expect((await post(app, { kind: 'reorder', matchId: a3, version: 1, toIndex: 0 })).status).toBe(200);
      expect(await queueOf(db, 't1')).toEqual([[a3, 1], [a1, 2], [a2, 3]]);
      const sw = await post(app, { kind: 'swap', matchId: a2, version: await version(db, a2), otherMatchId: b1, otherVersion: await version(db, b1) });
      expect(sw.status).toBe(200);
      expect(await queueOf(db, 't1')).toEqual([[a3, 1], [a1, 2], [b1, 3]]);
      expect(await queueOf(db, 't2')).toEqual([[a2, 1]]);
      // One entry per named match, so the audit filter by match finds a swap from either side.
      const swaps = (await db.select().from(auditEntries)).filter((e) => e.what === 'queue.swap');
      expect(swaps.map((e) => e.matchId).sort()).toEqual([a2, b1].sort());
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-004 AC1: a match with no table yet can be moved into any table queue', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const a1 = await w.mk(0, 1, 't1', 1);
      const free = await w.mk(2, 3, null, null);
      const res = await post(appFor(db), { kind: 'move', matchId: free, version: 1, toTableId: 't1', toIndex: 0 });
      expect(res.status).toBe(200);
      expect(await queueOf(db, 't1')).toEqual([[free, 1], [a1, 2]]);
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-004 AC2: a change that puts a player in two matches at once is refused with codes and ids only, and changes nothing', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m1 = await w.mk(0, 1, 't1', 1); await w.mk(2, 3, 't1', 2);
      await w.mk(4, 5, 't2', 1); const m4 = await w.mk(0, 6, 't2', 2); // player 0 is in m1 and m4
      const before = await seq(db);
      const res = await post(appFor(db), { kind: 'reorder', matchId: m4, version: 1, toIndex: 0 });
      expect(res.status).toBe(409);
      expect(res.body).toEqual({ code: 'CONFLICT', reason: { code: 'player_clash', playerId: w.pids[0], matchId: m4, clashingMatchId: m1 } });
      expect(JSON.stringify(res.body)).not.toMatch(/Novák|Kováč|Horváth/);
      expect((await queueOf(db, 't2'))[1]).toEqual([m4, 2]);
      expect(await seq(db)).toEqual(before);
      expect(await version(db, m4)).toBe(1);
      expect((await db.select().from(auditEntries)).filter((e) => e.what.startsWith('queue.'))).toHaveLength(0);
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-004 AC1: a move or swap onto an out-of-service table is refused', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const a1 = await w.mk(0, 1, 't1', 1); const b1 = await w.mk(2, 3, 't2', 1);
      await db.update(tables).set({ status: 'out_of_service' }).where(eq(tables.id, 't2'));
      const app = appFor(db);
      const mv = await post(app, { kind: 'move', matchId: a1, version: 1, toTableId: 't2', toIndex: 0 });
      expect(mv.status).toBe(409);
      expect(mv.body.reason).toEqual({ code: 'table_out_of_service', tableId: 't2' });
      const sw = await post(app, { kind: 'swap', matchId: a1, version: 1, otherMatchId: b1, otherVersion: 1 });
      expect(sw.status).toBe(409);
      expect(sw.body.reason?.code).toBe('table_out_of_service');
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-004 AC1: a match in play cannot be moved', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const playing = await w.mk(0, 1, 't1', null, 'in_play');
      const bad = await post(appFor(db), { kind: 'move', matchId: playing, version: 1, toTableId: 't2', toIndex: 0 });
      expect(bad.status).toBe(409);
      expect(bad.body.reason).toEqual({ code: 'match_in_play', matchId: playing });
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-004 AC1: a called match keeps its call only as the first of its queue; moved there it restarts its timer, pushed back it becomes scheduled', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const head = await w.mk(0, 1, 't1', 1, 'called');
      const x = await w.mk(2, 3, 't1', 2); const y = await w.mk(4, 5, 't1', 3);
      const app = appFor(db);
      const row = async (id: string) => (await db.select().from(matches).where(eq(matches.id, id)))[0];
      const headBefore = await row(head);

      // A reorder behind the called head leaves it untouched: same call, version and updated_at.
      expect((await post(app, { kind: 'reorder', matchId: y, version: 1, toIndex: 1 })).status).toBe(200);
      const same = await row(head);
      expect([same.status, same.version, same.updatedAt.getTime()]).toEqual(['called', headBefore.version, headBefore.updatedAt.getTime()]);

      // Pushed behind a match inserted at the front: no longer the current match, so scheduled again.
      expect((await post(app, { kind: 'reorder', matchId: x, version: await version(db, x), toIndex: 0 })).status).toBe(200);
      const pushed = await row(head);
      expect(pushed.status).toBe('scheduled');
      expect(pushed.updatedAt.getTime()).toBe(headBefore.updatedAt.getTime());

      // A called match moved to the first place of another queue stays called and restarts its timer.
      const calledMoved = await w.mk(6, 7, 't1', 4, 'called');
      const before = await row(calledMoved);
      await new Promise((r) => setTimeout(r, 20));
      expect((await post(app, { kind: 'move', matchId: calledMoved, version: before.version, toTableId: 't2', toIndex: 0 })).status).toBe(200);
      const after = await row(calledMoved);
      expect(after.status).toBe('called');
      expect(after.updatedAt.getTime()).toBeGreaterThan(before.updatedAt.getTime());

      // Moved behind another match, it becomes scheduled.
      const other = await w.mk(8, 9, 't3', 1);
      const calledBack = await w.mk(10, 11, 't3', 2, 'called');
      expect(other).toBeTruthy();
      expect((await post(app, { kind: 'move', matchId: calledBack, version: 1, toTableId: 't2', toIndex: 1 })).status).toBe(200);
      expect((await row(calledBack)).status).toBe('scheduled');
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-004 AC1: only queues the change altered are rewritten; gaps in other queues stay, and a reorder to the same place changes nothing', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      // t1 started its head, so its queue runs 2, 3; t2 is the same; t3 is uninvolved.
      const a2 = await w.mk(0, 1, 't1', 2); const a3 = await w.mk(2, 3, 't1', 3);
      const b2 = await w.mk(4, 5, 't2', 2); const b3 = await w.mk(6, 7, 't2', 3);
      const c2 = await w.mk(8, 9, 't3', 2); const c3 = await w.mk(10, 11, 't3', 3);
      const app = appFor(db);
      const before = await seq(db);

      const noop = await post(app, { kind: 'reorder', matchId: a2, version: 1, toIndex: 0 });
      expect(noop.status).toBe(200);
      expect(noop.body).toEqual({ changed: false, affectedTableIds: [], matches: [] });
      expect(await seq(db)).toEqual(before);
      expect(await version(db, a2)).toBe(1);

      // Move t1's last match to the front of t2: t1 keeps counting from 2, t2 too; t3 is untouched.
      expect((await post(app, { kind: 'move', matchId: a3, version: 1, toTableId: 't2', toIndex: 0 })).status).toBe(200);
      expect(await queueOf(db, 't1')).toEqual([[a2, 2]]);
      expect(await queueOf(db, 't2')).toEqual([[a3, 2], [b2, 3], [b3, 4]]);
      expect(await queueOf(db, 't3')).toEqual([[c2, 2], [c3, 3]]);
      expect(await version(db, a2)).toBe(2); // t1's remaining head did not move; it was called
      expect(await version(db, c2)).toBe(2); // t3 was not changed, but its first match was uncalled: called
      const after = await seq(db);
      expect(after.get('t3')).toBe(before.get('t3')! + 1); // the `match` event of that call only
      expect(after.get('t1')).toBe(before.get('t1')! + 2);
      expect(after.get('t2')).toBe(before.get('t2')! + 2);
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-004 AC1: two admins changing the same match at once: one succeeds, the other gets a stale-version 409 and nothing is lost', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const a1 = await w.mk(0, 1, 't1', 1); await w.mk(2, 3, 't1', 2);
      await w.mk(4, 5, 't2', 1);
      const app = appFor(db);
      const results = await Promise.all([
        post(app, { kind: 'move', matchId: a1, version: 1, toTableId: 't2', toIndex: 0 }),
        post(app, { kind: 'move', matchId: a1, version: 1, toTableId: 't3', toIndex: 0 }),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(results.find((r) => r.status === 409)!.body.code).toBe('STALE_VERSION');
      const m = (await db.select().from(matches).where(eq(matches.id, a1)))[0];
      expect(m.version).toBe(3); // moved, then called as the head of its new table
      expect(['t2', 't3']).toContain(m.tableId);
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-004 AC1: an id with a NUL character gets 400, and a match with an unknown player is refused', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const app = appFor(db);
      const nul = await post(app, { kind: 'move', matchId: 'a\u0000b', version: 1, toTableId: 't1', toIndex: 0 });
      expect(nul.status).toBe(400);
      expect(nul.body).toEqual({ code: 'VALIDATION_ERROR', field: 'matchId' });
      const id = randomUUID();
      await db.insert(matches).values({ id, divisionId: w.divId, groupId: w.groupId, stage: 'playoff', round: 1, playerAId: w.pids[0], playerBId: null, tableId: 't1', queuePosition: 1, status: 'scheduled', bestOf: 3 });
      const unknown = await post(app, { kind: 'move', matchId: id, version: 1, toTableId: 't2', toIndex: 0 });
      expect(unknown.status).toBe(409);
      expect(unknown.body).toEqual({ code: 'INVALID_STATE', field: 'matchId' });
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-004 AC1 & PLT-001: a stale version gets 409 with the current state and changes nothing; a repeated request id replays the first answer', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const a1 = await w.mk(0, 1, 't1', 1); const b1 = await w.mk(2, 3, 't2', 1);
      const app = appFor(db);
      const stale = await post(app, { kind: 'move', matchId: a1, version: 7, toTableId: 't2', toIndex: 0 });
      expect(stale.status).toBe(409);
      expect(stale.body.code).toBe('STALE_VERSION');
      expect(stale.body.match?.id).toBe(a1);
      expect(stale.body.match?.version).toBe(1);
      expect(await queueOf(db, 't1')).toEqual([[a1, 1]]);
      // A stale version on the second named match of a swap also refuses the whole change.
      const swapStale = await post(app, { kind: 'swap', matchId: a1, version: 1, otherMatchId: b1, otherVersion: 9 });
      expect(swapStale.status).toBe(409);
      expect(await queueOf(db, 't1')).toEqual([[a1, 1]]);

      const first = await post(app, { kind: 'move', matchId: a1, version: 1, toTableId: 't2', toIndex: 0 }, 'same-request');
      const again = await post(app, { kind: 'move', matchId: a1, version: 1, toTableId: 't2', toIndex: 0 }, 'same-request');
      expect(first.status).toBe(200);
      expect(again).toEqual(first);
      expect(await version(db, a1)).toBe(3); // moved, then called as the head of t2
      expect((await db.select().from(auditEntries)).filter((e) => e.what === 'queue.move')).toHaveLength(1);
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-004 AC1: invalid input gets 400 with the failing field', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await world(db);
      const res = await post(appFor(db), { kind: 'move', matchId: 'm1', toTableId: 't1', toIndex: 0 });
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ code: 'VALIDATION_ERROR', field: 'version' });
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-004 AC1: two admins changing queues at once both succeed, no change is lost, positions stay 1..n', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const a = [await w.mk(0, 1, 't1', 1), await w.mk(2, 3, 't1', 2), await w.mk(4, 5, 't1', 3)];
      const b = [await w.mk(6, 7, 't2', 1), await w.mk(8, 9, 't2', 2)];
      const app = appFor(db);
      const [r1, r2] = await Promise.all([
        post(app, { kind: 'move', matchId: a[0], version: 1, toTableId: 't3', toIndex: 0 }),
        post(app, { kind: 'move', matchId: b[1], version: 1, toTableId: 't1', toIndex: 0 }),
      ]);
      expect([r1.status, r2.status]).toEqual([200, 200]);
      expect(await queueOf(db, 't3')).toEqual([[a[0], 1]]);
      expect((await queueOf(db, 't1')).map((r) => r[1])).toEqual([1, 2, 3]);
      expect((await queueOf(db, 't1')).map((r) => r[0]).sort()).toEqual([a[1], a[2], b[1]].sort());
      expect(await queueOf(db, 't2')).toEqual([[b[0], 1]]);
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-004 AC1: a queue longer than its depth after a move is allowed and dealing adds nothing to it; a source queue below depth is refilled without dealing the moved match back', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db, 'group_stage', 2);
      const a = [await w.mk(0, 1, 't1', 1), await w.mk(2, 3, 't1', 2), await w.mk(4, 5, 't1', 3)];
      const b = [await w.mk(6, 7, 't2', 1), await w.mk(8, 9, 't2', 2), await w.mk(10, 11, 't2', 3)];
      const waiting = await w.mk(12, 13, null, null); // dealable once a queue has room
      const before = await seq(db);

      const res = await post(appFor(db), { kind: 'move', matchId: a[2], version: 1, toTableId: 't2', toIndex: 3 });
      expect(res.status).toBe(200);
      // t2 now holds 4 (above depth 3), t1 holds 2 and is refilled with the waiting match.
      expect((await queueOf(db, 't2')).map((r) => r[0])).toEqual([...b, a[2]]);
      expect(await queueOf(db, 't1')).toEqual([[a[0], 1], [a[1], 2], [waiting, 3]]);
      const after = await seq(db);
      expect(after.get('t1')).toBe(before.get('t1')! + 2); // `queue` and `match` (a[0] was called)
      expect(after.get('t2')).toBe(before.get('t2')! + 2);
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-004 AC2: a match with no table is refused when its player would be in two matches at once, and a swap that clashes is refused', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const a1 = await w.mk(0, 1, 't1', 1); const a2 = await w.mk(2, 3, 't1', 2);
      const b1 = await w.mk(4, 5, 't2', 1); const b2 = await w.mk(0, 6, 't2', 2);
      const free = await w.mk(1, 7, null, null); // player 1 is in a1 at slot 0
      const app = appFor(db);
      const mv = await post(app, { kind: 'move', matchId: free, version: 1, toTableId: 't2', toIndex: 0 });
      expect(mv.status).toBe(409);
      expect(mv.body.reason).toEqual({ code: 'player_clash', playerId: w.pids[1], matchId: free, clashingMatchId: a1 });
      // Swapping a2 (slot 15 on t1) with b1 (slot 0 on t2) is fine; swapping b2 into slot 0 against a1 is not.
      const sw = await post(app, { kind: 'swap', matchId: b2, version: 1, otherMatchId: b1, otherVersion: 1 });
      expect(sw.status).toBe(409);
      expect(sw.body.reason?.code).toBe('player_clash');
      expect(await queueOf(db, 't2')).toEqual([[b1, 1], [b2, 2]]);
      expect(await queueOf(db, 't1')).toEqual([[a1, 1], [a2, 2]]);
      expect((await db.select().from(matches).where(eq(matches.id, free)))[0].tableId).toBeNull();
    } finally { await cleanup(); }
  }, 60000);
});
