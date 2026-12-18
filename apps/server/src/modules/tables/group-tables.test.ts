import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq, isNotNull } from 'drizzle-orm';
import { bergerRounds } from '@tournaments/rules';
import { createTestDatabase } from '../../lib/test-db.js';
import type { Db } from '../../lib/db.js';
import { tournaments } from '../tournament/schema.js';
import { players } from '../registration/schema.js';
import { divisions } from '../divisions/schema.js';
import { groups, groupMemberships } from '../divisions/group-schema.js';
import { matches } from '../scoring/schema.js';
import { auditEntries } from '../audit/schema.js';
import { tables } from './schema.js';
import { tablesService } from './service.js';

const NAMES = ['Ján Novák', 'Peter Kováč', 'Mária Horváthová', 'Zuzana Kováčová', 'Martin Varga', 'Eva Tóthová', 'Tomáš Baláž', 'Lucia Molnárová'];

interface GroupSpec { size: number; tableId?: string | null; assignedAt?: Date }

/**
 * One division in its group stage with groups A, B, C… (synthetic players, Berger matches in the pool, none
 * dealt yet). A group given `tableId` already has its table, as if assigned earlier at `assignedAt`.
 */
async function world(db: Db, tableIds: string[], specs: GroupSpec[]) {
  await db.insert(tournaments).values({ id: 'current', name: 'Slovak Open 2026', date: '2026-12-29', venue: 'Bratislava', status: 'Running', refereePinHash: 'dummyhash' });
  for (const id of tableIds) await db.insert(tables).values({ id, tournamentId: 'current', label: `Stôl ${id}` });
  const divId = randomUUID();
  await db.insert(divisions).values({ id: divId, tournamentId: 'current', name: 'Divízia', stage: 'group_stage' });
  const groupIds: string[] = [];
  const matchIds = new Map<string, string[]>();
  for (const [g, spec] of specs.entries()) {
    const groupId = randomUUID();
    groupIds.push(groupId);
    await db.insert(groups).values({ id: groupId, divisionId: divId, name: String.fromCharCode(65 + g), locked: true, tableId: spec.tableId ?? null, ...(spec.assignedAt ? { updatedAt: spec.assignedAt } : {}) });
    const pids: string[] = [];
    for (let i = 0; i < spec.size; i++) {
      const pid = randomUUID();
      pids.push(pid);
      await db.insert(players).values({ id: pid, name: `${NAMES[i]} ${g + 1}`, age: 30, sex: 'M', divisionId: divId, personalTokenHash: `h-${pid}` });
      await db.insert(groupMemberships).values({ id: randomUUID(), groupId, playerId: pid, position: i + 1 });
    }
    const ids: string[] = [];
    for (const [r, round] of bergerRounds(spec.size).entries()) {
      for (const pair of round) {
        const id = randomUUID();
        ids.push(id);
        await db.insert(matches).values({ id, divisionId: divId, groupId, stage: 'group', round: r + 1, playerAId: pids[pair[0] - 1], playerBId: pids[pair[1] - 1], status: 'scheduled', bestOf: 3 });
      }
    }
    matchIds.set(groupId, ids);
  }
  return { divId, groupIds, matchIds };
}

const tableOfGroup = async (db: Db) => new Map((await db.select().from(groups)).map((g) => [g.id, g.tableId]));
const queuedOn = async (db: Db, tableId: string) =>
  (await db.select().from(matches).where(eq(matches.tableId, tableId))).sort((a, b) => (a.queuePosition ?? 0) - (b.queuePosition ?? 0));
const seqOf = async (db: Db) => new Map((await db.select().from(tables)).map((t) => [t.id, t.eventSeq]));

describe('RUL-012 & TAB-007: a group plays all its matches on one table', () => {
  it('RUL-012 AC1 & TAB-007 AC1: groups get tables largest first, each to the table with the lowest load, and the table is stored on the group', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      // A has 6 matches, B 10, C 6. B goes first to t1; A to t2 (load 0); C to t2 (6 < 10), so t1 10 and t2 12.
      const w = await world(db, ['t1', 't2'], [{ size: 4 }, { size: 5 }, { size: 4 }]);
      await tablesService.dealQueues(db);
      const t = await tableOfGroup(db);
      expect([t.get(w.groupIds[0]), t.get(w.groupIds[1]), t.get(w.groupIds[2])]).toEqual(['t2', 't1', 't2']);
      // Every dealt match is on its group's table.
      for (const m of await db.select().from(matches).where(isNotNull(matches.tableId))) expect(m.tableId).toBe(t.get(m.groupId!));
      // Each assignment is audited with the group id.
      const audit = (await db.select().from(auditEntries)).filter((e) => e.what === 'group.assign_table');
      expect(audit.map((e) => (e.after as { groupId: string }).groupId).sort()).toEqual([...w.groupIds].sort());
    } finally { await cleanup(); }
  }, 60000);

  it('RUL-012 AC2 & AC5: a table with two groups queues only its first group, in Berger order, up to its depth; the second waits behind the queue', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db, ['t1', 't2'], [{ size: 4 }, { size: 5 }, { size: 4 }]);
      await tablesService.dealQueues(db);
      const q2 = await queuedOn(db, 't2');
      expect(q2).toHaveLength(3); // depth 3
      expect(q2.every((m) => m.groupId === w.groupIds[0])).toBe(true); // A was assigned to t2 before C
      expect(q2.map((m) => m.id)).toEqual(w.matchIds.get(w.groupIds[0])!.slice(0, 3)); // round 1, then round 2
      expect((await db.select().from(matches).where(eq(matches.groupId, w.groupIds[2]))).every((m) => m.tableId === null)).toBe(true);
      expect(await queuedOn(db, 't1')).toHaveLength(3);
    } finally { await cleanup(); }
  }, 60000);

  it('RUL-012 AC5 & TAB-007 AC1: a table out of service gets no group and no match', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await world(db, ['t1', 't2', 't3'], [{ size: 4 }, { size: 4 }]);
      await db.update(tables).set({ status: 'out_of_service' }).where(eq(tables.id, 't1'));
      await tablesService.dealQueues(db);
      expect([...(await tableOfGroup(db)).values()].sort()).toEqual(['t2', 't3']);
      expect(await queuedOn(db, 't1')).toEqual([]);
    } finally { await cleanup(); }
  }, 60000);

  it('RUL-012 AC6 & TAB-007 AC5: a table that runs out takes the later unstarted group from a busier table; the group\'s table becomes this one, audited, with an event on its channel', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db, ['t1', 't2'], [
        { size: 4, tableId: 't1', assignedAt: new Date('2026-12-29T08:00:00Z') },
        { size: 4, tableId: 't1', assignedAt: new Date('2026-12-29T08:01:00Z') },
      ]);
      const before = await seqOf(db);
      await tablesService.dealQueues(db, { actorWho: 'admin1@example.test' });
      const t = await tableOfGroup(db);
      expect(t.get(w.groupIds[0])).toBe('t1'); // the group t1 plays first stays
      expect(t.get(w.groupIds[1])).toBe('t2'); // the later one is taken whole
      expect((await queuedOn(db, 't2')).every((m) => m.groupId === w.groupIds[1])).toBe(true);
      expect((await queuedOn(db, 't1')).every((m) => m.groupId === w.groupIds[0])).toBe(true);
      const take = (await db.select().from(auditEntries)).filter((e) => e.what === 'group.take_table');
      expect(take.map((e) => [e.before, e.after])).toEqual([[{ groupId: w.groupIds[1], tableId: 't1' }, { groupId: w.groupIds[1], tableId: 't2' }]]);
      expect((await seqOf(db)).get('t2')!).toBeGreaterThan(before.get('t2')!);
    } finally { await cleanup(); }
  }, 60000);

  it('RUL-012 AC6: with no unstarted group waiting, a table that runs out shares the group in play; the group keeps its table and no busy player is dealt', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db, ['t1', 't2'], [{ size: 4, tableId: 't1' }]);
      const [first] = w.matchIds.get(w.groupIds[0])!;
      await db.update(matches).set({ status: 'in_play', tableId: 't1', queuePosition: 0 }).where(eq(matches.id, first));
      await db.update(tables).set({ status: 'in_play' }).where(eq(tables.id, 't1'));
      const [playing] = await db.select().from(matches).where(eq(matches.id, first));
      await tablesService.dealQueues(db);
      expect((await tableOfGroup(db)).get(w.groupIds[0])).toBe('t1');
      const q2 = await queuedOn(db, 't2');
      expect(q2.length).toBeGreaterThan(0);
      expect(q2.every((m) => m.groupId === w.groupIds[0])).toBe(true);
      const busy = new Set([playing.playerAId, playing.playerBId]);
      expect(busy.has(q2[0].playerAId) || busy.has(q2[0].playerBId)).toBe(false);
      expect((await db.select().from(auditEntries)).some((e) => e.what === 'table.share_group')).toBe(true);
      // Every match of the group is dealt once, on one of its two tables.
      const dealt = (await db.select().from(matches).where(eq(matches.groupId, w.groupIds[0]))).filter((m) => m.tableId);
      expect(new Set(dealt.map((m) => m.id)).size).toBe(dealt.length);
      expect(dealt.every((m) => m.tableId === 't1' || m.tableId === 't2')).toBe(true);
    } finally { await cleanup(); }
  }, 60000);

  it('RUL-012 AC7: a playoff match is not dealt by group: it goes ahead of group matches to the table free soonest', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await world(db, ['t1', 't2'], [{ size: 4, tableId: 't1' }, { size: 4, tableId: 't2' }]);
      await tablesService.dealQueues(db);
      // t2's first match goes into play; then a playoff division deals its final.
      const [onT2] = await queuedOn(db, 't2');
      await db.update(matches).set({ status: 'in_play' }).where(eq(matches.id, onT2.id));
      const divId = randomUUID();
      await db.insert(divisions).values({ id: divId, tournamentId: 'current', name: 'Ženy', stage: 'playoffs' });
      const [a, b] = [randomUUID(), randomUUID()];
      for (const id of [a, b]) await db.insert(players).values({ id, name: `Eva Tóthová ${id.slice(0, 4)}`, age: 30, sex: 'F', divisionId: divId, personalTokenHash: `h-${id}` });
      const final = randomUUID();
      await db.insert(matches).values({ id: final, divisionId: divId, stage: 'playoff', round: 1, playerAId: a, playerBId: b, status: 'scheduled', bestOf: 3 });
      // Free a slot on t1 so the queue has room, then deal.
      await db.update(matches).set({ status: 'completed', tableId: null, queuePosition: null }).where(eq(matches.id, (await queuedOn(db, 't1'))[0].id));
      await tablesService.dealQueues(db);
      const [row] = await db.select().from(matches).where(eq(matches.id, final));
      expect(row.tableId).toBe('t1'); // t1 has no match in play: it is free soonest
      expect((await tableOfGroup(db)).size).toBe(2); // no group moved
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-007 AC7: deleting a table clears its groups\' table and they are assigned again and dealt', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      // Five tables (the minimum to delete one is more than four); group A waits on t5 with nothing dealt yet.
      const w = await world(db, ['t1', 't2', 't3', 't4', 't5'], [{ size: 4, tableId: 't5' }]);
      await db.update(tables).set({ status: 'out_of_service' }).where(eq(tables.id, 't5'));
      await tablesService.deleteTable(db, 't5', 'admin1@example.test');
      const t = (await tableOfGroup(db)).get(w.groupIds[0]);
      expect(t).toBe('t1'); // assigned again (lowest load, lower id)
      expect((await queuedOn(db, 't1')).every((m) => m.groupId === w.groupIds[0])).toBe(true);
      expect(await queuedOn(db, 't1')).toHaveLength(3);
      expect((await db.select().from(auditEntries)).some((e) => e.what === 'group.assign_table')).toBe(true);
    } finally { await cleanup(); }
  }, 60000);
});
