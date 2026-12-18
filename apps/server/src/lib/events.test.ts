import { describe, it, expect } from 'vitest';
import pkg from 'pg';
const { Client } = pkg;
import { eq } from 'drizzle-orm';
import { createTestDatabase } from './test-db.js';
import { emit, events, getTableChannel } from './events.js';
import { AppError, ERROR_CODES } from './errors.js';
import { tournaments } from '../modules/tournament/schema.js';
import { divisions } from '../modules/divisions/schema.js';
import { tables } from '../modules/tables/schema.js';
import { matches } from '../modules/scoring/schema.js';
import { liveMatchStates } from '../modules/scoring/live-schema.js';
import type { LiveEvent } from '../modules/live/types.js';

function quoteIdentifier(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`;
}

async function seedLiveMatchFixture(
  db: Awaited<ReturnType<typeof createTestDatabase>>['db'],
  tableIds: string[] = ['table-1'],
) {
  const [tournament] = await db
    .insert(tournaments)
    .values({ id: 'current',
      name: 'Vianočný turnaj',
      date: '2026-12-29',
      venue: 'Bratislava',
      refereePinHash: 'hash',
    })
    .returning();

  const [division] = await db
    .insert(divisions)
    .values({
      id: 'div-1',
      tournamentId: tournament.id,
      name: 'Muži',
    })
    .returning();

  for (let i = 0; i < tableIds.length; i += 1) {
    await db.insert(tables).values({
      id: tableIds[i],
      tournamentId: tournament.id,
      label: String(i + 1),
      eventSeq: 0,
    });
  }

  await db.insert(matches).values({
    id: 'match-1',
    divisionId: division.id,
    round: 1,
    tableId: tableIds[0],
    status: 'in_play',
  });

  await db.insert(liveMatchStates).values({
    matchId: 'match-1',
    currentSet: 1,
    pointsA: 0,
    pointsB: 0,
    firstServer: 'A',
    lastTapSeq: 0,
  });

  return { tournament, division };
}

async function createListenerClient(connectionString: string, channels: string[]) {
  const client = new Client({ connectionString });
  await client.connect();
  const received: Array<{ channel: string; payload: LiveEvent }> = [];

  client.on('notification', (msg) => {
    if (msg.payload) {
      received.push({
        channel: msg.channel,
        payload: JSON.parse(msg.payload) as LiveEvent,
      });
    }
  });

  for (const channel of channels) {
    await client.query(`LISTEN ${quoteIdentifier(channel)}`);
  }

  return { client, received };
}

async function flushNotifications(client: pkg.Client): Promise<void> {
  // Executing a trivial round-trip ensures any pending async notifications on the socket are delivered.
  await client.query('SELECT 1');
  await new Promise((resolve) => setTimeout(resolve, 25));
}

describe('LIV-001: lib/events.emit transactional sequence bump and pg_notify', () => {
  it('LIV-001: formats per-table channel names as table_<id>', () => {
    expect(getTableChannel('table-1')).toBe('table_table-1');
    expect(events.emit).toBe(emit);
  });

  it('LIV-001 AC1: updates live state, bumps table event_seq, and issues pg_notify on table_<id> in one transaction', async () => {
    const { db, connectionString, cleanup } = await createTestDatabase();
    const { client, received } = await createListenerClient(connectionString, [
      getTableChannel('table-1'),
      getTableChannel('table-2'),
    ]);

    try {
      await seedLiveMatchFixture(db, ['table-1', 'table-2']);

      const emittedScore = await db.transaction(async (tx) => {
        await tx
          .update(liveMatchStates)
          .set({ pointsA: 1, lastTapSeq: 1 })
          .where(eq(liveMatchStates.matchId, 'match-1'));

        return events.emit(tx, 'table-1', {
          kind: 'score',
          match: 'match-1',
          sets: [0, 0],
          points: [1, 0],
          server: 'A',
          setIndex: 0,
          timeoutEndsAt: null,
        });
      });

      const emittedRefresh = await db.transaction(async (tx) => {
        return events.emit(tx, 'table-1', {
          kind: 'refresh',
          what: 'queue',
        });
      });

      const emittedTable2 = await db.transaction(async (tx) => {
        return events.emit(tx, 'table-2', {
          kind: 'refresh',
          what: 'match',
        });
      });

      await flushNotifications(client);

      expect(emittedScore).toEqual({
        kind: 'score',
        tournament: expect.any(String),
        table: 'table-1',
        seq: 1,
        match: 'match-1',
        sets: [0, 0],
        points: [1, 0],
        server: 'A',
        setIndex: 0,
        timeoutEndsAt: null,
      });
      expect(emittedRefresh).toEqual({
        kind: 'refresh',
        tournament: expect.any(String),
        table: 'table-1',
        seq: 2,
        what: 'queue',
      });
      expect(emittedTable2).toEqual({
        kind: 'refresh',
        tournament: expect.any(String),
        table: 'table-2',
        seq: 1,
        what: 'match',
      });

      expect(received).toEqual([
        { channel: 'table_table-1', payload: emittedScore },
        { channel: 'table_table-1', payload: emittedRefresh },
        { channel: 'table_table-2', payload: emittedTable2 },
      ]);

      const [liveState] = await db
        .select()
        .from(liveMatchStates)
        .where(eq(liveMatchStates.matchId, 'match-1'));
      expect(liveState.pointsA).toBe(1);
      expect(liveState.lastTapSeq).toBe(1);

      const [t1] = await db.select().from(tables).where(eq(tables.id, 'table-1'));
      const [t2] = await db.select().from(tables).where(eq(tables.id, 'table-2'));
      expect(t1.eventSeq).toBe(2);
      expect(t2.eventSeq).toBe(1);
    } finally {
      await client.end();
      await cleanup();
    }
  });

  it('LIV-001 AC2: rolled-back transaction sends nothing, rolls back live state, and table sequence does not move', async () => {
    const { db, connectionString, cleanup } = await createTestDatabase();
    const { client, received } = await createListenerClient(connectionString, [
      getTableChannel('table-1'),
    ]);

    try {
      await seedLiveMatchFixture(db, ['table-1']);

      // First commit an event so initial sequence is 1
      await db.transaction(async (tx) => {
        await events.emit(tx, 'table-1', {
          kind: 'refresh',
          what: 'match',
        });
      });
      await flushNotifications(client);
      expect(received).toHaveLength(1);

      // Now update live state + emit inside a transaction that rolls back
      await expect(
        db.transaction(async (tx) => {
          await tx
            .update(liveMatchStates)
            .set({ pointsA: 5, lastTapSeq: 1 })
            .where(eq(liveMatchStates.matchId, 'match-1'));

          const emitted = await events.emit(tx, 'table-1', {
            kind: 'score',
            match: 'match-1',
            sets: [0, 0],
            points: [5, 0],
            server: 'A',
            setIndex: 0,
            timeoutEndsAt: null,
          });
          expect(emitted.seq).toBe(2);
          throw new Error('forced rollback');
        }),
      ).rejects.toThrow('forced rollback');

      await flushNotifications(client);

      // No second notification arrived
      expect(received).toHaveLength(1);
      expect(received[0].payload.seq).toBe(1);

      // Both live state and table sequence remained unchanged
      const [liveState] = await db
        .select()
        .from(liveMatchStates)
        .where(eq(liveMatchStates.matchId, 'match-1'));
      expect(liveState.pointsA).toBe(0);
      expect(liveState.lastTapSeq).toBe(0);

      const [t1] = await db.select().from(tables).where(eq(tables.id, 'table-1'));
      expect(t1.eventSeq).toBe(1);

      // Next committed emit gets seq 2 (no gap from rolled-back attempt)
      const afterRollback = await db.transaction(async (tx) => {
        return events.emit(tx, 'table-1', {
          kind: 'refresh',
          what: 'table',
        });
      });
      await flushNotifications(client);

      expect(afterRollback.seq).toBe(2);
      expect(received).toHaveLength(2);
      expect(received[1].payload.seq).toBe(2);
    } finally {
      await client.end();
      await cleanup();
    }
  });

  it('LIV-001: rejects empty table id, mismatched event.table, and unknown table id', async () => {
    const { db, connectionString, cleanup } = await createTestDatabase();
    const { client, received } = await createListenerClient(connectionString, [
      getTableChannel('table-1'),
      getTableChannel('missing-table'),
    ]);

    try {
      await seedLiveMatchFixture(db, ['table-1']);

      await expect(
        db.transaction((tx) =>
          events.emit(tx, '   ', {
            kind: 'refresh',
            what: 'match',
          }),
        ),
      ).rejects.toMatchObject({
        status: 400,
        code: ERROR_CODES.VALIDATION_ERROR,
        field: 'table',
      } satisfies Partial<AppError>);

      await expect(
        db.transaction((tx) =>
          events.emit(tx, 'table-1', {
            kind: 'refresh',
            table: 'table-2',
            what: 'match',
          }),
        ),
      ).rejects.toMatchObject({
        status: 400,
        code: ERROR_CODES.VALIDATION_ERROR,
        field: 'table',
      } satisfies Partial<AppError>);

      await expect(
        db.transaction((tx) =>
          events.emit(tx, 'missing-table', {
            kind: 'refresh',
            what: 'match',
          }),
        ),
      ).rejects.toMatchObject({
        status: 404,
        code: ERROR_CODES.NOT_FOUND,
        field: 'table',
      } satisfies Partial<AppError>);

      await flushNotifications(client);
      expect(received).toHaveLength(0);
    } finally {
      await client.end();
      await cleanup();
    }
  });

  it('LIV-002 AC5: every event names the tournament of its table; two tournaments keep their own per-table seq', async () => {
    const { db, connectionString, cleanup } = await createTestDatabase();
    const { client, received } = await createListenerClient(connectionString, [
      getTableChannel('table-1'),
      getTableChannel('table-j'),
    ]);
    try {
      const { tournament } = await seedLiveMatchFixture(db, ['table-1']);
      await db.insert(tournaments).values({ id: 'jarny', name: 'Jarný turnaj', date: '2027-04-10', venue: 'Košice', refereePinHash: 'hash' });
      await db.insert(tables).values({ id: 'table-j', tournamentId: 'jarny', label: '1', eventSeq: 0 });

      const mine = await db.transaction((tx) => events.emit(tx, 'table-1', { kind: 'refresh', what: 'queue' }));
      const theirs = await db.transaction((tx) => events.emit(tx, 'table-j', { kind: 'refresh', what: 'queue' }));
      await flushNotifications(client);

      expect(mine).toEqual({ kind: 'refresh', tournament: tournament.id, table: 'table-1', seq: 1, what: 'queue' });
      expect(theirs).toEqual({ kind: 'refresh', tournament: 'jarny', table: 'table-j', seq: 1, what: 'queue' });
      expect(received.map((r) => [r.channel, r.payload.tournament, r.payload.seq])).toEqual([
        [getTableChannel('table-1'), tournament.id, 1],
        [getTableChannel('table-j'), 'jarny', 1],
      ]);
    } finally {
      await client.end();
      await cleanup();
    }
  });
});
