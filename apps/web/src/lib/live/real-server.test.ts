// @vitest-environment node
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { createServer, type Server } from 'node:http';
import { QueryClient } from '@tanstack/react-query';
import type { createTestDatabase as CreateTestDatabase } from '../../../../server/src/lib/test-db';
import type { LiveHub } from '../../../../server/src/modules/live/hub';
import type { LiveListener } from '../../../../server/src/modules/live/listener';
import type { LiveEvent as ServerLiveEvent } from '../../../../server/src/modules/live/types';
import { createLiveClient, type LiveClient } from './client';
import { liveKeys } from './keys';
import type { LiveEvent, LiveTableEntry } from './protocol';
import { fakeVisibility } from './test-support';

// The real client (Node's WebSocket), the real hub and listener and a real Postgres: a NOTIFY on the
// table's channel ends up in the TanStack Query cache.

// The browser's event type equals the server's (a compile-time check).
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const sameAsServer: Same<LiveEvent, ServerLiveEvent> = true;

let database: Awaited<ReturnType<typeof CreateTestDatabase>>;
let server: Server;
let hub: LiveHub;
let listener: LiveListener;
let url = '';
let client: LiveClient | null = null;
const knownTables: string[] = [];
let notify: (table: string, payload: unknown) => Promise<void>;
const TOURNAMENT = 'trn1';

async function waitFor(cond: () => boolean, ms = 8000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 10));
  }
}

beforeAll(async () => {
  const { createTestDatabase } = await import('../../../../server/src/lib/test-db');
  const { getTableChannel } = await import('../../../../server/src/lib/events');
  const { attachLiveHub, createLiveHub } = await import('../../../../server/src/modules/live/hub');
  const { createLiveListener } = await import('../../../../server/src/modules/live/listener');
  database = await createTestDatabase();
  listener = createLiveListener({ connectionString: database.connectionString });
  await listener.start();
  hub = createLiveHub({
    listener,
    tableIds: () => Promise.resolve(knownTables),
    // a table added by a test is known at once
    limits: { unknownRefreshMinMs: 0 },
  });
  // only the upgrade matters here; the app's own routes are not part of this path
  server = createServer((_req, res) => res.writeHead(404).end());
  server.listen(0, '127.0.0.1');
  attachLiveHub(server, hub);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/ws`;
  notify = async (table, payload) => {
    await database.pool.query('SELECT pg_notify($1, $2)', [getTableChannel(table), JSON.stringify(payload)]);
  };
});

afterEach(() => {
  client?.dispose();
  client = null;
});

afterAll(async () => {
  await hub.close();
  await listener.stop();
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
  await database.cleanup();
});

describe('LIV-004 and LIV-005: the whole path through the real server', () => {
  it('LIV-004 AC2: a score event written to Postgres reaches the cache; a hidden tab leaves the hub, a visible one subscribes again', async () => {
    expect(sameAsServer).toBe(true);
    const table = `web${Date.now().toString(36)}`;
    knownTables.push(table);
    const visibility = fakeVisibility();
    const queryClient = new QueryClient();
    let snapshotSeq = 0;
    const loads: number[] = [];
    client = createLiveClient({
      queryClient,
      url,
      visibility,
      loadTable: () => {
        loads.push(snapshotSeq);
        return Promise.resolve<LiveTableEntry>({ seq: snapshotSeq, score: null });
      },
    });
    const entry = () => queryClient.getQueryData<LiveTableEntry>(liveKeys.table(table));

    client.watch([table]);
    await waitFor(() => entry() !== undefined);
    expect(hub.stats()).toMatchObject({ connections: 1, tables: 1 });
    expect(client.getConnection().connected).toBe(true);

    snapshotSeq = 1;
    await notify(table, {
      kind: 'score', tournament: TOURNAMENT, table, seq: 1, match: 'match-1', sets: [1, 0], points: [7, 4], server: 'B', setIndex: 1, timeoutEndsAt: null,
      name: 'Jana Nováková', // not part of the event: the server strips it
    });
    await waitFor(() => entry()?.seq === 1);
    expect(entry()?.score).toEqual({ match: 'match-1', sets: [1, 0], points: [7, 4], server: 'B', setIndex: 1, timeoutEndsAt: null });
    expect(JSON.stringify(entry())).not.toContain('Jana');

    // an old event is dropped
    await notify(table, { kind: 'score', tournament: TOURNAMENT, table, seq: 1, match: 'match-1', sets: [0, 0], points: [0, 0], server: 'A', setIndex: 1, timeoutEndsAt: null });
    await notify(table, { kind: 'score', tournament: TOURNAMENT, table, seq: 2, match: 'match-1', sets: [1, 0], points: [8, 4], server: 'B', setIndex: 1, timeoutEndsAt: null });
    await waitFor(() => entry()?.seq === 2);
    expect(entry()?.score?.points).toEqual([8, 4]);

    // hidden: the socket is gone from the hub
    visibility.set(false);
    await waitFor(() => hub.stats().connections === 0);
    expect(client.getConnection()).toMatchObject({ connected: false, wanted: false });

    // visible again: subscribed again, the state is loaded again, events flow
    snapshotSeq = 5;
    visibility.set(true);
    await waitFor(() => entry()?.seq === 5);
    expect(hub.stats()).toMatchObject({ connections: 1, tables: 1 });
    expect(loads).toEqual([0, 5]);
    await notify(table, { kind: 'score', tournament: TOURNAMENT, table, seq: 6, match: 'match-1', sets: [1, 0], points: [9, 4], server: 'A', setIndex: 1, timeoutEndsAt: null });
    await waitFor(() => entry()?.seq === 6);
  }, 30_000);

  it('LIV-004 AC3: a refresh event for standings invalidates the standings query of every division', async () => {
    const table = `web${Date.now().toString(36)}b`;
    knownTables.push(table);
    const queryClient = new QueryClient();
    client = createLiveClient({ queryClient, url, visibility: fakeVisibility(), loadTable: () => Promise.resolve({ seq: 0, score: null }) });
    queryClient.setQueryData(liveKeys.standings('div-1'), { rows: [] });
    client.watch([table]);
    await waitFor(() => queryClient.getQueryData(liveKeys.table(table)) !== undefined);
    await notify(table, { kind: 'refresh', tournament: TOURNAMENT, table, seq: 1, what: 'standings' });
    await waitFor(() => queryClient.getQueryState(liveKeys.standings('div-1'))?.isInvalidated === true);
  }, 30_000);
});
