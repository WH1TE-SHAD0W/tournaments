import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import pkg from 'pg';
import { eq, sql } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import type { Db } from '../../../lib/db.js';
import { tournaments } from '../../tournament/schema.js';
import { players } from '../../registration/schema.js';
import { auditEntries } from '../../audit/schema.js';
import { divisions } from '../schema.js';
import { groups, groupMemberships } from '../group-schema.js';
import { divisionsService } from '../service.js';

// DIV-003 items 1 and 2: a move locks first and only then reads who is where. Real Postgres; synthetic Slovak names.

const T = 'move-locks-t';
const ADMIN = 'admin@example.test';

async function seed(db: Db) {
  await db.insert(tournaments).values({ id: T, name: 'Vianočný turnaj', date: '2026-12-29', venue: 'Trnava', status: 'Running', refereePinHash: 'dummyhash' });
  await db.insert(divisions).values(['div-a', 'div-b', 'div-c'].map((id) => ({ id, tournamentId: T, name: id, stage: 'started' as const })));
  await db.insert(groups).values(['a', 'b', 'c'].map((x) => ({ id: `grp-${x}`, divisionId: `div-${x}`, name: 'A' })));
}

async function player(db: Db, x: string, position: number) {
  const id = randomUUID();
  await db.insert(players).values({ id, tournamentId: T, name: 'Ján Vlček', age: 30, sex: 'M', status: 'active', source: 'admin', divisionId: `div-${x}`, personalTokenHash: `h-${id}`, arrivedAt: new Date() });
  await db.insert(groupMemberships).values({ id: randomUUID(), groupId: `grp-${x}`, playerId: id, position });
  return id;
}

async function connect(connectionString: string) {
  const client = new pkg.Client({ connectionString });
  await client.connect();
  return client;
}

/** The advisory locks that connections of this test database wait for. */
async function waiting(db: Db): Promise<number> {
  const res = await db.execute(sql`select count(*)::int as n from pg_locks l join pg_stat_activity a on a.pid = l.pid where l.locktype = 'advisory' and not l.granted and a.datname = current_database()`);
  return Number((res.rows[0] as { n: number }).n);
}

async function untilWaiting(db: Db, n: number) {
  for (let i = 0; i < 200; i++) {
    if ((await waiting(db)) >= n) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`never saw ${n} waiting lock(s)`);
}

const LOCK = 'SELECT pg_advisory_xact_lock(hashtext($1))';
const groupsOf = async (db: Db, id: string) => (await db.select({ g: groupMemberships.groupId }).from(groupMemberships).where(eq(groupMemberships.playerId, id))).map((r) => r.g);
const divisionOf = async (db: Db, id: string) => (await db.select({ d: players.divisionId }).from(players).where(eq(players.id, id)))[0]!.d;

describe('DIV-003 AC1, AC2: a move of players locks before it reads', () => {
  it('DIV-003 AC2: a move that waited for another move also waits for the division the player is in now, and sees its groups locked', async () => {
    const { db, connectionString, cleanup } = await createTestDatabase();
    const first = await connect(connectionString);
    const second = await connect(connectionString);
    try {
      await seed(db);
      const W = await player(db, 'a', 1);
      for (const i of [1, 2, 3]) await player(db, 'b', i);

      // The first move, A to B, is under way when the second one, to C, is asked for.
      await first.query('BEGIN');
      await first.query(LOCK, ['division-groups:div-a']);
      await first.query("UPDATE players SET division_id = 'div-b' WHERE id = $1", [W]);
      await first.query("UPDATE group_memberships SET group_id = 'grp-b', position = 4 WHERE player_id = $1", [W]);
      const move = divisionsService.movePlayersDivision(db, { playerId: W, targetDivisionId: 'div-c', targetGroupId: 'grp-c' }, ADMIN);
      let done = false;
      void move.then(() => { done = true; }, () => { done = true; });
      await untilWaiting(db, 1);

      // Division B is being locked: nobody may leave its groups until that is finished.
      await second.query('BEGIN');
      await second.query(LOCK, ['division-groups:div-b']);
      await first.query('COMMIT');
      await new Promise((r) => setTimeout(r, 500));
      expect(done).toBe(false);
      await second.query("UPDATE groups SET locked = true WHERE id = 'grp-b'");
      await second.query("UPDATE divisions SET stage = 'group_stage' WHERE id = 'div-b'");
      await second.query('COMMIT');

      expect(await move).toMatchObject({ movedCount: 1 });
      expect(await divisionOf(db, W)).toBe('div-c');
      expect(await groupsOf(db, W)).toEqual(['grp-c']);
      // The move left a locked group, so it is the relocation's audit entry, from B and not from A.
      const [entry] = await db.select().from(auditEntries).where(eq(auditEntries.playerId, W));
      expect(entry).toMatchObject({ before: { divisionId: 'div-b' }, after: { divisionId: 'div-c' } });
    } finally {
      await first.end().catch(() => undefined);
      await second.end().catch(() => undefined);
      await cleanup();
    }
  });

  it('DIV-003 AC1: two moves of the same players at once both finish, and each player has one division and one group in it', async () => {
    const { db, connectionString, cleanup } = await createTestDatabase();
    const holder = await connect(connectionString);
    try {
      await seed(db);
      const ids = [await player(db, 'a', 1), await player(db, 'a', 2), await player(db, 'a', 3)];
      await holder.query('BEGIN');
      await holder.query(LOCK, ['division-groups:div-a']);
      const moves = [
        divisionsService.movePlayersDivision(db, { playerIds: ids, targetDivisionId: 'div-b', targetGroupId: 'grp-b' }, ADMIN),
        divisionsService.movePlayersDivision(db, { playerIds: [...ids].reverse(), targetDivisionId: 'div-c', targetGroupId: 'grp-c' }, ADMIN),
      ];
      await untilWaiting(db, 2);
      await holder.query('COMMIT');
      expect(await Promise.all(moves)).toEqual([expect.objectContaining({ movedCount: 3 }), expect.objectContaining({ movedCount: 3 })]);
      const last = await divisionOf(db, ids[0]!);
      expect(['div-b', 'div-c']).toContain(last);
      for (const id of ids) {
        expect(await divisionOf(db, id)).toBe(last);
        expect(await groupsOf(db, id)).toEqual([last!.replace('div-', 'grp-')]);
      }
    } finally {
      await holder.end().catch(() => undefined);
      await cleanup();
    }
  });

  it('DIV-003 AC1: a player of another tournament is not found and stays, since the locks are the target tournament\'s', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const W = await player(db, 'a', 1);
      await db.insert(tournaments).values({ id: 'other-t', name: 'Jarný turnaj', date: '2027-03-20', venue: 'Nitra', status: 'Completed', refereePinHash: 'dummyhash' });
      await db.insert(divisions).values({ id: 'div-other', tournamentId: 'other-t', name: 'Muži', stage: 'pool' });
      await expect(divisionsService.movePlayersDivision(db, { playerId: W, targetDivisionId: 'div-other' }, ADMIN)).rejects.toMatchObject({ status: 404, field: 'playerIds' });
      expect(await divisionOf(db, W)).toBe('div-a');
      expect(await groupsOf(db, W)).toEqual(['grp-a']);
    } finally {
      await cleanup();
    }
  });

  it('DIV-003 AC1: an unknown target division is not found and moves nobody', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const W = await player(db, 'a', 1);
      await expect(divisionsService.movePlayersDivision(db, { playerId: W, targetDivisionId: 'div-x' }, ADMIN)).rejects.toMatchObject({ status: 404, field: 'targetDivisionId' });
      expect(await divisionOf(db, W)).toBe('div-a');
    } finally {
      await cleanup();
    }
  });
});

describe('DIV-007 AC1, DIV-008 AC3: a swap locks before it reads', () => {
  it('DIV-007 AC1, DIV-008 AC3: a swap that waited for a move of both players also waits for the division they are in now, and is refused once its groups are locked', async () => {
    const { db, connectionString, cleanup } = await createTestDatabase();
    const first = await connect(connectionString);
    const second = await connect(connectionString);
    try {
      await seed(db);
      await db.insert(groups).values(['a', 'b'].map((x) => ({ id: `grp-${x}2`, divisionId: `div-${x}`, name: 'B' })));
      const P = await player(db, 'a', 1);
      const Q = await player(db, 'a', 2);
      await db.update(groupMemberships).set({ groupId: 'grp-a2' }).where(eq(groupMemberships.playerId, Q));

      // Both players are being moved from A to B, into different groups, when the swap is asked for.
      await first.query('BEGIN');
      await first.query(LOCK, ['division-groups:div-a']);
      await first.query("UPDATE players SET division_id = 'div-b' WHERE id = ANY($1)", [[P, Q]]);
      await first.query("UPDATE group_memberships SET group_id = 'grp-b' WHERE player_id = $1", [P]);
      await first.query("UPDATE group_memberships SET group_id = 'grp-b2' WHERE player_id = $1", [Q]);
      const swap = divisionsService.swapPlayers(db, { player1Id: P, player2Id: Q }, ADMIN).then(() => null, (e: unknown) => e);
      let done = false;
      void swap.then(() => { done = true; });
      await untilWaiting(db, 1);

      // Division B is being locked: its fixtures are made from the groups as they are.
      await second.query('BEGIN');
      await second.query(LOCK, ['division-groups:div-b']);
      await first.query('COMMIT');
      await new Promise((r) => setTimeout(r, 500));
      expect(done).toBe(false);
      await second.query("UPDATE groups SET locked = true WHERE division_id = 'div-b'");
      await second.query('COMMIT');

      expect(await swap).toMatchObject({ status: 409, code: 'MATCH_LOCKED' });
      expect([await groupsOf(db, P), await groupsOf(db, Q)]).toEqual([['grp-b'], ['grp-b2']]);
    } finally {
      await first.end().catch(() => undefined);
      await second.end().catch(() => undefined);
      await cleanup();
    }
  });
});
