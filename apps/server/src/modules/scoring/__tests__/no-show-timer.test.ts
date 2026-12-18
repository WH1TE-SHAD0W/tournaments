import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import type { Db } from '../../../lib/db.js';
import { tournaments } from '../../tournament/schema.js';
import { resolveNoShowMinutes, updateTournamentSchema } from '../../tournament/validation.js';
import { players } from '../../registration/schema.js';
import { divisions } from '../../divisions/schema.js';
import { groups } from '../../divisions/group-schema.js';
import { tables } from '../../tables/schema.js';
import { tablesService } from '../../tables/service.js';
import { changeQueue } from '../../tables/queue-service.js';
import { matches } from '../schema.js';
import { listRefereeMatches } from '../service.js';

async function world(db: Db, settings?: string) {
  await db.insert(tournaments).values({ id: 'current', name: 'Slovak Open 2026', date: '2026-12-29', venue: 'Bratislava', status: 'Running', refereePinHash: 'dummyhash', ...(settings ? { settings } : {}) });
  await db.insert(tables).values([{ id: 't1', tournamentId: 'current', label: 'Stôl 1' }, { id: 't2', tournamentId: 'current', label: 'Stôl 2' }]);
  const divId = randomUUID();
  await db.insert(divisions).values({ id: divId, tournamentId: 'current', name: 'Divízia', stage: 'group_stage' });
  const groupId = randomUUID();
  await db.insert(groups).values({ id: groupId, divisionId: divId, name: 'A', locked: true });
  const pids: string[] = [];
  for (let i = 0; i < 8; i++) {
    const id = randomUUID();
    pids.push(id);
    await db.insert(players).values({ tournamentId: 'current', id, name: `Hráč ${i}`, age: 30, sex: 'M', divisionId: divId, personalTokenHash: `h-${id}` });
  }
  let next = 0;
  const mk = async (tableId: string, pos: number, status: 'scheduled' | 'called' | 'in_play') => {
    const id = randomUUID();
    await db.insert(matches).values({ id, divisionId: divId, groupId, stage: 'group', round: 1, playerAId: pids[next++], playerBId: pids[next++], tableId, queuePosition: pos, status, bestOf: 3 });
    return id;
  };
  return { mk };
}

const find = async (db: Db, id: string) => {
  const list = await listRefereeMatches(db);
  return [...list.tables.flatMap((t) => t.matches), ...list.rest].find((m) => m.id === id)!;
};

describe('SCO-011 AC1: the no-show timer starts when a match is called', () => {
  it('SCO-011 AC1: a called match shows when it was called and when the timer runs out, 10 minutes later by default; other matches show none', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const called = await w.mk('t1', 1, 'called');
      const queued = await w.mk('t1', 2, 'scheduled');
      const live = await w.mk('t2', 1, 'in_play');
      await db.execute(sql`UPDATE matches SET updated_at = '2026-12-01T09:00:00Z' WHERE id = ${called}`);
      const m = await find(db, called);
      expect(typeof m.calledAt).toBe('string'); // raw timestamps would be text; this is an ISO time we made
      expect(m.calledAt).toBe('2026-12-01T09:00:00.000Z');
      expect(m.noShowAt).toBe('2026-12-01T09:10:00.000Z');
      for (const id of [queued, live]) {
        const other = await find(db, id);
        expect([other.calledAt, other.noShowAt]).toEqual([null, null]);
      }
    } finally { await cleanup(); }
  }, 60000);

  it('SCO-011 AC1: the timer is a tournament setting; a missing or invalid value gives 10 minutes', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db, JSON.stringify({ noShowMinutes: 3 }));
      const called = await w.mk('t1', 1, 'called');
      await db.execute(sql`UPDATE matches SET updated_at = '2026-12-01T09:00:00Z' WHERE id = ${called}`);
      expect((await find(db, called)).noShowAt).toBe('2026-12-01T09:03:00.000Z');
      await db.update(tournaments).set({ settings: JSON.stringify({ noShowMinutes: 90 }) }).where(eq(tournaments.id, 'current'));
      expect((await find(db, called)).noShowAt).toBe('2026-12-01T09:10:00.000Z');
    } finally { await cleanup(); }
  }, 60000);

  it('SCO-011 AC1: the setting accepts 1 to 60 whole minutes and nothing else', () => {
    const parse = (v: unknown) => updateTournamentSchema.safeParse({ settings: { noShowMinutes: v } }).success;
    expect([parse(1), parse(60), parse(10)]).toEqual([true, true, true]);
    expect([parse(0), parse(61), parse(2.5), parse('5'), parse(-1)]).toEqual([false, false, false, false, false]);
    expect(resolveNoShowMinutes(undefined)).toBe(10);
    expect(resolveNoShowMinutes('not json')).toBe(10);
    expect(resolveNoShowMinutes(JSON.stringify({ noShowMinutes: 0 }))).toBe(10);
    expect(resolveNoShowMinutes(JSON.stringify({ noShowMinutes: 25 }))).toBe(25);
  });

  it('SCO-011 AC1: a called match keeps its timer when nothing changes, and a called match moved to another table restarts it', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const called = await w.mk('t1', 1, 'called');
      await db.execute(sql`UPDATE matches SET updated_at = '2026-12-01T09:00:00Z' WHERE id = ${called}`);
      await tablesService.dealQueues(db); // refill and call: the head is already called
      expect((await find(db, called)).calledAt).toBe('2026-12-01T09:00:00.000Z');

      const version = (await db.select().from(matches).where(eq(matches.id, called)))[0].version;
      const res = await changeQueue(db, { kind: 'move', matchId: called, version, toTableId: 't2', toIndex: 0 });
      expect(res.ok).toBe(true);
      const moved = await find(db, called);
      expect(moved.status).toBe('called');
      expect(new Date(moved.calledAt!).getTime()).toBeGreaterThan(new Date('2026-12-01T09:00:00Z').getTime());
      expect(new Date(moved.noShowAt!).getTime() - new Date(moved.calledAt!).getTime()).toBe(10 * 60_000);
    } finally { await cleanup(); }
  }, 60000);
});
