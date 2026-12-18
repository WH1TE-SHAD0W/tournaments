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

type Status = 'scheduled' | 'called' | 'in_play' | 'completed' | 'walkover' | 'retired' | 'cancelled';

async function world(db: Db, tableCount = 2) {
  await db.insert(tournaments).values({ id: 'current', name: 'Slovak Open 2026', date: '2026-12-29', venue: 'Bratislava', status: 'Running', refereePinHash: 'dummyhash' });
  for (let i = 1; i <= tableCount; i++) await db.insert(tables).values({ id: `t${i}`, tournamentId: 'current', label: `Stôl ${i}` });
  const divId = randomUUID();
  await db.insert(divisions).values({ id: divId, tournamentId: 'current', name: 'Divízia', stage: 'group_stage' });
  const groupId = randomUUID();
  await db.insert(groups).values({ id: groupId, divisionId: divId, name: 'A', locked: true });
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
const tableRow = async (db: Db, id: string) => (await db.select().from(tables).where(eq(tables.id, id)))[0];
const seqOf = async (db: Db) => new Map((await db.select().from(tables)).map((t) => [t.id, t.eventSeq]));

describe('TAB-003 AC2: when a table finishes a match its queue moves up and the next match is called', () => {
  it('TAB-003 AC2: the table is freed, the next match is called, the queue is refilled to its depth; events on the table, audited with the match id', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      // One table only, so the pool match can only be dealt to t1 (no empty second table to take it).
      const w = await world(db, 1);
      await db.update(tables).set({ status: 'in_play' }).where(eq(tables.id, 't1'));
      const done = await w.mk(0, 1, 't1', 0, 'completed');
      const next = await w.mk(2, 3, 't1', 1);
      const later = await w.mk(4, 5, 't1', 2);
      const pool = await w.mk(6, 7, null, null); // waits in the pool and fills the queue
      const before = await seqOf(db);

      const result = await tablesService.endMatch(db, done, { actorWho: 'admin1@example.test' });

      expect(result.freed).toBe(true);
      expect((await tableRow(db, 't1')).status).toBe('free');
      expect((await row(db, next)).status).toBe('called');
      expect((await row(db, later)).status).toBe('scheduled');
      expect((await row(db, pool)).tableId).toBe('t1');
      const after = await seqOf(db);
      // t1: exactly three events, the table event, the queue event for the match dealt to it and the match event for the call.
      expect(after.get('t1')! - before.get('t1')!).toBe(3);
      const freedAudit = (await db.select().from(auditEntries)).filter((e) => e.what === 'table.free_after_match');
      expect(freedAudit.map((e) => [e.matchId, e.who])).toEqual([[done, 'admin1@example.test']]);
      expect((await db.select().from(auditEntries)).filter((e) => e.what === 'match.call').some((e) => e.matchId === next)).toBe(true);
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-003 AC2: a walkover, a retirement and a cancelled match end the same way; a match that is not finished is refused', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db, 3);
      await db.update(tables).set({ status: 'in_play' }).where(eq(tables.id, 't1'));
      await db.update(tables).set({ status: 'in_play' }).where(eq(tables.id, 't2'));
      await db.update(tables).set({ status: 'in_play' }).where(eq(tables.id, 't3'));
      const w1 = await w.mk(0, 1, 't1', 0, 'walkover'); const n1 = await w.mk(2, 3, 't1', 1);
      const r2 = await w.mk(4, 5, 't2', 0, 'retired'); const n2 = await w.mk(6, 7, 't2', 1);
      const c3 = await w.mk(8, 9, 't3', 0, 'cancelled'); const n3 = await w.mk(10, 11, 't3', 1);
      for (const id of [w1, r2, c3]) await tablesService.endMatch(db, id);
      for (const id of [n1, n2, n3]) expect((await row(db, id)).status).toBe('called');

      const live = await w.mk(12, 13, 't1', 5, 'in_play');
      await expect(tablesService.endMatch(db, live)).rejects.toMatchObject({ status: 409 });
      expect((await row(db, live)).status).toBe('in_play');
      await expect(tablesService.endMatch(db, randomUUID())).rejects.toMatchObject({ status: 404 });
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-003 AC2: a called match ended by walkover at a free table (the normal no-show) frees nothing and the next match is still called', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db, 1);
      // The table is free: only in_play tables are freed by a match ending.
      const noShow = await w.mk(0, 1, 't1', 0, 'walkover');
      const next = await w.mk(2, 3, 't1', 1);
      const result = await tablesService.endMatch(db, noShow);
      expect(result.freed).toBe(false);
      expect((await tableRow(db, 't1')).status).toBe('free');
      expect((await row(db, next)).status).toBe('called');
      expect((await db.select().from(auditEntries)).filter((e) => e.what === 'table.free_after_match')).toEqual([]);
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-003 AC2 & TAB-001 AC2: a match that ends at a table out of service leaves it out of service and calls nobody there', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db, 2);
      await db.update(tables).set({ status: 'out_of_service' }).where(eq(tables.id, 't1'));
      const done = await w.mk(0, 1, 't1', 0, 'completed');
      const waiting = await w.mk(2, 3, 't1', 1); // left on the table by hand; the table is out of service
      const result = await tablesService.endMatch(db, done);
      expect(result.freed).toBe(false);
      expect((await tableRow(db, 't1')).status).toBe('out_of_service');
      expect((await row(db, waiting)).status).toBe('scheduled');
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-003 AC2: repeating the call changes nothing; a table with another match in play is not freed', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db, 2);
      await db.update(tables).set({ status: 'in_play' }).where(eq(tables.id, 't1'));
      const done = await w.mk(0, 1, 't1', 0, 'completed');
      const next = await w.mk(2, 3, 't1', 1);
      await tablesService.endMatch(db, done);
      const first = await row(db, next);
      const seq = await seqOf(db);
      const again = await tablesService.endMatch(db, done);
      expect(again.freed).toBe(false);
      expect(again.called).toEqual([]);
      expect((await row(db, next)).version).toBe(first.version);
      expect(await seqOf(db)).toEqual(seq);

      await db.update(tables).set({ status: 'in_play' }).where(eq(tables.id, 't2'));
      await w.mk(4, 5, 't2', null, 'in_play');
      const odd = await w.mk(6, 7, 't2', 0, 'completed');
      expect((await tablesService.endMatch(db, odd)).freed).toBe(false);
      expect((await tableRow(db, 't2')).status).toBe('in_play');
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-003 AC2: the end of a match waits for the queue lock held by another transaction, then sees what it changed', async () => {
    const { db, pool, cleanup } = await createTestDatabase();
    try {
      const w = await world(db, 2);
      await db.update(tables).set({ status: 'in_play' }).where(eq(tables.id, 't1'));
      const done = await w.mk(0, 1, 't1', 0, 'completed');
      const next = await w.mk(2, 3, 't1', 1);
      const holder = await pool.connect();
      try {
        await holder.query('BEGIN');
        await holder.query("SELECT pg_advisory_xact_lock(hashtext('deal-table-queues:' || (select id from tournaments order by id limit 1)))");
        const pending = tablesService.endMatch(db, done);
        for (let i = 0; i < 200; i++) {
          const { rows } = await holder.query("SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND NOT granted AND database = (SELECT oid FROM pg_database WHERE datname = current_database())");
          if (rows.length > 0) break;
          await new Promise((r) => setTimeout(r, 25));
        }
        // While we hold the lock the end of the match has changed nothing yet.
        expect((await tableRow(db, 't1')).status).toBe('in_play');
        await holder.query(`UPDATE matches SET queue_position = 7 WHERE id = '${next}'`);
        await holder.query('COMMIT');
        await pending;
      } finally { holder.release(); }
      expect((await tableRow(db, 't1')).status).toBe('free');
      expect((await row(db, next)).status).toBe('called');
    } finally { await cleanup(); }
  }, 60000);
});
