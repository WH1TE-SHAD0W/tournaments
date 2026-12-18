import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { createTestDatabase } from '../../lib/test-db.js';
import type { Db } from '../../lib/db.js';
import { registerErrorHandlers } from '../../lib/errors.js';
import { tournaments } from '../tournament/schema.js';
import { updateTournamentDetails } from '../tournament/service.js';
import { updateTournamentSchema } from '../tournament/validation.js';
import { players } from '../registration/schema.js';
import { divisions } from '../divisions/schema.js';
import { groups } from '../divisions/group-schema.js';
import { matches } from '../scoring/schema.js';
import { auditEntries } from '../audit/schema.js';
import { tables } from './schema.js';
import { tablesService } from './service.js';
import { createTablesRoutes } from './routes.js';

type Status = 'scheduled' | 'called' | 'in_play' | 'completed';

/** Three tables, one locked group of 16 synthetic players; `mk` adds a match, queued or in the pool (no table). */
async function world(db: Db, settings: Record<string, unknown> = { tapToConfirm: true, queueDepth: 2 }, groupTableId: string | null = null) {
  await db.insert(tournaments).values({
    id: 'current', name: 'Slovak Open 2026', date: '2026-12-29', venue: 'Bratislava', status: 'Running', refereePinHash: 'dummyhash',
    settings: JSON.stringify(settings),
  });
  for (let i = 1; i <= 3; i++) await db.insert(tables).values({ id: `t${i}`, tournamentId: 'current', label: `Stôl ${i}` });
  const divId = randomUUID();
  await db.insert(divisions).values({ id: divId, tournamentId: 'current', name: 'Divízia', stage: 'group_stage' });
  const groupId = randomUUID();
  await db.insert(groups).values({ id: groupId, divisionId: divId, name: 'A', locked: true, tableId: groupTableId });
  const pids: string[] = [];
  for (let i = 0; i < 16; i++) {
    const id = randomUUID();
    pids.push(id);
    await db.insert(players).values({ tournamentId: 'current', id, name: `Hráč ${i}`, age: 30, sex: 'M', divisionId: divId, personalTokenHash: `h-${id}` });
  }
  const mk = async (a: number, b: number, tableId: string | null, pos: number | null, status: Status = 'scheduled') => {
    const id = randomUUID();
    await db.insert(matches).values({ id, divisionId: divId, groupId, stage: 'group', round: 1, playerAId: pids[a], playerBId: pids[b], tableId, queuePosition: pos, status, bestOf: 3 });
    return id;
  };
  return { mk };
}

const row = async (db: Db, id: string) => (await db.select().from(matches).where(eq(matches.id, id)))[0];
const seqOf = async (db: Db) => new Map((await db.select().from(tables)).map((t) => [t.id, t.eventSeq]));
const snapshot = async (db: Db) => ({
  matches: (await db.select().from(matches)).map((m) => [m.id, m.tableId, m.queuePosition, m.status, m.version]).sort(),
  audit: (await db.select().from(auditEntries)).length,
  seq: [...(await seqOf(db)).entries()].sort(),
});

function routes(db: Db) {
  const admin = async (c: { set: (k: string, v: unknown) => void }, next: () => Promise<void>) => {
    c.set('user', { email: 'admin1@example.test' });
    await next();
  };
  return registerErrorHandlers(new Hono().use('*', admin as never).route('/api/admin/tables', createTablesRoutes(db)));
}

/** The answers of the pending-moves routes, and an error's code. */
type Body = {
  code?: string;
  tapToConfirm?: boolean;
  version: string;
  refills: Array<{ matchId: string; tableId: string; queuePosition: number }>;
  swaps: Array<{ blockedMatchId: string; readyMatchId: string; tableId: string; fromTableId: string }>;
  affectedTableIds: string[];
};

let n = 0;
async function call(app: Hono, method: string, path: string, body?: unknown, requestId = `tc-${++n}`) {
  const res = await app.request(`/api/admin/tables${path}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-request-id': requestId },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as Body };
}

describe('TAB-003 AC4: tap-to-confirm holds refills and swaps for the admin', () => {
  it('TAB-003 AC4: with the mode off (the default) a refill is applied at once and nothing is pending', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db, { queueDepth: 2 });
      const pooled = await w.mk(0, 1, null, null);
      const result = await tablesService.dealQueues(db);
      expect(result.held).toBeUndefined();
      expect((await row(db, pooled)).tableId).not.toBeNull();
      const pending = await tablesService.pendingMoves(db);
      expect(pending.tapToConfirm).toBe(false);
      expect([pending.refills, pending.swaps]).toEqual([[], []]);
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-003 AC4: in tap-to-confirm a refill deals nothing; the pending list names it, and listing writes nothing', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const pooled = await w.mk(0, 1, null, null);
      const result = await tablesService.dealQueues(db);
      expect(result.held).toBe(true);
      expect(result.assigned).toEqual([]);
      expect((await row(db, pooled)).tableId).toBeNull();

      const before = await snapshot(db);
      const { status, body } = await call(routes(db), 'GET', '/pending-moves');
      expect(status).toBe(200);
      expect(body.tapToConfirm).toBe(true);
      expect(body.refills).toEqual([{ matchId: pooled, tableId: 't1', queuePosition: 1 }]);
      expect(body.swaps).toEqual([]);
      expect(body.version).toMatch(/^[0-9a-f]{64}$/);
      // The dry run is rolled back: no match, audit entry or event sequence moved.
      expect(await snapshot(db)).toEqual(before);
      // The same state gives the same version.
      expect((await tablesService.pendingMoves(db)).version).toBe(body.version);
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-003 AC4: a blocked head is not swapped but listed; a ready first match is still called', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      await w.mk(0, 2, 't2', 0, 'in_play'); // player 0 is in play at t2
      const blocked = await w.mk(0, 1, 't1', 1); // head of t1, blocked by player 0
      const head3 = await w.mk(4, 5, 't3', 1);
      const ready = await w.mk(8, 9, 't3', 2);
      const result = await tablesService.dealQueues(db);
      expect(result.held).toBe(true);
      expect(result.swapped).toEqual([]);
      expect([(await row(db, blocked)).tableId, (await row(db, blocked)).status]).toEqual(['t1', 'scheduled']);
      expect((await row(db, ready)).tableId).toBe('t3');
      // Moving up a queue is not held: t3's own first match is called.
      expect((await row(db, head3)).status).toBe('called');
      const pending = await tablesService.pendingMoves(db);
      expect(pending.swaps).toEqual([{ blockedMatchId: blocked, readyMatchId: ready, tableId: 't1', fromTableId: 't3' }]);
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-003 AC4: when a match ends the queue moves up and its next match is called, but the free slot is not refilled', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const done = await w.mk(0, 1, 't1', 0, 'in_play');
      await db.update(tables).set({ status: 'in_play' }).where(eq(tables.id, 't1'));
      const next = await w.mk(2, 3, 't1', 1);
      const pooled = await w.mk(4, 5, null, null);
      await db.update(matches).set({ status: 'completed' }).where(eq(matches.id, done));
      const result = await tablesService.endMatch(db, done);
      expect(result.freed).toBe(true);
      expect((await row(db, next)).status).toBe('called');
      expect((await row(db, pooled)).tableId).toBeNull();
      expect((await tablesService.pendingMoves(db)).refills.map((r) => r.matchId)).toContain(pooled);
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-003 AC4 & PLT-001: the admin confirms the list; refills and swaps are applied, audited with the admin, events sent, new heads called', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db, undefined, 't1'); // the group is played on t1, and on t2 while its match is in play there
      await w.mk(0, 2, 't2', 0, 'in_play');
      const blocked = await w.mk(0, 1, 't1', 1);
      await w.mk(0, 3, 't1', 2); // t1's queue is full (depth 2) and has no ready match of its own
      const head2 = await w.mk(2, 14, 't2', 1); // t2's head: it waits for player 2, who is in play there
      const ready = await w.mk(10, 11, 't2', 2); // the ready match the swap takes (a table of the group, RUL-013 item 4)
      const pooled = await w.mk(12, 13, null, null);
      // The ready match is of a later round, so free t3 takes the pooled match first and then leaves t2's
      // queue as it is (RUL-012 item 6: it never takes another table's queue below its own).
      await db.update(matches).set({ round: 2 }).where(eq(matches.id, ready));
      await tablesService.dealQueues(db); // held: t3's head is called
      const app = routes(db);
      const listed = await call(app, 'GET', '/pending-moves');
      expect(listed.body.swaps).toEqual([{ blockedMatchId: blocked, readyMatchId: ready, tableId: 't1', fromTableId: 't2' }]);
      expect((await row(db, head2)).status).toBe('scheduled');
      expect(listed.body.refills).toHaveLength(1);
      const seqBefore = await seqOf(db);

      const requestId = 'confirm-1';
      const confirmed = await call(app, 'POST', '/pending-moves/confirm', { version: listed.body.version }, requestId);
      expect(confirmed.status).toBe(200);
      expect(confirmed.body.swaps).toEqual(listed.body.swaps);
      expect(confirmed.body.refills).toEqual(listed.body.refills);
      const sw = listed.body.swaps[0];
      expect((await row(db, sw.readyMatchId)).tableId).toBe('t1');
      expect((await row(db, sw.readyMatchId)).status).toBe('called');
      expect((await row(db, sw.blockedMatchId)).tableId).toBe(sw.fromTableId);
      expect((await row(db, pooled)).tableId).toBe(listed.body.refills[0].tableId);

      const audit = await db.select().from(auditEntries);
      const confirmEntry = audit.filter((e) => e.what === 'queue.confirm_pending');
      expect(confirmEntry).toHaveLength(1);
      expect(confirmEntry[0].who).toBe('admin1@example.test');
      // The pooled match goes to free t3, which shares the started group (RUL-012 item 6): `table.share_group`.
      const perMatch = audit.filter((e) => ['queue.swap_blocked_head', 'table.deal_queues', 'table.share_group', 'table.take_group'].includes(e.what));
      expect(perMatch.length).toBeGreaterThanOrEqual(3);
      expect(perMatch.every((e) => e.who === 'admin1@example.test')).toBe(true);
      // Every table whose queue changed got its events (a `queue` event, and a `match` event where a head was called).
      const seqAfter = await seqOf(db);
      for (const t of confirmed.body.affectedTableIds) expect(seqAfter.get(t)!).toBeGreaterThan(seqBefore.get(t)!);

      // PLT-001: the same request id returns the first result and applies nothing again.
      const auditCount = audit.length;
      const repeat = await call(app, 'POST', '/pending-moves/confirm', { version: listed.body.version }, requestId);
      expect(repeat.status).toBe(200);
      expect(repeat.body).toEqual(confirmed.body);
      expect((await db.select().from(auditEntries)).length).toBe(auditCount);
      // Nothing is pending now.
      const after = await tablesService.pendingMoves(db);
      expect([after.refills, after.swaps]).toEqual([[], []]);
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-003 AC4: a list that changed since the admin saw it is refused with 409 STALE_VERSION and nothing is applied', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      await w.mk(0, 1, null, null);
      const app = routes(db);
      const listed = await call(app, 'GET', '/pending-moves');
      await w.mk(2, 3, null, null); // a second match joins the pool: the list is now different
      const before = await snapshot(db);
      const stale = await call(app, 'POST', '/pending-moves/confirm', { version: listed.body.version });
      expect(stale.status).toBe(409);
      expect(stale.body.code).toBe('STALE_VERSION');
      expect(await snapshot(db)).toEqual(before);
      // A version that is not a list version at all is a 400.
      const bad = await call(app, 'POST', '/pending-moves/confirm', { version: 'nope' });
      expect(bad.status).toBe(400);
      // The fresh list confirms.
      const fresh = await call(app, 'GET', '/pending-moves');
      expect(fresh.body.refills).toHaveLength(2);
      const ok = await call(app, 'POST', '/pending-moves/confirm', { version: fresh.body.version });
      expect(ok.status).toBe(200);
      expect(ok.body.refills).toHaveLength(2);
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-003 AC4: the setting is a boolean in the tournament settings; switching it off applies what was pending', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      expect(updateTournamentSchema.safeParse({ settings: { tapToConfirm: 'yes' } }).success).toBe(false);
      const w = await world(db, { queueDepth: 2 });
      await updateTournamentDetails(db, updateTournamentSchema.parse({ settings: { tapToConfirm: true } }), 'admin1@example.test');
      const pooled = await w.mk(0, 1, null, null);
      await tablesService.dealQueues(db);
      expect((await row(db, pooled)).tableId).toBeNull();
      await updateTournamentDetails(db, updateTournamentSchema.parse({ settings: { tapToConfirm: false } }), 'admin1@example.test');
      const r = await row(db, pooled);
      expect(r.tableId).toBe('t1');
      expect(r.status).toBe('called');
      const [t] = await db.select().from(tournaments);
      expect(JSON.parse(t.settings)).toMatchObject({ queueDepth: 2, tapToConfirm: false });
    } finally { await cleanup(); }
  }, 60000);
});
