import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { createTestDatabase } from '../../lib/test-db.js';
import type { Db } from '../../lib/db.js';
import { tournaments } from '../tournament/schema.js';
import { players } from '../registration/schema.js';
import { divisions } from '../divisions/schema.js';
import { groups } from '../divisions/group-schema.js';
import { createDivisionsService } from '../divisions/service.js';
import { groupMemberships } from '../divisions/group-schema.js';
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
  await db.insert(groups).values({ id: groupId, divisionId: divId, name: 'A', locked: true });
  const pids: string[] = [];
  for (let i = 0; i < 12; i++) {
    const id = randomUUID();
    pids.push(id);
    await db.insert(players).values({ tournamentId: 'current', id, name: `Hráč ${i}`, age: 30, sex: 'M', divisionId: divId, personalTokenHash: `h-${id}` });
  }
  const mk = async (a: number, b: number, tableId: string | null, pos: number | null, status: Status = 'scheduled') => {
    const id = randomUUID();
    await db.insert(matches).values({ id, divisionId: divId, groupId, stage: 'group', round: 1, playerAId: pids[a], playerBId: pids[b], tableId, queuePosition: pos, status, bestOf: 3 });
    return id;
  };
  return { divId, groupId, pids, mk };
}

const row = async (db: Db, id: string) => (await db.select().from(matches).where(eq(matches.id, id)))[0];
const seqOf = async (db: Db) => new Map((await db.select().from(tables)).map((t) => [t.id, t.eventSeq]));

describe('TAB-005 AC1: the current match of a table is called', () => {
  it('TAB-005 AC1: the first queued match of each in-service table is called, the rest stay scheduled; call time is updated_at, audited with the match id', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const a1 = await w.mk(0, 1, 't1', 1); const a2 = await w.mk(2, 3, 't1', 2);
      const b1 = await w.mk(4, 5, 't2', 3); // a queue that starts at 3: the head is the lowest position
      const before = await row(db, a1);
      await new Promise((r) => setTimeout(r, 20));
      const result = await tablesService.callCurrent(db);
      expect(result.called.map((c) => c.matchId).sort()).toEqual([a1, b1].sort());
      const after = await row(db, a1);
      expect(after.status).toBe('called');
      expect(after.version).toBe(before.version + 1);
      expect(after.updatedAt.getTime()).toBeGreaterThan(before.updatedAt.getTime());
      expect((await row(db, a2)).status).toBe('scheduled');
      expect((await row(db, b1)).status).toBe('called');
      const audit = (await db.select().from(auditEntries)).filter((e) => e.what === 'match.call');
      expect(audit.map((e) => e.matchId).sort()).toEqual([a1, b1].sort());
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-005 AC1: locking a division calls the head of every table it dealt into, with a queue event and a match event per table', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await db.insert(tournaments).values({ id: 'current', name: 'Slovak Open 2026', date: '2026-12-29', venue: 'Bratislava', status: 'Running', refereePinHash: 'dummyhash' });
      for (let i = 1; i <= 2; i++) await db.insert(tables).values({ id: `t${i}`, tournamentId: 'current', label: `Stôl ${i}` });
      const divId = randomUUID();
      await db.insert(divisions).values({ id: divId, tournamentId: 'current', name: 'Divízia', stage: 'pool' });
      const groupId = randomUUID();
      await db.insert(groups).values({ id: groupId, divisionId: divId, name: 'A' });
      for (let i = 0; i < 4; i++) {
        const pid = randomUUID();
        await db.insert(players).values({ tournamentId: 'current', id: pid, name: `Hráč ${i}`, age: 30, sex: 'M', divisionId: divId, personalTokenHash: `h-${pid}` });
        await db.insert(groupMemberships).values({ id: randomUUID(), groupId, playerId: pid, position: i + 1 });
      }
      await createDivisionsService().lockDivisionGroupsAndGenerateFixtures(db, divId);
      const queued = await db.select().from(matches).where(eq(matches.divisionId, divId));
      // The one group plays on t1 (RUL-012 item 1); t2 has nothing until the group is in play (RUL-012 item 6).
      const q = queued.filter((m) => m.tableId === 't1').sort((a, b) => (a.queuePosition ?? 0) - (b.queuePosition ?? 0));
      expect(q.map((m) => m.status)).toEqual(['called', 'scheduled', 'scheduled']);
      expect(queued.some((m) => m.tableId === 't2')).toBe(false);
      const seq = await seqOf(db);
      expect([seq.get('t1'), seq.get('t2')]).toEqual([2, 0]);
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-005 AC1: a table with a match in play, an out-of-service table and an empty table call nobody', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db, 4);
      await w.mk(0, 1, 't1', 1, 'in_play'); const a2 = await w.mk(2, 3, 't1', 2);
      const b1 = await w.mk(4, 5, 't2', 1);
      await db.update(tables).set({ status: 'out_of_service' }).where(eq(tables.id, 't2'));
      const result = await tablesService.callCurrent(db);
      expect(result.called).toEqual([]);
      expect((await row(db, a2)).status).toBe('scheduled');
      expect((await row(db, b1)).status).toBe('scheduled');
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-005 AC1 & SCO-011 AC1: a head that is already called is not called again: nothing written, no audit, no event, timer not restarted', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const a1 = await w.mk(0, 1, 't1', 1);
      await tablesService.callCurrent(db);
      const first = await row(db, a1);
      const seq = await seqOf(db);
      await new Promise((r) => setTimeout(r, 20));
      expect((await tablesService.callCurrent(db)).called).toEqual([]);
      const again = await row(db, a1);
      expect([again.version, again.updatedAt.getTime()]).toEqual([first.version, first.updatedAt.getTime()]);
      expect((await db.select().from(auditEntries)).filter((e) => e.what === 'match.call')).toHaveLength(1);
      expect(await seqOf(db)).toEqual(seq);
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-005 AC1: a standalone call sends one match refresh event on each table where it called', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      await w.mk(0, 1, 't1', 1); await w.mk(2, 3, 't2', 1);
      const before = await seqOf(db);
      await tablesService.callCurrent(db);
      const after = await seqOf(db);
      expect(after.get('t1')).toBe(before.get('t1')! + 1);
      expect(after.get('t2')).toBe(before.get('t2')! + 1);
      expect(after.get('t3')).toBe(before.get('t3'));
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-005 AC1 & RUL-013: a head whose player is in play at another table is not called; of two heads that share a player the lower table id is called', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db, 4);
      await w.mk(0, 1, 't1', 1, 'in_play');
      const blocked = await w.mk(1, 2, 't2', 1); // player 1 is playing at t1
      const first = await w.mk(3, 4, 't3', 1); // players 3 and 4 also head t4: t3 has the lower id
      const second = await w.mk(4, 5, 't4', 1);
      await tablesService.callCurrent(db);
      expect((await row(db, blocked)).status).toBe('scheduled');
      expect((await row(db, first)).status).toBe('called');
      expect((await row(db, second)).status).toBe('scheduled');
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-005 AC1: two concurrent calls call a match once', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const a1 = await w.mk(0, 1, 't1', 1);
      const results = await Promise.all([tablesService.callCurrent(db), tablesService.callCurrent(db), tablesService.callCurrent(db)]);
      expect(results.flatMap((r) => r.called)).toHaveLength(1);
      expect((await row(db, a1)).version).toBe(2);
      expect((await db.select().from(auditEntries)).filter((e) => e.what === 'match.call')).toHaveLength(1);
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-005 AC1: a refill that adds a match behind an already called head leaves that head untouched', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db, 1);
      const a1 = await w.mk(0, 1, 't1', 1, 'called');
      const waiting = await w.mk(2, 3, null, null);
      const calledBefore = await row(db, a1);
      await tablesService.dealQueues(db);
      expect((await row(db, waiting)).tableId).toBe('t1');
      const after = await row(db, a1);
      expect([after.status, after.version, after.updatedAt.getTime()]).toEqual(['called', calledBefore.version, calledBefore.updatedAt.getTime()]);
      expect((await row(db, waiting)).status).toBe('scheduled');
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-005 AC1: when a called head is moved behind another match, another table\'s first match that was blocked by its player is called', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db, 4);
      const x = await w.mk(0, 1, 't1', 1); await w.mk(8, 9, 't1', 2);
      const z = await w.mk(2, 3, 't2', 1);
      const blocked = await w.mk(1, 7, 't4', 1); // player 1 is in x
      await tablesService.callCurrent(db);
      expect((await row(db, x)).status).toBe('called');
      expect((await row(db, blocked)).status).toBe('scheduled');

      const res = await changeQueue(db, { kind: 'move', matchId: x, version: (await row(db, x)).version, toTableId: 't2', toIndex: 1 });
      expect(res.ok).toBe(true);
      expect((await row(db, x)).status).toBe('scheduled');
      expect((await row(db, z)).status).toBe('called');
      expect((await row(db, blocked)).status).toBe('called');
      // The answer shows the new head that was called but not moved, with its raised version.
      if (res.ok) {
        const shown = res.value.matches.find((m) => m.id === blocked);
        expect(shown).toMatchObject({ status: 'called', version: (await row(db, blocked)).version });
      }
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-005 AC1: when a queue loses its first match without a new deal, its next match is called', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db, 2);
      const first = await w.mk(0, 1, 't1', 1, 'called'); const next = await w.mk(2, 3, 't1', 2);
      await db.delete(matches).where(eq(matches.id, first));
      const result = await tablesService.dealQueues(db);
      expect(result.assigned).toEqual([]);
      expect((await row(db, next)).status).toBe('called');
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-005 AC1: a called match moved to the front of a table with a match in play becomes scheduled', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      await w.mk(0, 1, 't1', 1, 'in_play'); await w.mk(2, 3, 't1', 2);
      const called = await w.mk(4, 5, 't2', 1, 'called');
      const res = await changeQueue(db, { kind: 'move', matchId: called, version: 1, toTableId: 't1', toIndex: 0 });
      expect(res.ok).toBe(true);
      const m = await row(db, called);
      expect([m.tableId, m.status]).toEqual(['t1', 'scheduled']);
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-005 AC1 & RUL-013 items 3 and 4: of two new first matches that share a player the table with the lower id is called, whatever the labels; the other table swaps its head with the match behind it', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db, 0);
      await db.insert(tables).values([
        { id: 'a', tournamentId: 'current', label: 'Stôl 2' },
        { id: 'b', tournamentId: 'current', label: 'Stôl 1' }, // first in label order, second by id
      ]);
      const headA = await w.mk(1, 2, 'a', 1);
      const headB = await w.mk(2, 3, 'b', 1); // shares player 2 with the head of a
      const behindB = await w.mk(8, 9, 'b', 2); // behind b: its own queue is looked at first (RUL-013 item 4)
      const result = await tablesService.dealQueues(db);
      expect((await row(db, headA)).status).toBe('called');
      expect((await row(db, headB)).status).toBe('scheduled');
      expect(result.swapped?.map((x) => [x.tableId, x.blockedMatchId, x.readyMatchId, x.fromTableId])).toEqual([['b', headB, behindB, 'b']]);
      expect((await row(db, behindB)).status).toBe('called');
      expect(result.blocked).toEqual([]);
      // A second refill changes nothing.
      const seq = await seqOf(db);
      const again = await tablesService.dealQueues(db);
      expect(again.called).toEqual([]);
      expect(await seqOf(db)).toEqual(seq);
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-005 AC1: a head is blocked by a player of any called match, also one that is not a head', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db, 3);
      await w.mk(0, 1, 't1', 1, 'in_play');
      await w.mk(2, 3, 't1', 2, 'called'); // called, but behind a match in play
      const head = await w.mk(3, 4, 't2', 1); // player 3 is in that called match
      await tablesService.callCurrent(db);
      expect((await row(db, head)).status).toBe('scheduled');
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-005 AC1: a head whose rival could not be called is not blocked by it (A and B share a player, B and C share another: A and C are called)', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db, 3);
      const a = await w.mk(0, 1, 't1', 1); const b = await w.mk(1, 2, 't2', 1); const c = await w.mk(2, 3, 't3', 1);
      await tablesService.callCurrent(db);
      expect((await row(db, a)).status).toBe('called');
      expect((await row(db, b)).status).toBe('scheduled');
      expect((await row(db, c)).status).toBe('called');
    } finally { await cleanup(); }
  }, 60000);
});
