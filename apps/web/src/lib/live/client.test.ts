import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { createLiveClient, LIVE_LIMITS, type LiveClient, type LiveClientOptions } from './client';
import { liveKeys } from './keys';
import type { LiveScore, LiveTableEntry } from './protocol';
import { FakeSocket, fakeVisibility, refresh, score } from './test-support';

let qc: QueryClient;
let client: LiveClient;
let visibility: ReturnType<typeof fakeVisibility>;
let loads: string[];
let loaded: Record<string, LiveTableEntry>;
let rnd: number;

function make(extra: Partial<LiveClientOptions> = {}) {
  client = createLiveClient({
    queryClient: qc,
    url: 'ws://test.example/ws',
    createSocket: (u) => new FakeSocket(u),
    visibility,
    random: () => rnd,
    loadTable: (id) => {
      loads.push(id);
      return Promise.resolve(loaded[id] ?? { seq: 0, score: null });
    },
    ...extra,
  });
  return client;
}
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const last = () => FakeSocket.all[FakeSocket.all.length - 1]!;
async function connected(tables: string[]) {
  const handle = client.watch(tables);
  await tick();
  const ws = last();
  ws.open();
  return { ws, handle };
}
const entry = (t: string) => qc.getQueryData<LiveTableEntry>(liveKeys.table(t));

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.all = [];
  qc = new QueryClient();
  visibility = fakeVisibility();
  loads = [];
  loaded = {};
  rnd = 0.5;
});
afterEach(() => {
  client?.dispose();
  vi.useRealTimers();
});

describe('LIV-004 AC2: a phone follows only the tables on its screen', () => {
  it('LIV-004 AC2: two components on one table share one subscription; the last one leaving unsubscribes', async () => {
    make();
    const a = client.watch(['t1']);
    const b = client.watch(['t1', 't2']);
    await tick();
    expect(FakeSocket.all).toHaveLength(1);
    const ws = last();
    ws.open();
    expect(ws.subscribes().sort()).toEqual(['t1', 't2']);
    a.release();
    await tick();
    expect(ws.unsubscribes()).toEqual([]);
    b.update(['t2']);
    await tick();
    expect(ws.unsubscribes()).toEqual(['t1']);
    b.release();
    await tick();
    expect(ws.closedByClient).toBe(1000); // nothing left to follow: the socket goes
  });

  it('LIV-004 AC2: there is no socket while nothing is watched, and it closes when the last watcher leaves', async () => {
    make();
    await tick();
    expect(FakeSocket.all).toHaveLength(0);
    const { ws, handle } = await connected(['t1']);
    expect(client.getConnection().connected).toBe(true);
    handle.release();
    await tick();
    expect(ws.closedByClient).toBe(1000);
    expect(client.getConnection()).toMatchObject({ connected: false, wanted: false });
    await tick(120_000);
    expect(FakeSocket.all).toHaveLength(1);
  });

  it('LIV-004 AC2: a hidden tab closes the socket, a visible tab connects and subscribes again', async () => {
    make();
    const { ws } = await connected(['t1']);
    ws.ack('t1');
    await tick();
    visibility.set(false);
    await tick();
    expect(ws.closedByClient).toBe(1000);
    await tick(120_000);
    expect(FakeSocket.all).toHaveLength(1);
    visibility.set(true);
    await tick();
    expect(FakeSocket.all).toHaveLength(2);
    const ws2 = last();
    ws2.open();
    expect(ws2.subscribes()).toEqual(['t1']);
    ws2.ack('t1');
    await tick();
    expect(loads).toEqual(['t1', 't1']);
  });

  it('LIV-004 AC2: on return from a hidden tab the snapshot is loaded before events are applied', async () => {
    let resolve!: (e: LiveTableEntry) => void;
    make({ loadTable: () => new Promise((r) => (resolve = r)) });
    const { ws } = await connected(['t1']);
    ws.ack('t1');
    await tick();
    visibility.set(false);
    await tick();
    visibility.set(true);
    await tick();
    const ws2 = last();
    expect(ws2).not.toBe(ws);
    ws2.open();
    ws2.event(score('t1', 9)); // before `subscribed` on the new socket: not applied
    ws2.ack('t1');
    await tick();
    ws2.event(score('t1', 11)); // while the snapshot loads: waits for it
    expect(entry('t1')).toBeUndefined();
    resolve({ seq: 10, score: null });
    await tick();
    expect(entry('t1')?.seq).toBe(11);
  });

  it('LIV-004 AC2: mount, unmount, mount in one go opens one socket', async () => {
    make();
    const first = client.watch(['t1']);
    first.release();
    client.watch(['t1']);
    await tick();
    expect(FakeSocket.all).toHaveLength(1);
    last().open();
    expect(last().subscribes()).toEqual(['t1']);
  });

  it('LIV-004 AC2: a frame that is not part of the protocol is ignored', async () => {
    make();
    const { ws } = await connected(['t1']);
    ws.ack('t1');
    await tick();
    for (const bad of ['not json', '{"type":"event"}', '{"type":"event","event":{"kind":"score","table":"t1","seq":"x"}}', '{"type":"boom"}', '[]']) {
      ws.receive(bad);
    }
    ws.onmessage?.({ data: 42 });
    await tick();
    expect(entry('t1')).toEqual({ seq: 0, score: null });
  });
});

describe('LIV-004 AC3: all tables', () => {
  it('LIV-004 AC3: the all-tables mode follows the list, also a table added later', async () => {
    make();
    const { ws, handle } = await connected(['t1', 't2']);
    expect(ws.subscribes()).toEqual(['t1', 't2']);
    handle.update(['t1', 't2', 't3']);
    await tick();
    expect(ws.subscribes()).toEqual(['t1', 't2', 't3']);
    ws.ack('t3');
    await tick();
    expect(loads).toEqual(['t3']);
    ws.event(score('t3', 1));
    expect(entry('t3')?.score?.points).toEqual([1, 3]);
  });

  it('LIV-004 AC3: a finished match refreshes standings and bracket through the keys', async () => {
    make();
    const { ws } = await connected(['t1']);
    ws.ack('t1');
    await tick(LIVE_LIMITS.reloadJitterMs); // the connection's own shared invalidation is flushed first
    qc.setQueryData(liveKeys.standings('div-1'), { rows: [] });
    qc.setQueryData(liveKeys.bracket('div-1'), { rounds: [] });
    qc.setQueryData(liveKeys.tables(), []);
    ws.event(refresh('t1', 1, 'standings'));
    await tick(LIVE_LIMITS.reloadJitterMs);
    expect(qc.getQueryState(liveKeys.standings('div-1'))?.isInvalidated).toBe(true);
    expect(qc.getQueryState(liveKeys.bracket('div-1'))?.isInvalidated).toBe(false);
    ws.event(refresh('t1', 2, 'bracket'));
    await tick(LIVE_LIMITS.reloadJitterMs);
    expect(qc.getQueryState(liveKeys.bracket('div-1'))?.isInvalidated).toBe(true);
    expect(qc.getQueryState(liveKeys.tables())?.isInvalidated).toBe(false);
    ws.event(refresh('t1', 3, 'table'));
    await tick(LIVE_LIMITS.reloadJitterMs);
    expect(qc.getQueryState(liveKeys.tables())?.isInvalidated).toBe(true);
  });

  it('LIV-004 AC3: at most 32 tables are followed on one socket', async () => {
    make();
    const ids = Array.from({ length: 40 }, (_, i) => `t${i}`);
    const { ws } = await connected(ids);
    expect(ws.subscribes()).toHaveLength(LIVE_LIMITS.maxTables);
  });
});

describe('LIV-005: loading, order and gaps', () => {
  it('LIV-005 AC1: data is loaded only after the server said subscribed, and an old seq is dropped', async () => {
    loaded.t1 = { seq: 5, score: null };
    make();
    const { ws } = await connected(['t1']);
    await tick();
    expect(loads).toEqual([]);
    ws.event(score('t1', 9)); // before `subscribed`: ignored
    ws.ack('t1');
    await tick();
    expect(loads).toEqual(['t1']);
    expect(entry('t1')?.seq).toBe(5);
    ws.event(score('t1', 5));
    ws.event(score('t1', 4));
    expect(entry('t1')?.seq).toBe(5);
    ws.event(score('t1', 6));
    expect(entry('t1')?.seq).toBe(6);
    ws.event(score('t1', 6, { points: [9, 9] }));
    expect(entry('t1')?.score?.points).toEqual([6, 3]);
  });

  it('LIV-005 AC1: events that arrive while the table loads are applied after it, newer ones only', async () => {
    let resolve!: (e: LiveTableEntry) => void;
    make({ loadTable: () => new Promise((r) => (resolve = r)) });
    const { ws } = await connected(['t1']);
    ws.ack('t1');
    ws.event(score('t1', 3));
    ws.event(score('t1', 4));
    ws.event(score('t1', 5));
    resolve({ seq: 3, score: null });
    await tick();
    expect(entry('t1')?.seq).toBe(5);
  });

  it('LIV-005 AC1: a reconnecting screen loads the current state and continues from the next sequence number', async () => {
    loaded.t1 = { seq: 4, score: null };
    make();
    const { ws } = await connected(['t1']);
    ws.ack('t1');
    await tick();
    expect(entry('t1')?.seq).toBe(4);
    ws.serverClose(1006);
    await tick(6_000);
    const ws2 = last();
    expect(ws2).not.toBe(ws);
    loaded.t1 = { seq: 9, score: null };
    ws2.open();
    ws2.ack('t1');
    await tick();
    expect(entry('t1')?.seq).toBe(9);
    ws2.event(score('t1', 9)); // already in the loaded state: ignored
    expect(entry('t1')?.seq).toBe(9);
    ws2.event(score('t1', 10)); // the next one: applied
    expect(entry('t1')?.seq).toBe(10);
  });

  it('LIV-005 AC2: a gap in seq reloads the table', async () => {
    loaded.t1 = { seq: 1, score: null };
    make();
    const { ws } = await connected(['t1']);
    ws.ack('t1');
    await tick(LIVE_LIMITS.minReloadGapMs);
    expect(loads).toEqual(['t1']);
    loaded.t1 = { seq: 7, score: null };
    ws.event(score('t1', 2));
    ws.event(score('t1', 5)); // 3 and 4 were missed
    await tick(LIVE_LIMITS.minReloadGapMs);
    expect(loads).toEqual(['t1', 't1']);
    expect(entry('t1')?.seq).toBe(7);
    ws.event(score('t1', 8));
    expect(entry('t1')?.seq).toBe(8);
  });

  it('LIV-005 AC2: a snapshot that is older than an event seen is asked for once more after a second', async () => {
    let resolve!: (e: LiveTableEntry) => void;
    let calls = 0;
    make({
      loadTable: () => {
        calls += 1;
        return calls === 1 ? new Promise((r) => (resolve = r)) : Promise.resolve({ seq: 9, score: null });
      },
    });
    const { ws } = await connected(['t1']);
    ws.ack('t1');
    ws.event(score('t1', 9)); // seen while the (cached, old) snapshot was on its way
    resolve({ seq: 7, score: null });
    await tick();
    expect(calls).toBe(1);
    await tick(LIVE_LIMITS.minReloadGapMs);
    expect(calls).toBe(2);
    expect(entry('t1')?.seq).toBe(9);
  });

  it('LIV-005 AC2: a refresh of the queue reloads the table through the loader', async () => {
    make();
    const { ws } = await connected(['t1']);
    ws.ack('t1');
    await tick(LIVE_LIMITS.minReloadGapMs);
    loaded.t1 = { seq: 1, score: null };
    ws.event(refresh('t1', 1, 'queue'));
    await tick(LIVE_LIMITS.minReloadGapMs);
    expect(loads).toEqual(['t1', 't1']);
  });

  it('LIV-005 AC1: after a resync every table shown reloads, at a random moment', async () => {
    make();
    const { ws } = await connected(['t1', 't2']);
    ws.ack('t1');
    ws.ack('t2');
    await tick(LIVE_LIMITS.minReloadGapMs);
    loads.length = 0;
    rnd = 0.9;
    ws.receive({ type: 'resync' });
    await tick(LIVE_LIMITS.resyncSpreadMs * 0.9 - 10);
    expect(loads).toEqual([]);
    // the resync's own spread, then each table at a random moment within 0 to 500 ms
    await tick(20 + LIVE_LIMITS.reloadJitterMs * 0.9);
    expect(loads.sort()).toEqual(['t1', 't2']);
  });

  it('LIV-005 AC1: a loader that fails is tried again later, and events still count meanwhile', async () => {
    let n = 0;
    make({
      loadTable: () => (++n === 1 ? Promise.reject(new Error('down')) : Promise.resolve({ seq: 2, score: null })),
    });
    const { ws } = await connected(['t1']);
    ws.ack('t1');
    await tick();
    expect(n).toBe(1);
    await tick(LIVE_LIMITS.loadRetryMinMs + LIVE_LIMITS.loadRetrySpreadMs);
    expect(n).toBe(2);
    expect(entry('t1')?.seq).toBe(2);
  });

  it('LIV-005 AC1: without a loader the events alone fill the entry', async () => {
    make({ loadTable: undefined });
    const { ws } = await connected(['t1']);
    ws.ack('t1');
    await tick();
    ws.event(score('t1', 12));
    expect(entry('t1')?.seq).toBe(12);
  });
});

describe('LIV-004: what the server refuses, and the limits', () => {
  it('LIV-004 AC2: a table added to a socket that is already open gets the shared keys again once it is subscribed', async () => {
    make();
    const { ws } = await connected(['t1']);
    ws.ack('t1');
    await tick(LIVE_LIMITS.reloadJitterMs);
    qc.setQueryData(liveKeys.standings(), []);
    client.watch(['t2']); // a screen opens another table on the same socket
    await tick();
    ws.ack('t2');
    await tick(LIVE_LIMITS.reloadJitterMs);
    expect(qc.getQueryState(liveKeys.standings())?.isInvalidated).toBe(true);
  });

  it('LIV-004 AC2: an error with a code this client does not know refuses its table, the socket stays', async () => {
    make();
    const { ws } = await connected(['t1', 'bad']);
    ws.ack('t1');
    ws.receive({ type: 'error', code: 'SOMETHING_NEW', table: 'bad' });
    await tick();
    expect(client.followedTables()).toEqual(['t1']);
    expect(FakeSocket.all).toHaveLength(1);
  });

  it('LIV-004 AC2: a loader that returns no snapshot leaves the entry without a score; the table is stale until an event fills it', async () => {
    make({ loadTable: () => null });
    const old: LiveScore = { match: 'm-old', sets: [1, 0], points: [4, 2], server: 'A', setIndex: 1, timeoutEndsAt: null };
    qc.setQueryData<LiveTableEntry>(liveKeys.table('t1'), { seq: 5, score: old });
    const { ws } = await connected(['t1']);
    ws.ack('t1');
    await tick();
    expect(entry('t1')?.score).toBeNull();
    expect(client.tableStatus('t1')).toBe('stale');
    ws.event(score('t1', 6));
    await tick();
    expect(entry('t1')?.score).not.toBeNull();
    expect(client.tableStatus('t1')).toBe('current');
  });

  it('LIV-004 AC2: a socket still CONNECTING after 15 seconds is failed and a new one is opened after the delay', async () => {
    make();
    client.watch(['t1']);
    await tick();
    const ws = last();
    await tick(LIVE_LIMITS.connectDeadlineMs);
    expect(ws.closedByClient).toBe(1000);
    await tick(LIVE_LIMITS.reconnectFirstWindowMs);
    expect(FakeSocket.all).toHaveLength(2);
  });

  it('LIV-004 AC2: a table id the server refuses is not asked for again on that socket', async () => {
    make();
    const { ws } = await connected(['t1', 'bad']);
    ws.ack('t1');
    ws.receive({ type: 'error', code: 'TOO_MANY_SUBSCRIPTIONS', table: 'bad' }); // answer to the second subscribe
    await tick();
    const h2 = client.watch(['bad', 't1']);
    await tick(20_000);
    expect(ws.subscribes()).toEqual(['t1', 'bad']);
    expect(client.followedTables()).toEqual(['t1']);
    h2.release();
  });

  it('LIV-004 AC2: an unknown table (INVALID_TABLE) reloads the table list and is asked for again a few times, not forever', async () => {
    make();
    const { ws } = await connected(['t1', 'new-table']);
    ws.ack('t1');
    qc.setQueryData(liveKeys.tables(), []);
    for (let i = 0; i < 6; i++) {
      ws.receive({ type: 'error', code: 'INVALID_TABLE', table: 'new-table' });
      await tick(LIVE_LIMITS.unknownTableRetryMinMs + LIVE_LIMITS.unknownTableRetrySpreadMs);
    }
    expect(qc.getQueryState(liveKeys.tables())?.isInvalidated).toBe(true);
    expect(ws.subscribes().filter((t) => t === 'new-table')).toHaveLength(1 + LIVE_LIMITS.unknownTableRetries);
    // the table becomes known: the next ask is answered
    await tick(120_000);
    expect(ws.subscribes().filter((t) => t === 'new-table')).toHaveLength(1 + LIVE_LIMITS.unknownTableRetries);
  });

  it('LIV-004 AC2: UNAVAILABLE names its table: only that table is asked again, after a growing delay; the socket stays', async () => {
    make();
    const { ws } = await connected(['t1', 't2']);
    ws.ack('t1');
    rnd = 0.5;
    ws.receive({ type: 'error', code: 'UNAVAILABLE', table: 't2' });
    await tick();
    expect(client.getConnection().connected).toBe(true);
    expect(FakeSocket.all).toHaveLength(1);
    expect(client.followedTables()).toEqual(['t1']);
    expect(client.tableStatus('t2')).toBe('stale');
    // first retry: loadRetryMinMs + half the spread at rnd 0.5
    await tick(LIVE_LIMITS.loadRetryMinMs + LIVE_LIMITS.loadRetrySpreadMs / 2 - 1);
    expect(ws.subscribes().filter((t) => t === 't2')).toHaveLength(1);
    await tick(1);
    expect(ws.subscribes().filter((t) => t === 't2')).toHaveLength(2);
    ws.ack('t2');
    await tick();
    expect(client.followedTables()).toEqual(['t1', 't2']);
  });

  it('LIV-004 AC2: RATE_LIMITED for one table (the hub queue is full) is retried for that table, never refused', async () => {
    make();
    const { ws } = await connected(['t1']);
    ws.receive({ type: 'error', code: 'RATE_LIMITED', table: 't1' });
    await tick(10_000);
    expect(ws.subscribes().filter((t) => t === 't1').length).toBeGreaterThanOrEqual(2);
    ws.ack('t1');
    await tick();
    expect(client.followedTables()).toEqual(['t1']);
  });

  it('LIV-004 AC2: an error frame that names no table ends the socket and a new one is opened after the random delay', async () => {
    make();
    const { ws } = await connected(['t1']);
    ws.receive({ type: 'error', code: 'RATE_LIMITED' });
    expect(ws.closedByClient).toBe(1000);
    expect(client.getConnection().connected).toBe(false);
    await tick(LIVE_LIMITS.reconnectFirstWindowMs);
    expect(FakeSocket.all).toHaveLength(2);
  });

  it('LIV-004 AC2: a table the hub deleted (unsubscribed without our asking) is no longer followed and is not asked again on that socket', async () => {
    make();
    const { ws } = await connected(['t1']);
    ws.ack('t1');
    qc.setQueryData(liveKeys.tables(), []);
    ws.receive({ type: 'unsubscribed', table: 't1' });
    await tick(120_000);
    expect(client.followedTables()).toEqual([]);
    expect(ws.subscribes()).toEqual(['t1']);
    expect(client.tableStatus('t1')).toBe('stale');
    expect(qc.getQueryState(liveKeys.tables())?.isInvalidated).toBe(true);
  });

  it('LIV-004 AC2: an id the server cannot accept is never sent', async () => {
    make();
    const { ws } = await connected(['ok-1', 'has space', '', 'x'.repeat(65), 'ä']);
    expect(ws.sent).toEqual([{ action: 'subscribe', table: 'ok-1' }]);
  });

  it('LIV-004 AC2: no more than 50 messages in 10 seconds; the rest waits', async () => {
    make();
    const ids = Array.from({ length: 30 }, (_, i) => `a${i}`);
    const { ws, handle } = await connected(ids);
    client.watch(['keep']);
    handle.update([]);
    await tick();
    handle.update(Array.from({ length: 30 }, (_, i) => `b${i}`));
    await tick();
    expect(ws.sent.length).toBe(LIVE_LIMITS.maxMessagesPerWindow);
    await tick(LIVE_LIMITS.messageWindowMs);
    expect(ws.sent.length).toBe(30 + 1 + 30 + 30);
  });
});

describe('LIV-004: reconnecting', () => {
  it('LIV-004 AC2: after a lost connection (1006, 1012, 1013) the retry comes after a random delay of 1 to 6 seconds, then longer', async () => {
    for (const code of [1006, 1012, 1013]) {
      FakeSocket.all = [];
      make();
      const { ws } = await connected(['t1']);
      rnd = 0;
      ws.serverClose(code);
      await tick(LIVE_LIMITS.reconnectMinMs - 1);
      expect(FakeSocket.all).toHaveLength(1);
      await tick(2);
      expect(FakeSocket.all).toHaveLength(2);
      client.dispose();
      FakeSocket.all = [];
      make();
      const c = await connected(['t1']);
      rnd = 0.999;
      c.ws.serverClose(code);
      await tick(5_900);
      expect(FakeSocket.all).toHaveLength(1);
      await tick(200);
      expect(FakeSocket.all).toHaveLength(2);
      client.dispose();
    }
  });

  it('LIV-004 AC2: the delay grows to about 30 seconds and starts over only after a connection that stayed up', async () => {
    make();
    rnd = 0.999;
    const { ws } = await connected(['t1']);
    ws.serverClose(1006); // window 6 s
    await tick(6_000);
    last().serverClose(1006); // opened never: attempt 2, window 12 s
    expect(FakeSocket.all).toHaveLength(2);
    await tick(11_900);
    expect(FakeSocket.all).toHaveLength(2);
    await tick(200);
    expect(FakeSocket.all).toHaveLength(3);
    last().serverClose(1006);
    await tick(23_900);
    expect(FakeSocket.all).toHaveLength(3);
    await tick(200);
    expect(FakeSocket.all).toHaveLength(4);
    last().serverClose(1006);
    await tick(29_900); // capped at 30 s
    expect(FakeSocket.all).toHaveLength(4);
    await tick(200);
    expect(FakeSocket.all).toHaveLength(5);
    // one that stays up long enough: the next delay is short again
    last().open();
    last().ack('t1');
    await tick(LIVE_LIMITS.stableAfterMs - 5_000);
    last().ack('t1'); // the heartbeat's question, if it came
    await tick(5_001);
    last().serverClose(1006);
    await tick(6_100);
    expect(FakeSocket.all).toHaveLength(6);
    // one that drops quickly does not reset
    last().open();
    await tick(1_000);
    last().serverClose(1006);
    await tick(6_100);
    expect(FakeSocket.all).toHaveLength(6);
    await tick(6_000);
    expect(FakeSocket.all).toHaveLength(7);
  });

  it('LIV-004 AC2: after close code 1008 the client waits minutes, even when the tab comes back', async () => {
    make();
    const { ws } = await connected(['t1']);
    rnd = 0;
    ws.serverClose(1008);
    await tick(119_000);
    expect(FakeSocket.all).toHaveLength(1);
    visibility.set(false);
    visibility.set(true);
    await tick(500);
    expect(FakeSocket.all).toHaveLength(1);
    await tick(1_000);
    expect(FakeSocket.all).toHaveLength(2);
  });

  it('LIV-004 AC2: a reconnected socket subscribes to the tables again and loads them', async () => {
    make();
    const { ws } = await connected(['t1', 't2']);
    ws.ack('t1');
    ws.ack('t2');
    await tick();
    ws.serverClose(1012);
    expect(client.getConnection().connected).toBe(false);
    await tick(6_000);
    const ws2 = last();
    expect(ws2).not.toBe(ws);
    ws2.open();
    expect(client.getConnection().connected).toBe(true);
    expect(ws2.subscribes()).toEqual(['t1', 't2']);
    loads.length = 0;
    ws2.ack('t1');
    ws2.ack('t2');
    await tick();
    expect(loads).toEqual(['t1', 't2']);
  });

  it('LIV-004 AC2: the connection state says whether it is connected, since when, and whether a socket is wanted', async () => {
    vi.setSystemTime(new Date('2026-12-29T10:00:00Z'));
    make();
    const seen: boolean[] = [];
    client.subscribeConnection(() => seen.push(client.getConnection().connected));
    expect(client.getConnection()).toMatchObject({ connected: false, wanted: false });
    const { ws } = await connected(['t1']);
    const t0 = Date.now();
    expect(client.getConnection()).toEqual({ connected: true, since: t0, wanted: true });
    await tick(5_000);
    ws.serverClose(1006);
    expect(client.getConnection()).toEqual({ connected: false, since: t0 + 5_000, wanted: true });
    expect(seen).toContain(false);
  });
});

describe('LIV-006: a followed table is loaded again while the socket is down', () => {
  it('LIV-006 AC1: a followed table is reloaded every 3 s while the socket is down', async () => {
    loaded.t1 = { seq: 2, score: null };
    make();
    client.watch(['t1']);
    await tick();
    expect(loads).toEqual([]);
    // the first poll after a random 0 to 500 ms on top of 3 s (rnd is 0.5 here)
    await tick(3_250);
    expect(loads).toEqual(['t1']);
    expect(entry('t1')?.seq).toBe(2);
    await tick(3_000);
    expect(loads).toEqual(['t1', 't1']);
  });

  it('LIV-006 AC1: a load still in flight is not started again for the same table', async () => {
    make({ loadTable: (id) => (loads.push(id), new Promise<LiveTableEntry>(() => undefined)) });
    client.watch(['t1']);
    await tick(3_250);
    expect(loads).toEqual(['t1']);
    await tick(3_000);
    expect(loads).toEqual(['t1']);
  });

  it('LIV-006 AC2: table reloads stop when the socket opens', async () => {
    make();
    client.watch(['t1']);
    await tick(3_250);
    expect(loads).toEqual(['t1']);
    last().open();
    await tick(12_000);
    expect(loads).toEqual(['t1']);
  });

  it('LIV-006 AC2: a hidden tab stops the table reloads', async () => {
    make();
    client.watch(['t1']);
    await tick(3_250);
    expect(loads).toEqual(['t1']);
    visibility.set(false);
    await tick(9_000);
    expect(loads).toEqual(['t1']);
  });

  it('LIV-006 AC2: when the socket drops again the table reloads start again', async () => {
    make();
    const { ws } = await connected(['t1']);
    ws.ack('t1');
    await tick();
    const before = loads.length;
    ws.serverClose(1006);
    await tick(6_000 + 3_250);
    expect(loads.length).toBeGreaterThan(before);
  });
});
