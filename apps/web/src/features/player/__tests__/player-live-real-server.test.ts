// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import type { AddressInfo } from 'node:net';
import { createServer, type Server } from 'node:http';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import type { createApp as CreateApp } from '../../../../../server/src/app';
import type { createTestDatabase as CreateTestDatabase } from '../../../../../server/src/lib/test-db';
import type { LiveHub } from '../../../../../server/src/modules/live/hub';
import type { LiveListener } from '../../../../../server/src/modules/live/listener';
import type { createTypedApiClient as CreateTypedApiClient } from '@/lib/rpc';
import { createLiveClient, type LiveClient } from '@/lib/live/client';
import { liveKeys } from '@/lib/live/keys';
import type { PlayerPageData } from '../player-model';

// The page's query, the live client and the hub, the socket and Postgres are all real: a call is written to the
// database and emitted by the server's own refresh path (`emitRefresh`, as `callCurrentMatches` does), and the page's
// query under `liveKeys.player()` is asked again because of the socket event. The query has no timer, so the banner
// can only have come from the event (DSH-006 AC2, TAB-005 AC2). Rendering is covered by PlayerPage.test.tsx.

type Server0 = Awaited<ReturnType<typeof CreateTestDatabase>>;
let database: Server0;
let app: ReturnType<typeof CreateApp>;
let createTypedApiClient: typeof CreateTypedApiClient;
let emitRefresh: typeof import('../../../../../server/src/modules/live/service').emitRefresh;
let calledView: typeof import('../player-model').calledView;
let hub: LiveHub;
let listener: LiveListener;
let httpServer: Server;
let wsUrl = '';
let live: LiveClient | null = null;
let oldDbUrl: string | undefined;

const TOKEN = 'test-token-not-real-live-page-01';

beforeAll(async () => {
  oldDbUrl = process.env.DATABASE_URL;
  const { createApp } = await import('../../../../../server/src/app');
  const { createTestDatabase } = await import('../../../../../server/src/lib/test-db');
  const schemas = await import('../../../../../server/src/modules/tournament/schema');
  const divisionSchema = await import('../../../../../server/src/modules/divisions/schema');
  const groupSchema = await import('../../../../../server/src/modules/divisions/group-schema');
  const registration = await import('../../../../../server/src/modules/registration/schema');
  const registrationService = await import('../../../../../server/src/modules/registration/service');
  const tableSchema = await import('../../../../../server/src/modules/tables/schema');
  const scoring = await import('../../../../../server/src/modules/scoring/schema');
  const { attachLiveHub, createLiveHub } = await import('../../../../../server/src/modules/live/hub');
  const { createLiveListener } = await import('../../../../../server/src/modules/live/listener');
  ({ emitRefresh } = await import('../../../../../server/src/modules/live/service'));
  ({ createTypedApiClient } = await import('@/lib/rpc'));
  ({ calledView } = await import('../player-model'));

  database = await createTestDatabase();
  process.env.DATABASE_URL = database.connectionString;
  app = createApp({ db: database.db });
  const db = database.db;

  // Synthetic names from docs/05-slovak.md; the contact fields are fake and never leave the server.
  await db.insert(schemas.tournaments).values({ id: 'current',
    name: 'Rally', date: '2026-12-29', venue: 'Bratislava', status: 'Running', settings: '{}',
    registrationKeyHash: 'h', refereePinHash: 'h', pinVersion: 1,
  });
  await db.insert(divisionSchema.divisions).values({ id: 'd-m', tournamentId: 'current', name: 'Muži', stage: 'group_stage' });
  await db.insert(tableSchema.tables).values([
    { id: 't1', tournamentId: 'current', label: '1', status: 'free' },
    { id: 't2', tournamentId: 'current', label: '2', status: 'free' },
  ]);
  const add = async (name: string, token = `test-token-not-real-live-${name.length}`) => {
    const [row] = await db.insert(registration.players).values({ tournamentId: 'current',
      name, age: 31, sex: 'M', phone: '+421900111333', email: 'player@example.test',
      personalTokenHash: registrationService.hashPersonalToken(token),
      status: 'active', divisionId: 'd-m',
    }).returning();
    return row!.id;
  };
  const jan = await add('Ján Varga', TOKEN);
  const peter = await add('Peter Novák');
  const eva = await add('Eva Hudáková');
  await db.insert(groupSchema.groups).values({ id: 'g-a', divisionId: 'd-m', name: 'Skupina A', locked: true });
  await db.insert(groupSchema.groupMemberships).values(
    [jan, peter, eva].map((playerId, i) => ({ id: `g-a-m${i}`, groupId: 'g-a', playerId, position: i + 1 })),
  );
  // m1 is played; m2 is queued at table 2 and waits to be called.
  await db.insert(scoring.matches).values([
    { id: 'm1', divisionId: 'd-m', groupId: 'g-a', stage: 'group', round: 1, playerAId: jan, playerBId: peter, status: 'completed', winnerId: jan, tableId: null, bestOf: 3, queuePosition: null },
    { id: 'm2', divisionId: 'd-m', groupId: 'g-a', stage: 'group', round: 2, playerAId: eva, playerBId: jan, status: 'scheduled', winnerId: null, tableId: 't2', bestOf: 3, queuePosition: 1 },
  ]);

  // The hub on its own HTTP server (only the upgrade matters here); the page's answers come from the app.
  listener = createLiveListener({ connectionString: database.connectionString });
  await listener.start();
  hub = createLiveHub({ listener, tableIds: () => Promise.resolve(['t1', 't2']), limits: { unknownRefreshMinMs: 0 } });
  httpServer = createServer((_req, res) => res.writeHead(404).end());
  attachLiveHub(httpServer, hub);
  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', () => resolve()));
  wsUrl = `ws://127.0.0.1:${(httpServer.address() as AddressInfo).port}/ws`;

  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    return app.request(url, init);
  });
}, 60_000);

afterAll(async () => {
  live?.dispose();
  vi.unstubAllGlobals();
  await hub?.close();
  await listener?.stop();
  if (httpServer) {
    await new Promise<void>((resolve) => {
      httpServer.close(() => resolve());
      httpServer.closeAllConnections();
    });
  }
  if (oldDbUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = oldDbUrl;
  await database.cleanup();
});

async function waitFor(cond: () => boolean, ms = 8_000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 10));
  }
}

/** Waits until `count()` has not moved for 1.5 s (the shared refresh after the first subscription is jittered). */
async function settle(count: () => number): Promise<void> {
  let last = count();
  let since = Date.now();
  while (Date.now() - since < 1_500) {
    await new Promise((r) => setTimeout(r, 50));
    if (count() !== last) {
      last = count();
      since = Date.now();
    }
  }
}

/** The page's answer as the screen gets it, through the typed client. */
async function fetchPage(): Promise<PlayerPageData> {
  const res = await createTypedApiClient().client.api.player.$get({ query: { token: TOKEN } });
  return (await res.json()) as PlayerPageData;
}

describe('DSH-006 AC2, TAB-005 AC2: the called banner comes through the live feed against the real server', () => {
  it('DSH-006 AC2: the call shows the banner through the socket event, not the timer; the start takes it away', async () => {
    const queryClient = new QueryClient();
    live = createLiveClient({ queryClient, url: wsUrl, loadTable: () => Promise.resolve({ seq: 0, score: null }) });
    live.watch(['t2']);
    await waitFor(() => live!.tableStatus('t2') === 'current');

    // The page's query: the same key prefix as the page, no refetch timer.
    let asks = 0;
    const observer = new QueryObserver<PlayerPageData>(queryClient, {
      queryKey: [...liveKeys.player(), 'live-test'],
      queryFn: async () => {
        asks += 1;
        return fetchPage();
      },
      retry: false,
    });
    const unsubscribe = observer.subscribe(() => {});
    try {
      await waitFor(() => observer.getCurrentResult().data !== undefined);
      // The first subscription answer asks every shared key once (the page included): wait for that to pass, so the
      // count below is the call's alone.
      await settle(() => asks);
      expect(calledView(observer.getCurrentResult().data!)).toBeNull();

      // The server calls m2: the status changes and the call emits its refresh on table 2's channel.
      const before = asks;
      await database.pool.query("update matches set status = 'called' where id = 'm2'");
      const sent = Date.now();
      await database.db.transaction(async (tx) => {
        await emitRefresh(tx as never, ['t2'], 'match');
      });
      await waitFor(() => calledView(observer.getCurrentResult().data!) !== null);
      const shown = calledView(observer.getCurrentResult().data!);
      expect(shown).toEqual({ matchId: 'm2', tableLabel: '2', opponent: 'Eva Hudáková' });
      expect(asks).toBeGreaterThan(before);
      // The page's timer is 30 s: an answer within seconds can only be the event's.
      expect(Date.now() - sent).toBeLessThan(5_000);

      // The match starts: the refresh takes the banner away.
      await database.pool.query("update matches set status = 'in_play' where id = 'm2'");
      await database.db.transaction(async (tx) => {
        await emitRefresh(tx as never, ['t2'], 'match');
      });
      await waitFor(() => calledView(observer.getCurrentResult().data!) === null);
      expect(calledView(observer.getCurrentResult().data!)).toBeNull();
    } finally {
      unsubscribe();
    }
  });
});
