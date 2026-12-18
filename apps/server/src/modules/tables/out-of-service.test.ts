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

type Status = 'scheduled' | 'called' | 'in_play';

async function world(db: Db, tableCount = 3) {
  await db.insert(tournaments).values({ id: 'current', name: 'Slovak Open 2026', date: '2026-12-29', venue: 'Bratislava', status: 'Running', refereePinHash: 'dummyhash' });
  for (let i = 1; i <= tableCount; i++) await db.insert(tables).values({ id: `t${i}`, tournamentId: 'current', label: `Stôl ${i}` });
  const divId = randomUUID();
  await db.insert(divisions).values({ id: divId, tournamentId: 'current', name: 'Divízia', stage: 'group_stage' });
  const groupId = randomUUID();
  await db.insert(groups).values({ id: groupId, divisionId: divId, name: 'A', locked: true });
  const pids: string[] = [];
  for (let i = 0; i < 20; i++) {
    const id = randomUUID();
    pids.push(id);
    await db.insert(players).values({ tournamentId: 'current', id, name: `Hráč ${i}`, age: 30, sex: 'M', divisionId: divId, personalTokenHash: `h-${id}` });
  }
  let next = 0;
  /** A match between two fresh players. */
  const mk = async (tableId: string | null, pos: number | null, status: Status = 'scheduled') => {
    const id = randomUUID();
    await db.insert(matches).values({ id, divisionId: divId, groupId, stage: 'group', round: 1, playerAId: pids[next++], playerBId: pids[next++], tableId, queuePosition: pos, status, bestOf: 3 });
    return id;
  };
  return { mk };
}

const row = async (db: Db, id: string) => (await db.select().from(matches).where(eq(matches.id, id)))[0];
const seqOf = async (db: Db) => new Map((await db.select().from(tables)).map((t) => [t.id, t.eventSeq]));

describe('TAB-001 AC3: a table out of service gives its queue back to the pool', () => {
  it('TAB-001 AC3: waiting and called matches are dealt to other tables, a match in play stays, events on every table that changed, audited per match', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const playing = await w.mk('t1', 1, 'in_play');
      const called = await w.mk('t1', 2, 'called'); const q2 = await w.mk('t1', 3); const q3 = await w.mk('t1', 4);
      const other = await w.mk('t2', 1, 'called');
      const before = await seqOf(db);
      const versionBefore = (await row(db, called)).version;

      const updated = await tablesService.updateTable(db, 't1', { status: 'out_of_service' }, 'admin1@example.test');
      expect(updated.status).toBe('out_of_service');

      expect((await row(db, playing)).tableId).toBe('t1');
      expect((await row(db, playing)).status).toBe('in_play');
      for (const id of [called, q2, q3]) {
        const m = await row(db, id);
        expect(['t2', 't3']).toContain(m.tableId);
        expect(m.queuePosition).not.toBeNull();
      }
      expect((await row(db, called)).version).toBeGreaterThan(versionBefore);
      // The old call at t1 is gone; only a table's first match is called.
      const t2 = (await db.select().from(matches).where(eq(matches.tableId, 't2'))).sort((a, b) => (a.queuePosition ?? 0) - (b.queuePosition ?? 0));
      expect(t2[0].id).toBe(other);
      expect(t2.slice(1).every((m) => m.status === 'scheduled')).toBe(true);
      const t3 = (await db.select().from(matches).where(eq(matches.tableId, 't3'))).sort((a, b) => (a.queuePosition ?? 0) - (b.queuePosition ?? 0));
      expect(t3.length).toBeGreaterThan(0);
      expect(t3.map((m) => m.status)).toEqual(['called', ...t3.slice(1).map(() => 'scheduled')]);
      expect(t2.length + t3.length).toBe(4); // other + the three released, none lost

      // TAB-001 item 3: the group moved to the least busy in-service table (t2, the lower id of two equal);
      // t3, with nothing to play, took the group's ready matches as a table that runs out (RUL-012 item 6).
      expect((await db.select().from(groups))[0].tableId).toBe('t2');
      const after = await seqOf(db);
      expect(after.get('t1')).toBe(before.get('t1')! + 2); // the status event and the queue event
      expect(after.get('t3')).toBe(before.get('t3')! + 2); // the queue event and the match event (its first match was called)
      // t2 kept its called head and got the group: one queue event (TAB-007 item 5).
      expect(after.get('t2')).toBe(before.get('t2')! + 1);
      const audit = (await db.select().from(auditEntries)).filter((e) => e.what === 'table.release_match');
      expect(audit.map((e) => e.matchId).sort()).toEqual([called, q2, q3].sort());
      expect((await db.select().from(auditEntries)).some((e) => e.what === 'table.update' && e.who === 'admin1@example.test')).toBe(true);
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-001 AC3: the released matches are never dealt back to the table, wait in the pool when the other queues are full, and a table back in service takes them as a table that runs out', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db, 2);
      const a = await w.mk('t1', 1); const b = await w.mk('t1', 2);
      const full = [await w.mk('t2', 1, 'called'), await w.mk('t2', 2), await w.mk('t2', 3)];
      await tablesService.updateTable(db, 't1', { status: 'out_of_service' });
      for (const id of [a, b]) {
        const m = await row(db, id);
        expect([m.tableId, m.queuePosition, m.status]).toEqual([null, null, 'scheduled']);
      }
      expect((await row(db, full[0])).status).toBe('called');
      // The group now belongs to t2. Back in service, t1 gets no group back (TAB-001 item 3 Default); the group has not
      // started, so there is nothing it may take yet.
      expect((await db.select().from(groups))[0].tableId).toBe('t2');
      await tablesService.updateTable(db, 't1', { status: 'free' });
      expect((await row(db, a)).tableId).toBeNull();
      // Once the group is in play, t2's queue has room again (its own table, RUL-012 item 5), and t1, which has run
      // out, takes ready matches of the group in play, from the pool or from t2's queue (RUL-012 item 6).
      await db.update(matches).set({ status: 'in_play' }).where(eq(matches.id, full[0]));
      await tablesService.dealQueues(db);
      const back = [await row(db, a), await row(db, b)];
      expect(back.every((m) => m.tableId === 't1' || m.tableId === 't2')).toBe(true);
      const t1 = (await db.select().from(matches).where(eq(matches.tableId, 't1'))).sort((x, y) => (x.queuePosition ?? 0) - (y.queuePosition ?? 0));
      expect(t1.length).toBeGreaterThan(0);
      expect(t1[0].status).toBe('called');
      expect(t1.some((m) => m.id === full[0])).toBe(false); // the match in play stays at t2
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-001 AC3: a match started while the update waits for the queue lock stays on the table', async () => {
    const { db, pool, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const head = await w.mk('t1', 1, 'called'); const second = await w.mk('t1', 2);
      const holder = await pool.connect();
      try {
        await holder.query('BEGIN');
        await holder.query("SELECT pg_advisory_xact_lock(hashtext('deal-table-queues:' || (select id from tournaments order by id limit 1)))");
        const pending = tablesService.updateTable(db, 't1', { status: 'out_of_service' });
        for (let i = 0; i < 200; i++) {
          const { rows } = await holder.query("SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND NOT granted AND database = (SELECT oid FROM pg_database WHERE datname = current_database())");
          if (rows.length > 0) break;
          await new Promise((r) => setTimeout(r, 25));
        }
        await holder.query(`UPDATE matches SET status = 'in_play', version = version + 1 WHERE id = '${head}'`);
        await holder.query('COMMIT');
        await pending;
      } finally { holder.release(); }
      expect((await row(db, head)).tableId).toBe('t1');
      expect((await row(db, head)).status).toBe('in_play');
      expect((await row(db, second)).tableId).not.toBe('t1');
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-001 AC2: marking a table out of service when it is already out, or changing only its label, releases nothing and sends no queue event', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      await w.mk('t2', 1);
      await tablesService.updateTable(db, 't1', { status: 'out_of_service' });
      const before = await seqOf(db);
      await tablesService.updateTable(db, 't1', { status: 'out_of_service' });
      await tablesService.updateTable(db, 't2', { label: 'Hlavný stôl' });
      const after = await seqOf(db);
      expect(after.get('t1')).toBe(before.get('t1'));
      expect(after.get('t2')).toBe(before.get('t2')! + 1); // the label event only
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-001 AC2: back in service with a match still in play stores in_play and refills; free by hand from in_play is refused', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db, 2);
      await w.mk('t1', 1, 'in_play');
      await w.mk('t2', 1, 'called');
      await db.update(tables).set({ status: 'in_play' }).where(eq(tables.id, 't1'));
      // A table in play cannot be freed by hand.
      await expect(tablesService.updateTable(db, 't1', { status: 'free' })).rejects.toMatchObject({ status: 409 });
      expect((await db.select().from(tables).where(eq(tables.id, 't1')))[0].status).toBe('in_play');

      // Marked out of service by mistake: the match stays, and the admin can undo it.
      await tablesService.updateTable(db, 't1', { status: 'out_of_service' });
      const waiting = await w.mk(null, null);
      const before = await seqOf(db);
      const back = await tablesService.updateTable(db, 't1', { status: 'free' });
      expect(back.status).toBe('in_play'); // the match is still being played there
      expect((await row(db, waiting)).tableId).not.toBeNull(); // the refill dealt it
      const after = await seqOf(db);
      expect(after.get('t1')).toBe(before.get('t1')! + 2); // the status event and the queue event

      // With no match in play, free is stored as asked.
      await tablesService.updateTable(db, 't2', { status: 'out_of_service' });
      expect((await tablesService.updateTable(db, 't2', { status: 'free' })).status).toBe('free');
    } finally { await cleanup(); }
  }, 60000);
});
