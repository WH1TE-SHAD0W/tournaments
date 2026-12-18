import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { createTestDatabase } from '../../lib/test-db.js';
import type { Db } from '../../lib/db.js';
import { tournaments } from '../tournament/schema.js';
import { players } from '../registration/schema.js';
import { divisions } from '../divisions/schema.js';
import { groups } from '../divisions/group-schema.js';
import { matches } from '../scoring/schema.js';
import { auditEntries } from '../audit/schema.js';
import { tables } from './schema.js';
import { tablesService } from './service.js';
import { changeQueue } from './queue-service.js';

type Status = 'scheduled' | 'called' | 'in_play';

async function world(db: Db, tableCount = 3) {
  await db.insert(tournaments).values({ id: 'current', name: 'Slovak Open 2026', date: '2026-12-29', venue: 'Bratislava', status: 'Running', refereePinHash: 'dummyhash' });
  for (let i = 1; i <= tableCount; i++) await db.insert(tables).values({ id: `t${i}`, tournamentId: 'current', label: `Stôl ${i}` });
  const divId = randomUUID();
  await db.insert(divisions).values({ id: divId, tournamentId: 'current', name: 'Divízia', stage: 'group_stage' });
  const groupId = randomUUID();
  await db.insert(groups).values({ id: groupId, divisionId: divId, name: 'A', locked: true, tableId: 't1' }); // the group is played on t1 (RUL-012)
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
  return { mk, pids };
}

const row = async (db: Db, id: string) => (await db.select().from(matches).where(eq(matches.id, id)))[0];
const seqOf = async (db: Db) => new Map((await db.select().from(tables)).map((t) => [t.id, t.eventSeq]));

describe('TAB-003 AC3: a blocked queue head is swapped for a ready match', () => {
  it('TAB-003 AC3 & RUL-013 AC1 & AC4: a head whose player is in play at another table is swapped with a ready match on a table its group plays on; the ready match is called; events on both tables, audited per match', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      await w.mk(0, 2, 't2', 0, 'in_play'); // player 0 is in play at t2
      // The group is played on t1 (its table) and t2 (a match in play), so a swap stays on those tables (RUL-013 item 4).
      await w.mk(2, 14, 't2', 1); // the head of t2 (it waits for player 2, who is in play there)
      const ready = await w.mk(8, 9, 't2', 2); // a ready match behind it
      const blocked = await w.mk(0, 1, 't1', 1); // head of t1: blocked by player 0
      const behind = await w.mk(0, 7, 't1', 2); // player 0 is busy too: t1's own queue has no ready match
      const head3 = await w.mk(4, 5, 't3', 1); // t3 is not a table of the group: its match is never the ready match
      const before = await seqOf(db);
      const versions = { blocked: (await row(db, blocked)).version, ready: (await row(db, ready)).version };

      const result = await tablesService.dealQueues(db, { actorWho: 'admin1@example.test' });

      expect(result.swapped).toHaveLength(1);
      const [s] = result.swapped!;
      expect([s.blockedMatchId, s.readyMatchId]).toEqual([blocked, ready]);
      const b = await row(db, blocked); const r = await row(db, ready);
      expect([r.tableId, r.queuePosition]).toEqual(['t1', 1]);
      expect(b.tableId).toBe('t2');
      expect(b.queuePosition).toBe(2);
      expect((await row(db, head3)).status).toBe('called');
      expect(b.status).toBe('scheduled');
      expect(r.status).toBe('called'); // the new head of t1 is called
      expect(b.version).toBeGreaterThan(versions.blocked);
      expect(r.version).toBeGreaterThan(versions.ready);
      expect((await row(db, behind)).tableId).toBe('t1');

      const after = await seqOf(db);
      // Exact counts: one `queue` event per table that changed and one `match` event for the call.
      expect(after.get('t1')! - before.get('t1')!).toBe(2); // queue (the swap) + match (the new head is called)
      expect(after.get('t2')! - before.get('t2')!).toBe(1); // queue (the blocked head arrived); its head waits for a match in play
      expect(after.get('t3')! - before.get('t3')!).toBe(1); // match (head3 is called); its queue did not change
      // A second refill changes nothing: no version, no event, no audit entry.
      const versionsAfter = [(await row(db, blocked)).version, (await row(db, ready)).version];
      const auditCount = (await db.select().from(auditEntries)).length;
      const again = await tablesService.dealQueues(db);
      expect([again.swapped, again.called, again.assigned]).toEqual([[], [], []]);
      expect(await seqOf(db)).toEqual(after);
      expect([(await row(db, blocked)).version, (await row(db, ready)).version]).toEqual(versionsAfter);
      expect((await db.select().from(auditEntries)).length).toBe(auditCount);
      const audit = (await db.select().from(auditEntries)).filter((e) => e.what === 'queue.swap_blocked_head');
      expect(audit.map((e) => e.matchId).sort()).toEqual([blocked, ready].sort());
      expect(audit.every((e) => e.who === 'admin1@example.test')).toBe(true);
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-003 AC3: a head with no ready match to swap with is reported blocked; nothing moves and no queue event is sent', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db, 2);
      await w.mk(0, 2, 't2', 0, 'in_play');
      await w.mk(2, 14, 't2', 1); // t2 has a queue, so it has not run out (RUL-012 item 6); not ready (player 2 is in play)
      const blocked = await w.mk(0, 1, 't1', 1);
      const second = await w.mk(0, 3, 't1', 2); // player 0 is busy too: not a ready match either
      void second;
      const before = await seqOf(db);
      const result = await tablesService.dealQueues(db);
      expect(result.swapped).toEqual([]);
      expect(result.blocked).toHaveLength(1);
      expect(result.blocked![0]).toMatchObject({ tableId: 't1', matchId: blocked, cause: 'in_play' });
      expect(typeof result.blocked![0].playerId).toBe('string');
      const m = await row(db, blocked);
      expect([m.tableId, m.queuePosition, m.status]).toEqual(['t1', 1, 'scheduled']);
      expect(await seqOf(db)).toEqual(before);
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-003 AC3: a called head that is blocked goes back to scheduled when it is swapped out (a call belongs to a table)', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      await w.mk(0, 2, 't2', 0, 'in_play');
      const blocked = await w.mk(0, 1, 't1', 1, 'called');
      await w.mk(4, 5, 't3', 1);
      const ready = await w.mk(8, 9, 't3', 2);
      const res = await tablesService.dealQueues(db);
      expect(res.swapped).toHaveLength(1);
      expect((await row(db, blocked)).status).toBe('scheduled');
      expect((await row(db, ready)).status).toBe('called');
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-003 AC3: a ready match started while the swap waits for the queue lock is not swapped', async () => {
    const { db, pool, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      await w.mk(0, 2, 't2', 0, 'in_play');
      await w.mk(0, 1, 't1', 1);
      await w.mk(4, 5, 't3', 1);
      const ready = await w.mk(8, 9, 't3', 2);
      const holder = await pool.connect();
      try {
        await holder.query('BEGIN');
        await holder.query("SELECT pg_advisory_xact_lock(hashtext('deal-table-queues:' || (select id from tournaments order by id limit 1)))");
        const pending = tablesService.dealQueues(db);
        for (let i = 0; i < 200; i++) {
          const { rows } = await holder.query("SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND NOT granted AND database = (SELECT oid FROM pg_database WHERE datname = current_database())");
          if (rows.length > 0) break;
          await new Promise((r) => setTimeout(r, 25));
        }
        await holder.query(`UPDATE matches SET status = 'in_play', version = version + 1 WHERE id = '${ready}'`);
        await holder.query('COMMIT');
        await pending;
      } finally { holder.release(); }
      const r = await row(db, ready);
      expect([r.tableId, r.status]).toEqual(['t3', 'in_play']);
      // The started match is not touched. The head of t3 is no longer a head that starts now (t3 has a
      // match in play), so it is a ready match and takes the blocked head's place.
      expect((await db.select().from(auditEntries)).some((e) => e.what === 'queue.swap_blocked_head' && e.matchId === ready)).toBe(false);
      expect((await row(db, ready)).version).toBe(2); // the one change was the start, made while we waited
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-004 AC2 & TAB-003 AC3: a move that would leave a blocked head at the front is refused with the reason; nothing changes and no audit entry is written', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      await w.mk(0, 2, 't2', 0, 'in_play'); // player 0 is in play at t2
      const mover = await w.mk(6, 7, 't1', 1, 'called'); // ready head of t1
      const blocked = await w.mk(0, 1, 't1', 2); // behind it; blocked once it is the head
      await w.mk(4, 5, 't3', 1);
      const before = await seqOf(db);
      const versions = [(await row(db, mover)).version, (await row(db, blocked)).version];

      await expect(
        changeQueue(db, { kind: 'move', matchId: mover, version: versions[0], toTableId: 't3', toIndex: 1 }, 'admin1@example.test'),
      ).rejects.toMatchObject({ status: 409, reason: { code: 'player_clash' } });
      expect((await row(db, mover)).tableId).toBe('t1');
      expect((await row(db, blocked)).tableId).toBe('t1');
      expect([(await row(db, mover)).version, (await row(db, blocked)).version]).toEqual(versions);
      expect(await seqOf(db)).toEqual(before);
      expect((await db.select().from(auditEntries)).filter((e) => e.what === 'queue.move')).toEqual([]);
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-003 AC3 & TAB-004 AC1: the match the admin has just named is never the ready match of a swap, nor swapped away', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const x = await world(db);
      await x.mk(0, 2, 't2', 0, 'in_play');
      await x.mk(2, 14, 't2', 1); // t2 has a queue, so it has not run out (RUL-012 item 6); not ready (player 2 is in play)
      const blockedHead = await x.mk(0, 1, 't1', 1); // blocked head
      await x.mk(4, 5, 't3', 1);
      // A ready match with no table yet; the admin moves it into t3's queue behind the head of t3.
      const named = await x.mk(8, 9, null, null);
      const r2 = await changeQueue(db, { kind: 'move', matchId: named, version: (await row(db, named)).version, toTableId: 't3', toIndex: 1 }, 'admin1@example.test');
      expect(r2).toMatchObject({ ok: true, value: { changed: true } });
      expect((await row(db, named)).tableId).toBe('t3'); // kept where the admin put it
      expect((await row(db, named)).queuePosition).toBe(2);
      expect((await row(db, blockedHead)).tableId).toBe('t1'); // the blocked head stays
      expect((await db.select().from(auditEntries)).filter((e) => e.what === 'queue.swap_blocked_head')).toEqual([]);
    } finally { await cleanup(); }
  }, 120000);
  it('TAB-003 AC3: a match with an unknown player is left out of the swap', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      await w.mk(0, 2, 't2', 0, 'in_play');
      const blocked = await w.mk(0, 1, 't1', 1);
      await w.mk(4, 5, 't3', 1);
      const waiting = randomUUID(); // a playoff match whose second player is not known yet
      const [any] = await db.select().from(matches).where(eq(matches.id, blocked));
      await db.insert(matches).values({ id: waiting, divisionId: any.divisionId, groupId: any.groupId, stage: 'group', round: 1, playerAId: any.playerBId, playerBId: null, tableId: 't3', queuePosition: 2, status: 'scheduled', bestOf: 3 });
      const res = await tablesService.dealQueues(db);
      expect(res.swapped).toEqual([]);
      expect((await row(db, waiting)).tableId).toBe('t3');
      expect((await row(db, blocked)).tableId).toBe('t1');
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-003 AC3: a match with an unknown player that heads its queue keeps its place, so the match behind it is not the head and is the ready match of the swap', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      await w.mk(0, 2, 't2', 0, 'in_play');
      const blocked = await w.mk(0, 1, 't1', 1); // head of t1: blocked by player 0
      const unknown = randomUUID(); // head of t3 and waiting for its second player
      const [any] = await db.select().from(matches).where(eq(matches.id, blocked));
      await db.insert(matches).values({ id: unknown, divisionId: any.divisionId, groupId: any.groupId, stage: 'group', round: 1, playerAId: any.playerBId, playerBId: null, tableId: 't3', queuePosition: 1, status: 'scheduled', bestOf: 3 });
      const ready = await w.mk(8, 9, 't3', 2); // behind the unknown head: ready, and not a head
      const res = await tablesService.dealQueues(db);
      expect(res.swapped!.map((x) => [x.blockedMatchId, x.readyMatchId])).toEqual([[blocked, ready]]);
      expect((await row(db, unknown)).tableId).toBe('t3'); // the unknown head is never moved away
      expect((await row(db, unknown)).queuePosition).toBe(1);
      expect((await row(db, ready)).tableId).toBe('t1');
      expect((await row(db, blocked)).tableId).toBe('t3');
    } finally { await cleanup(); }
  }, 60000);
});
