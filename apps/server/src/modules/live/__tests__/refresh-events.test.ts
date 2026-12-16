import { describe, it, expect } from 'vitest';
import pkg from 'pg';
const { Client } = pkg;
import { eq } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { getTableChannel } from '../../../lib/events.js';
import { AppError, ERROR_CODES } from '../../../lib/errors.js';
import { tournaments } from '../../tournament/schema.js';
import { tables } from '../../tables/schema.js';
import type { LiveEvent } from '../types.js';
import {
  emitBracketChanged,
  emitMatchFinished,
  emitMatchStarted,
  emitQueueChanged,
  emitRefresh,
  emitStageChanged,
  emitStandingsChanged,
  emitTableStatusChanged,
  liveService,
} from '../service.js';

function quoteIdentifier(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`;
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
  await client.query('SELECT 1');
  await new Promise((resolve) => setTimeout(resolve, 25));
}

async function seedTwoTournaments(db: Awaited<ReturnType<typeof createTestDatabase>>['db']) {
  const [t1] = await db
    .insert(tournaments)
    .values({
      id: 'tourn-1',
      name: 'Vianočný turnaj',
      date: '2026-12-29',
      venue: 'Bratislava',
      refereePinHash: 'hash',
    })
    .returning();

  const [t2] = await db
    .insert(tournaments)
    .values({
      id: 'tourn-2',
      name: 'Novoročný turnaj',
      date: '2027-01-05',
      venue: 'Košice',
      refereePinHash: 'hash2',
    })
    .returning();

  const [t3] = await db
    .insert(tournaments)
    .values({
      id: 'tourn-empty',
      name: 'Prázdny turnaj',
      date: '2027-01-10',
      venue: 'Žilina',
      refereePinHash: 'hash3',
    })
    .returning();

  await db.insert(tables).values([
    { id: 'table-1', tournamentId: t1.id, label: '1', eventSeq: 0 },
    { id: 'table-2', tournamentId: t1.id, label: '2', eventSeq: 0 },
    { id: 'table-3', tournamentId: t1.id, label: '3', eventSeq: 0 },
    { id: 'table-other', tournamentId: t2.id, label: '1', eventSeq: 0 },
  ]);

  return { t1, t2, t3 };
}

describe('LIV-002: refresh event helpers for non-score changes', () => {
  it('LIV-002 AC2: emits match, table, standings, bracket, and stage refresh events on single-table channels', async () => {
    const { db, connectionString, cleanup } = await createTestDatabase();
    const { client, received } = await createListenerClient(connectionString, [
      getTableChannel('table-1'),
      getTableChannel('table-2'),
    ]);

    try {
      await seedTwoTournaments(db);

      const started = await db.transaction((tx) => emitMatchStarted(tx, 'table-1'));
      const finished = await db.transaction((tx) => emitMatchFinished(tx, 'table-1'));
      const tableStatus = await db.transaction((tx) => emitTableStatusChanged(tx, 'table-1'));
      const standings = await db.transaction((tx) => emitStandingsChanged(tx, 'table-1'));
      const bracket = await db.transaction((tx) => emitBracketChanged(tx, 'table-1'));
      const stage = await db.transaction((tx) => emitStageChanged(tx, 'table-1'));
      const generic = await db.transaction((tx) => emitRefresh(tx, 'table-2', 'table'));

      await flushNotifications(client);

      expect(started).toEqual({ kind: 'refresh', table: 'table-1', seq: 1, what: 'match' });
      expect(finished).toEqual({ kind: 'refresh', table: 'table-1', seq: 2, what: 'match' });
      expect(tableStatus).toEqual({ kind: 'refresh', table: 'table-1', seq: 3, what: 'table' });
      expect(standings).toEqual([{ kind: 'refresh', table: 'table-1', seq: 4, what: 'standings' }]);
      expect(bracket).toEqual([{ kind: 'refresh', table: 'table-1', seq: 5, what: 'bracket' }]);
      expect(stage).toEqual([{ kind: 'refresh', table: 'table-1', seq: 6, what: 'stage' }]);
      expect(generic).toEqual([{ kind: 'refresh', table: 'table-2', seq: 1, what: 'table' }]);

      expect(received).toEqual([
        { channel: 'table_table-1', payload: started },
        { channel: 'table_table-1', payload: finished },
        { channel: 'table_table-1', payload: tableStatus },
        { channel: 'table_table-1', payload: standings[0] },
        { channel: 'table_table-1', payload: bracket[0] },
        { channel: 'table_table-1', payload: stage[0] },
        { channel: 'table_table-2', payload: generic[0] },
      ]);
      expect(liveService.emitMatchStarted).toBe(emitMatchStarted);
    } finally {
      await client.end();
      await cleanup();
    }
  });

  it('LIV-002 AC3: emitQueueChanged notifies every affected table once and skips unaffected tables', async () => {
    const { db, connectionString, cleanup } = await createTestDatabase();
    const { client, received } = await createListenerClient(connectionString, [
      getTableChannel('table-1'),
      getTableChannel('table-2'),
      getTableChannel('table-3'),
    ]);

    try {
      await seedTwoTournaments(db);

      const emptyResult = await db.transaction((tx) => emitQueueChanged(tx, []));
      expect(emptyResult).toEqual([]);

      // Duplicates are collapsed and sorted deterministically; table-2 is unaffected
      const emitted = await db.transaction((tx) =>
        emitQueueChanged(tx, ['table-3', 'table-1', 'table-3']),
      );

      await flushNotifications(client);

      expect(emitted).toEqual([
        { kind: 'refresh', table: 'table-1', seq: 1, what: 'queue' },
        { kind: 'refresh', table: 'table-3', seq: 1, what: 'queue' },
      ]);
      expect(received).toEqual([
        { channel: 'table_table-1', payload: emitted[0] },
        { channel: 'table_table-3', payload: emitted[1] },
      ]);

      const [t2] = await db.select().from(tables).where(eq(tables.id, 'table-2'));
      expect(t2.eventSeq).toBe(0);
    } finally {
      await client.end();
      await cleanup();
    }
  });

  it('LIV-002 AC2: tournament-scoped stage, standings, and bracket helpers notify all tables in that tournament only', async () => {
    const { db, connectionString, cleanup } = await createTestDatabase();
    const { client, received } = await createListenerClient(connectionString, [
      getTableChannel('table-1'),
      getTableChannel('table-2'),
      getTableChannel('table-3'),
      getTableChannel('table-other'),
    ]);

    try {
      await seedTwoTournaments(db);

      const stageEvents = await db.transaction((tx) =>
        emitStageChanged(tx, { tournamentId: 'tourn-1' }),
      );
      const standingsEvents = await db.transaction((tx) =>
        emitStandingsChanged(tx, { tournamentId: 'tourn-1' }),
      );
      const bracketEvents = await db.transaction((tx) =>
        emitBracketChanged(tx, { tournamentId: 'tourn-1' }),
      );
      const emptyTournamentEvents = await db.transaction((tx) =>
        emitStageChanged(tx, { tournamentId: 'tourn-empty' }),
      );

      await flushNotifications(client);

      expect(emptyTournamentEvents).toEqual([]);
      expect(stageEvents.map((e) => [e.table, e.seq, e.what])).toEqual([
        ['table-1', 1, 'stage'],
        ['table-2', 1, 'stage'],
        ['table-3', 1, 'stage'],
      ]);
      expect(standingsEvents.map((e) => [e.table, e.seq, e.what])).toEqual([
        ['table-1', 2, 'standings'],
        ['table-2', 2, 'standings'],
        ['table-3', 2, 'standings'],
      ]);
      expect(bracketEvents.map((e) => [e.table, e.seq, e.what])).toEqual([
        ['table-1', 3, 'bracket'],
        ['table-2', 3, 'bracket'],
        ['table-3', 3, 'bracket'],
      ]);

      expect(received.every((msg) => msg.channel !== 'table_table-other')).toBe(true);
      expect(received).toHaveLength(9);

      const [otherTable] = await db.select().from(tables).where(eq(tables.id, 'table-other'));
      expect(otherTable.eventSeq).toBe(0);
    } finally {
      await client.end();
      await cleanup();
    }
  });

  it('LIV-002: validates targets and rolls back multi-table queue notifications when any table is missing', async () => {
    const { db, connectionString, cleanup } = await createTestDatabase();
    const { client, received } = await createListenerClient(connectionString, [
      getTableChannel('table-1'),
      getTableChannel('missing-table'),
    ]);

    try {
      await seedTwoTournaments(db);

      await expect(db.transaction((tx) => emitMatchStarted(tx, '   '))).rejects.toMatchObject({
        status: 400,
        code: ERROR_CODES.VALIDATION_ERROR,
        field: 'table',
      } satisfies Partial<AppError>);

      await expect(
        db.transaction((tx) => emitQueueChanged(tx, ['table-1', ''])),
      ).rejects.toMatchObject({
        status: 400,
        code: ERROR_CODES.VALIDATION_ERROR,
        field: 'table',
      } satisfies Partial<AppError>);

      await expect(
        db.transaction((tx) => emitStageChanged(tx, { tournamentId: '  ' })),
      ).rejects.toMatchObject({
        status: 400,
        code: ERROR_CODES.VALIDATION_ERROR,
        field: 'tournamentId',
      } satisfies Partial<AppError>);

      // table-1 precedes missing-table in sorted order, so table-1 emits before missing-table throws 404.
      // Postgres rollback must discard table-1's sequence bump and notification too.
      await expect(
        db.transaction((tx) => emitQueueChanged(tx, ['table-1', 'missing-table'])),
      ).rejects.toMatchObject({
        status: 404,
        code: ERROR_CODES.NOT_FOUND,
        field: 'table',
      } satisfies Partial<AppError>);

      await flushNotifications(client);
      expect(received).toHaveLength(0);

      const [t1] = await db.select().from(tables).where(eq(tables.id, 'table-1'));
      expect(t1.eventSeq).toBe(0);
    } finally {
      await client.end();
      await cleanup();
    }
  });
});
