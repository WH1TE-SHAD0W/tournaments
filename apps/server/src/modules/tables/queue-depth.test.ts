import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq, isNotNull } from 'drizzle-orm';
import { bergerRounds } from '@tournaments/rules';
import { createTestDatabase } from '../../lib/test-db.js';
import type { Db } from '../../lib/db.js';
import { tournaments } from '../tournament/schema.js';
import { updateTournamentDetails } from '../tournament/service.js';
import { updateTournamentSchema } from '../tournament/validation.js';
import { players } from '../registration/schema.js';
import { divisions } from '../divisions/schema.js';
import { groups, groupMemberships } from '../divisions/group-schema.js';
import { matches } from '../scoring/schema.js';
import { tables } from './schema.js';
import { tablesService } from './service.js';

const NAMES = ['Ján Novák', 'Peter Kováč', 'Mária Horváthová', 'Zuzana Kováčová', 'Martin Varga', 'Eva Tóthová'];

/** Two divisions of `size` players each in group_stage with Berger matches, undealt, on `tableCount` tables. */
async function seed(db: Db, settings: string, tableCount = 2, size = 6) {
  await db.insert(tournaments).values({
    id: 'current', name: 'Slovak Open 2026', date: '2026-12-29', venue: 'Bratislava', status: 'Running', refereePinHash: 'dummyhash', settings,
  });
  for (let i = 1; i <= tableCount; i++) {
    await db.insert(tables).values({ id: `tbl-${i}`, tournamentId: 'current', label: `Stôl ${i}` });
  }
  for (let d = 0; d < 2; d++) {
    const divId = randomUUID();
    await db.insert(divisions).values({ id: divId, tournamentId: 'current', name: `Divízia ${d + 1}`, stage: 'group_stage' });
    const groupId = randomUUID();
    await db.insert(groups).values({ id: groupId, divisionId: divId, name: 'A', locked: true });
    const ids: string[] = [];
    for (let i = 0; i < size; i++) {
      const pid = randomUUID();
      ids.push(pid);
      await db.insert(players).values({ tournamentId: 'current', id: pid, name: `${NAMES[i]} ${d + 1}`, age: 30, sex: 'M', divisionId: divId, personalTokenHash: `h-${pid}` });
      await db.insert(groupMemberships).values({ id: randomUUID(), groupId, playerId: pid, position: i + 1 });
    }
    for (const [r, round] of bergerRounds(size).entries()) {
      for (const pair of round) {
        await db.insert(matches).values({
          id: randomUUID(), divisionId: divId, groupId, stage: 'group', round: r + 1,
          playerAId: ids[pair[0] - 1], playerBId: ids[pair[1] - 1], status: 'scheduled', bestOf: 3,
        });
      }
    }
  }
}

const queuedCount = async (db: Db) => (await db.select().from(matches).where(isNotNull(matches.tableId))).length;

describe('TAB-003: queues are kept filled to the depth setting', () => {
  it('TAB-003 AC1: the default depth is 3 when the setting is absent', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db, '{}');
      await tablesService.dealQueues(db);
      expect(await queuedCount(db)).toBe(6);
    } finally {
      await cleanup();
    }
  }, 60000);

  it('TAB-003 AC1: a custom depth from tournaments.settings is used', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db, JSON.stringify({ queueDepth: 5 }));
      await tablesService.dealQueues(db);
      expect(await queuedCount(db)).toBe(10);
    } finally {
      await cleanup();
    }
  }, 60000);

  it('TAB-003 AC1: raising the depth refills in the same transaction; lowering removes nothing and later deals wait for room', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db, '{}');
      await tablesService.dealQueues(db);
      expect(await queuedCount(db)).toBe(6);
      const seqBefore = new Map((await db.select().from(tables)).map((t) => [t.id, t.eventSeq]));

      await updateTournamentDetails(db, { settings: { queueDepth: 5 } as unknown as string });
      expect(await queuedCount(db)).toBe(10);
      for (const t of await db.select().from(tables)) expect(t.eventSeq).toBe((seqBefore.get(t.id) ?? 0) + 1);

      await updateTournamentDetails(db, { settings: { queueDepth: 2 } as unknown as string });
      expect(await queuedCount(db)).toBe(10);

      // Finishing one match leaves its table at 4 queued (above depth 2): nothing is dealt.
      const head = (await db.select().from(matches).where(eq(matches.tableId, 'tbl-1'))).sort((a, b) => (a.queuePosition ?? 0) - (b.queuePosition ?? 0))[0];
      await db.update(matches).set({ status: 'completed' }).where(eq(matches.id, head.id));
      expect((await tablesService.dealQueues(db)).assigned).toHaveLength(0);
    } finally {
      await cleanup();
    }
  }, 60000);

  it('TAB-003 AC1: a refill leaves rows it does not change untouched', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db, '{}');
      await tablesService.dealQueues(db);
      const before = new Map((await db.select().from(matches).where(isNotNull(matches.tableId))).map((m) => [m.id, m]));
      await updateTournamentDetails(db, { settings: { queueDepth: 4 } as unknown as string });
      for (const [id, old] of before) {
        const now = (await db.select().from(matches).where(eq(matches.id, id)))[0];
        expect(now.updatedAt.getTime()).toBe(old.updatedAt.getTime());
        expect(now.version).toBe(old.version);
        expect(now.queuePosition).toBe(old.queuePosition);
      }
    } finally {
      await cleanup();
    }
  }, 60000);

  it('TAB-003 AC1: concurrent refills assign each match once and never overfill a queue', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db, '{}');
      const results = await Promise.all([tablesService.dealQueues(db), tablesService.dealQueues(db), tablesService.dealQueues(db)]);
      const ids = results.flatMap((r) => r.assigned.map((a) => a.matchId));
      expect(new Set(ids).size).toBe(ids.length);
      expect(ids).toHaveLength(6);
      for (const tbl of ['tbl-1', 'tbl-2']) {
        const pos = (await db.select().from(matches).where(eq(matches.tableId, tbl))).map((m) => m.queuePosition).sort();
        expect(pos).toEqual([1, 2, 3]);
      }
    } finally {
      await cleanup();
    }
  }, 60000);

  it('TAB-003 AC1: a broken or out-of-range stored value falls back to depth 3 and does not stop dealing', async () => {
    for (const settings of ['not json', JSON.stringify({ queueDepth: 'x' }), JSON.stringify({ queueDepth: 0 }), JSON.stringify({ queueDepth: 2.5 }), JSON.stringify({ queueDepth: 99 })]) {
      const { db, cleanup } = await createTestDatabase();
      try {
        await seed(db, settings);
        await tablesService.dealQueues(db);
        expect(await queuedCount(db)).toBe(6);
      } finally {
        await cleanup();
      }
    }
  }, 120000);

  it('TAB-003 AC1: the update path rejects a queue depth outside 1 to 10', () => {
    expect(updateTournamentSchema.safeParse({ settings: { queueDepth: 0 } }).success).toBe(false);
    expect(updateTournamentSchema.safeParse({ settings: { queueDepth: 11 } }).success).toBe(false);
    expect(updateTournamentSchema.safeParse({ settings: { queueDepth: 1.5 } }).success).toBe(false);
    expect(updateTournamentSchema.safeParse({ settings: { queueDepth: 4 } }).success).toBe(true);
  });

  it('TAB-003 AC1: changing a table from out_of_service to free refills its queue in the same transaction', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db, '{}');
      await db.update(tables).set({ status: 'out_of_service' }).where(eq(tables.id, 'tbl-2'));
      await tablesService.dealQueues(db);
      expect(await queuedCount(db)).toBe(3);

      const updated = await tablesService.updateTable(db, 'tbl-2', { status: 'free' });
      expect(await queuedCount(db)).toBe(6);
      expect((await db.select().from(matches).where(eq(matches.tableId, 'tbl-2'))).length).toBe(3);
      const row = (await db.select().from(tables).where(eq(tables.id, 'tbl-2')))[0];
      expect(updated.eventSeq).toBe(row.eventSeq);
      expect(row.eventSeq).toBe(3); // the status, queue and match events

      // A label-only change does not deal anything.
      await tablesService.updateTable(db, 'tbl-1', { label: 'Hlavný stôl' });
      expect(await queuedCount(db)).toBe(6);
    } finally {
      await cleanup();
    }
  }, 60000);

  it('TAB-003 AC1: adding a table refills in the same transaction and returns the row after the refill', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db, '{}', 1);
      await tablesService.dealQueues(db);
      expect(await queuedCount(db)).toBe(3);

      const created = await tablesService.createTable(db, { tournamentId: 'current', label: 'Stôl 9', status: 'free' });
      expect(await queuedCount(db)).toBe(6);
      const row = (await db.select().from(tables).where(eq(tables.id, created.id)))[0];
      expect(row.eventSeq).toBe(2); // the queue event and the match event (its first match was called)
      expect(created.eventSeq).toBe(2);
    } finally {
      await cleanup();
    }
  }, 60000);

  it('TAB-003 AC1: two concurrent settings updates both survive and the depth change refilled', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db, '{}');
      await tablesService.dealQueues(db);
      await Promise.all([
        updateTournamentDetails(db, { settings: { queueDepth: 5 } as unknown as string }),
        updateTournamentDetails(db, { settings: { approvalMode: true } as unknown as string }),
      ]);
      const stored = JSON.parse((await db.select().from(tournaments).where(eq(tournaments.id, 'current')))[0].settings);
      expect(stored.queueDepth).toBe(5);
      expect(stored.approvalMode).toBe(true);
      expect(await queuedCount(db)).toBe(10);
    } finally {
      await cleanup();
    }
  }, 60000);

  /** Holds the queue advisory lock on a second connection, runs `during` while it is held and waiting, then commits. */
  async function whileLockHeld<T>(
    pool: import('pg').Pool,
    during: (holder: import('pg').PoolClient) => Promise<void>,
    start: () => Promise<T>,
  ): Promise<PromiseSettledResult<T>> {
    const holder = await pool.connect();
    try {
      await holder.query('BEGIN');
      await holder.query("SELECT pg_advisory_xact_lock(hashtext('deal-table-queues:' || (select id from tournaments order by id limit 1)))");
      const pending = start();
      // Wait until the update is really blocked on the advisory lock (fixed order, not timing).
      for (let i = 0; i < 200; i++) {
        const { rows } = await holder.query("SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND NOT granted AND database = (SELECT oid FROM pg_database WHERE datname = current_database())");
        if (rows.length > 0) break;
        await new Promise((r) => setTimeout(r, 25));
      }
      await during(holder);
      await holder.query('COMMIT');
      const [result] = await Promise.allSettled([pending]);
      return result;
    } finally {
      holder.release();
    }
  }

  it('TAB-003 AC1: a table marked out of service while updateTable waits for the lock is compared after the wait, so the update still refills', async () => {
    const { db, pool, cleanup } = await createTestDatabase();
    try {
      await seed(db, '{}');
      await tablesService.dealQueues(db);
      expect(await queuedCount(db)).toBe(6);
      // Free tbl-2's queue so a refill has something to do once it is back in service.
      await db.update(matches).set({ status: 'completed' }).where(eq(matches.tableId, 'tbl-2'));

      const result = await whileLockHeld(
        pool,
        async (holder) => {
          await holder.query("UPDATE tables SET status = 'out_of_service' WHERE id = 'tbl-2'");
        },
        () => tablesService.updateTable(db, 'tbl-2', { status: 'free' }),
      );
      expect(result.status).toBe('fulfilled');
      expect((await db.select().from(matches).where(eq(matches.tableId, 'tbl-2'))).filter((m) => m.status === 'scheduled' || m.status === 'called')).toHaveLength(3);
    } finally {
      await cleanup();
    }
  }, 60000);

  it('TAB-003 AC1: a table deleted while updateTable or deleteTable waits for the lock gives 404, not 500', async () => {
    const { db, pool, cleanup } = await createTestDatabase();
    try {
      await seed(db, '{}', 6);
      const runs: Array<() => Promise<unknown>> = [
        () => tablesService.updateTable(db, 'tbl-6', { status: 'free' }),
        () => tablesService.deleteTable(db, 'tbl-6'),
      ];
      for (const run of runs) {
        await db.insert(tables).values({ id: 'tbl-6', tournamentId: 'current', label: 'Stôl 6' }).onConflictDoNothing();
        const result = await whileLockHeld(
          pool,
          async (holder) => {
            await holder.query("DELETE FROM tables WHERE id = 'tbl-6'");
          },
          run,
        );
        expect(result.status).toBe('rejected');
        expect((result as PromiseRejectedResult).reason).toMatchObject({ status: 404 });
      }
    } finally {
      await cleanup();
    }
  }, 60000);
});
