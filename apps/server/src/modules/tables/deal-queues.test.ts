import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq, and, inArray, isNotNull } from 'drizzle-orm';
import { createTestDatabase } from '../../lib/test-db.js';
import type { Db } from '../../lib/db.js';
import { tournaments } from '../tournament/schema.js';
import { players } from '../registration/schema.js';
import { divisions } from '../divisions/schema.js';
import { groups, groupMemberships } from '../divisions/group-schema.js';
import { bergerRounds } from '@tournaments/rules';
import { createDivisionsService } from '../divisions/service.js';
import { matches } from '../scoring/schema.js';
import { tables } from './schema.js';
import { tablesService } from './service.js';

const NAMES = ['Ján Novák', 'Peter Kováč', 'Mária Horváthová', 'Zuzana Kováčová', 'Martin Varga', 'Eva Tóthová', 'Tomáš Baláž', 'Lucia Molnárová', 'Michal Szabo', 'Katarína Hudecová'];

async function seed(db: Db, groupSizes: number[], tableCount = 4) {
  await db.insert(tournaments).values({
    id: 'current', name: 'Slovak Open 2026', date: '2026-12-29', venue: 'Bratislava', status: 'Running', refereePinHash: 'dummyhash',
  });
  for (let i = 1; i <= tableCount; i++) {
    await db.insert(tables).values({ id: `tbl-${i}`, tournamentId: 'current', label: `Stôl ${i}` });
  }
  const divisionIds: string[] = [];
  for (const [d, size] of groupSizes.entries()) {
    const divId = randomUUID();
    divisionIds.push(divId);
    await db.insert(divisions).values({ id: divId, tournamentId: 'current', name: `Divízia ${d + 1}`, stage: 'pool' });
    const groupId = randomUUID();
    await db.insert(groups).values({ id: groupId, divisionId: divId, name: 'A' });
    for (let i = 0; i < size; i++) {
      const pid = randomUUID();
      await db.insert(players).values({ id: pid, name: `${NAMES[i]} ${d + 1}`, age: 30, sex: 'M', divisionId: divId, personalTokenHash: `h-${pid}` });
      await db.insert(groupMemberships).values({ id: randomUUID(), groupId, playerId: pid, position: i + 1 });
    }
  }
  return divisionIds;
}

async function lockAll(db: Db, divisionIds: string[]) {
  const service = createDivisionsService();
  for (const id of divisionIds) await service.lockDivisionGroupsAndGenerateFixtures(db, id);
}

/** Puts divisions into group_stage with Berger matches but without dealing (to race or order deals). */
async function startWithoutDealing(db: Db, divisionIds: string[]) {
  for (const id of divisionIds) {
    await db.update(divisions).set({ stage: 'group_stage' }).where(eq(divisions.id, id));
  }
  for (const g of await db.select().from(groups)) {
    const mems = await db.select().from(groupMemberships).where(eq(groupMemberships.groupId, g.id)).orderBy(groupMemberships.position);
    for (const [r, round] of bergerRounds(mems.length).entries()) {
      for (const pair of round) {
        await db.insert(matches).values({
          id: randomUUID(), divisionId: g.divisionId, groupId: g.id, stage: 'group', round: r + 1,
          playerAId: mems[pair[0] - 1].playerId, playerBId: mems[pair[1] - 1].playerId, status: 'scheduled', bestOf: 3,
        });
      }
    }
  }
}

async function queued(db: Db) {
  return db.select().from(matches).where(isNotNull(matches.tableId));
}

describe('TAB-002 & DIV-008: dealing matches into table queues', () => {
  it('TAB-002 AC1 & DIV-008 AC2: locking groups deals matches into every queue up to depth 3, one queue event per table', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const divisionIds = await seed(db, [5, 5]); // 20 matches, 4 tables x 3 = 12 slots
      await lockAll(db, divisionIds);

      const rows = await queued(db);
      expect(rows).toHaveLength(12);
      for (let t = 1; t <= 4; t++) {
        const q = rows.filter((m) => m.tableId === `tbl-${t}`).sort((a, b) => (a.queuePosition ?? 0) - (b.queuePosition ?? 0));
        expect(q.map((m) => m.queuePosition)).toEqual([1, 2, 3]);
      }
      const all = await db.select().from(matches);
      expect(all.filter((m) => m.tableId === null && m.status === 'scheduled')).toHaveLength(8);

      const tableRows = await db.select().from(tables);
      // Division 1 lock emitted its queue events; division 2 lock emitted again for tables that gained matches.
      expect(tableRows.every((t) => t.eventSeq >= 1)).toBe(true);
    } finally {
      await cleanup();
    }
  }, 60000);

  it('TAB-002 AC3: a table freed by a finished match takes the next match from any division and only its queue event fires', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const divisionIds = await seed(db, [5, 5]);
      await lockAll(db, divisionIds);

      const before = await db.select().from(tables);
      const seqBefore = new Map(before.map((t) => [t.id, t.eventSeq]));

      await db.update(matches).set({ status: 'completed' }).where(eq(matches.tableId, 'tbl-2'));

      const result = await tablesService.dealQueues(db);
      expect(result.assigned.length).toBeGreaterThan(0);
      expect(result.assigned.every((a) => a.tableId === 'tbl-2')).toBe(true);
      expect(result.assigned[0].queuePosition).toBe(1);
      expect(result.affectedTableIds).toEqual(['tbl-2']);

      const after = await db.select().from(tables);
      for (const t of after) {
        expect(t.eventSeq).toBe((seqBefore.get(t.id) ?? 0) + (t.id === 'tbl-2' ? 2 : 0)); // `queue` and `match` (a new head was called)
      }

      // A deal with no room left changes nothing and emits nothing.
      const again = await tablesService.dealQueues(db);
      expect(again.assigned).toHaveLength(0);
    } finally {
      await cleanup();
    }
  }, 60000);

  it('TAB-002 AC1: dealing follows the master order, round 1 of every group before round 2', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const divisionIds = await seed(db, [4, 4]);
      await startWithoutDealing(db, divisionIds);
      await tablesService.dealQueues(db);
      const rows = await queued(db);
      expect(rows).toHaveLength(12);
      // 4 tables take the 4 round-1 matches first (2 per group), then round 2.
      expect(rows.filter((m) => m.queuePosition === 1).map((m) => m.round)).toEqual([1, 1, 1, 1]);
      expect(rows.filter((m) => m.queuePosition === 2).every((m) => m.round === 2)).toBe(true);
    } finally {
      await cleanup();
    }
  }, 60000);

  it('TAB-002 AC1: tables out of service get no matches', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const divisionIds = await seed(db, [5]);
      await db.update(tables).set({ status: 'out_of_service' }).where(eq(tables.id, 'tbl-1'));
      await lockAll(db, divisionIds);
      const rows = await queued(db);
      expect(rows.some((m) => m.tableId === 'tbl-1')).toBe(false);
      expect(rows.length).toBeGreaterThan(0);
    } finally {
      await cleanup();
    }
  }, 60000);

  it('TAB-002 AC1: two concurrent deals never assign a match twice or overfill a queue', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const divisionIds = await seed(db, [5, 5]);
      await startWithoutDealing(db, divisionIds);

      const [r1, r2] = await Promise.all([tablesService.dealQueues(db), tablesService.dealQueues(db)]);
      const ids = [...r1.assigned, ...r2.assigned].map((a) => a.matchId);
      expect(new Set(ids).size).toBe(ids.length);
      expect(ids).toHaveLength(12);

      const rows = await db.select().from(matches).where(and(isNotNull(matches.tableId)));
      expect(rows).toHaveLength(12);
      for (let t = 1; t <= 4; t++) {
        const pos = rows.filter((m) => m.tableId === `tbl-${t}`).map((m) => m.queuePosition).sort();
        expect(pos).toEqual([1, 2, 3]);
      }
    } finally {
      await cleanup();
    }
  }, 60000);

  it('RUL-012 AC3 & TAB-002 AC1: while one table finishes matches and another is slow, each newly dealt match fits beside the others and the freed queue stays full', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const divisionIds = await seed(db, [4, 4], 2);
      await startWithoutDealing(db, divisionIds);
      await tablesService.dealQueues(db);

      // Slots shift as heads finish, so only the matches dealt by each call are checked against the others.
      const assertDealtFit = async (matchIds: string[]) => {
        const rows = (await db.select().from(matches).where(isNotNull(matches.tableId))).filter((m) => m.status === 'scheduled' || m.status === 'called');
        const slotOf = (m: (typeof rows)[number]) =>
          rows.filter((o) => o.tableId === m.tableId && (o.queuePosition ?? 0) < (m.queuePosition ?? 0)).length;
        for (const id of matchIds) {
          const m = rows.find((r) => r.id === id)!;
          for (const o of rows) {
            if (o.id === m.id || slotOf(o) !== slotOf(m)) continue;
            const shared = [o.playerAId, o.playerBId].filter((p) => p === m.playerAId || p === m.playerBId);
            expect(shared).toHaveLength(0);
          }
        }
      };
      await assertDealtFit((await queued(db)).map((m) => m.id));

      for (let i = 0; i < 3; i++) {
        const head = (await db.select().from(matches).where(and(eq(matches.tableId, 'tbl-1'), inArray(matches.status, ['scheduled', 'called']))))
          .sort((a, b) => (a.queuePosition ?? 0) - (b.queuePosition ?? 0))[0];
        await db.update(matches).set({ status: 'completed' }).where(eq(matches.id, head.id));
        const dealt = await tablesService.dealQueues(db);
        await assertDealtFit(dealt.assigned.map((x) => x.matchId));
        const t1 = await db.select().from(matches).where(and(eq(matches.tableId, 'tbl-1'), inArray(matches.status, ['scheduled', 'called'])));
        expect(t1).toHaveLength(3);
      }
    } finally {
      await cleanup();
    }
  }, 60000);

  it('TAB-002 AC3: when a whole group is finished, the other division takes the freed tables', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const divisionIds = await seed(db, [4, 4], 2);
      const service = createDivisionsService();
      await service.lockDivisionGroupsAndGenerateFixtures(db, divisionIds[0]);
      await service.lockDivisionGroupsAndGenerateFixtures(db, divisionIds[1]);
      let all = await db.select().from(matches);
      expect(all.filter((m) => m.divisionId === divisionIds[1] && m.tableId !== null)).toHaveLength(0);

      await db.update(matches).set({ status: 'completed' }).where(eq(matches.divisionId, divisionIds[0]));
      const seqBefore = new Map((await db.select().from(tables)).map((t) => [t.id, t.eventSeq]));
      const result = await tablesService.dealQueues(db);
      expect(result.assigned).toHaveLength(6);
      all = await db.select().from(matches);
      expect(all.filter((m) => m.divisionId === divisionIds[1] && m.tableId !== null)).toHaveLength(6);
      for (const t of await db.select().from(tables)) {
        expect(t.eventSeq).toBe((seqBefore.get(t.id) ?? 0) + 2); // `queue` and `match` on each table
      }
    } finally {
      await cleanup();
    }
  }, 60000);

  it('TAB-002 AC1: an in_play match occupies its table, so the queue still holds depth 3 scheduled matches next to it', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const divisionIds = await seed(db, [4], 1);
      await startWithoutDealing(db, divisionIds);
      await tablesService.dealQueues(db);
      const head = (await queued(db)).find((m) => m.queuePosition === 1)!;
      await db.update(matches).set({ status: 'in_play' }).where(eq(matches.id, head.id));
      const result = await tablesService.dealQueues(db);
      // Queue (scheduled) still holds 2 of depth 3, so exactly one more match fits.
      expect(result.assigned).toHaveLength(1);
      expect(result.assigned[0].queuePosition).toBe(4);
      const onTable = await db.select().from(matches).where(eq(matches.tableId, 'tbl-1'));
      expect(onTable.filter((m) => m.status === 'scheduled')).toHaveLength(3);
      expect(onTable.filter((m) => m.status === 'in_play')).toHaveLength(1);
    } finally {
      await cleanup();
    }
  }, 60000);

  it('DIV-008 AC2: rolling back the lock transaction leaves no queue entries and no events', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const divisionIds = await seed(db, [4], 2);
      const service = createDivisionsService();
      await expect(
        db.transaction(async (tx) => {
          await service.lockDivisionGroupsAndGenerateFixtures(tx as unknown as Db, divisionIds[0]);
          const inside = await tx.select().from(matches).where(isNotNull(matches.tableId));
          expect(inside.length).toBeGreaterThan(0);
          throw new Error('rollback');
        }),
      ).rejects.toThrow('rollback');
      expect(await db.select().from(matches)).toHaveLength(0);
      for (const t of await db.select().from(tables)) expect(t.eventSeq).toBe(0);
    } finally {
      await cleanup();
    }
  }, 60000);
});
