import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { createLiveClient, LIVE_LIMITS, type LiveClient, type LiveClientOptions, type OnlineSource } from './client';
import { liveKeys } from './keys';
import type { LiveTableEntry } from './protocol';
import { FakeSocket, fakeVisibility, refresh, score } from './test-support';

// What the review of the first version found: refresh events during a load, a connection that came back
// without the shared data, a dead socket, deadlines, failed loads, and the small cases.

let qc: QueryClient;
let client: LiveClient;
let loads: string[];
let loaded: Record<string, LiveTableEntry>;
let rnd: number;
let onlineListener: (() => void) | null;
let invalidated: string[];

const online: OnlineSource = {
  subscribe(l) {
    onlineListener = l;
    return () => {
      onlineListener = null;
    };
  },
};

function make(extra: Partial<LiveClientOptions> = {}) {
  client = createLiveClient({
    queryClient: qc,
    url: 'ws://test.example/ws',
    createSocket: (u) => new FakeSocket(u),
    visibility: fakeVisibility(),
    online,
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
async function connected(tables: string[], ack = true) {
  const handle = client.watch(tables);
  await tick();
  const ws = last();
  ws.open();
  if (ack) {
    for (const t of tables) ws.ack(t);
    await tick();
  }
  return { ws, handle };
}
const entry = (t: string) => qc.getQueryData<LiveTableEntry>(liveKeys.table(t));
const count = (key: string) => invalidated.filter((k) => k === key).length;
const K = {
  standings: JSON.stringify(liveKeys.standings()),
  bracket: JSON.stringify(liveKeys.bracket()),
  tables: JSON.stringify(liveKeys.tables()),
};

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.all = [];
  qc = new QueryClient();
  invalidated = [];
  const original = qc.invalidateQueries.bind(qc);
  qc.invalidateQueries = ((filters?: { queryKey?: unknown }) => {
    invalidated.push(JSON.stringify(filters?.queryKey));
    return original(filters as never);
  }) as typeof qc.invalidateQueries;
  loads = [];
  loaded = {};
  rnd = 0.5;
  onlineListener = null;
});
afterEach(() => {
  client?.dispose();
  vi.useRealTimers();
});

describe('LIV-005 AC1: what a refresh event names is invalidated even when the snapshot covers the table', () => {
  for (const [what, keys] of [
    ['standings', ['standings']],
    ['bracket', ['bracket']],
    ['table', ['tables']],
    ['stage', ['tables', 'standings', 'bracket']],
  ] as const) {
    it(`LIV-005 AC1: a burst during a load (match 5, ${what} 6, queue 7, snapshot 7) still invalidates ${keys.join(', ')}`, async () => {
      let resolve!: (e: LiveTableEntry) => void;
      make({ loadTable: () => new Promise((r) => (resolve = r)) });
      const { ws } = await connected(['t1'], false);
      ws.ack('t1');
      await tick();
      invalidated.length = 0; // what the connection itself invalidated is not the point here
      ws.event(refresh('t1', 5, 'match'));
      ws.event(refresh('t1', 6, what));
      ws.event(refresh('t1', 7, 'queue'));
      resolve({ seq: 7, score: null });
      await tick(LIVE_LIMITS.reloadJitterMs); // the shared keys are flushed after a random 0 to 500 ms
      for (const key of keys) expect(count(K[key]), key).toBeGreaterThanOrEqual(1);
      expect(entry('t1')?.seq).toBe(7);
    });
  }
});

describe('LIV-005 AC1: after a connection the shared data is invalidated once', () => {
  it('LIV-005 AC1: once the tables are subscribed, standings, bracket and the table list are invalidated once; again after a reconnect', async () => {
    make();
    const { ws } = await connected(['t1', 't2'], false);
    ws.ack('t1');
    expect(count(K.standings)).toBe(0); // t2 is not answered yet
    ws.ack('t2');
    await tick(LIVE_LIMITS.reloadJitterMs);
    for (const key of [K.standings, K.bracket, K.tables]) expect(count(key)).toBe(1);
    ws.event(score('t1', 1));
    await tick(40_000);
    expect(count(K.standings)).toBe(1);
    ws.serverClose(1006);
    await tick(6_000);
    const ws2 = last();
    ws2.open();
    ws2.ack('t1');
    ws2.ack('t2');
    await tick(LIVE_LIMITS.reloadJitterMs);
    for (const key of [K.standings, K.bracket, K.tables]) expect(count(key)).toBe(2);
  });
});

describe('LIV-005: a socket that looks open but is dead', () => {
  it('LIV-005 AC1: about every 30 seconds a followed table is subscribed again; the answer keeps the socket', async () => {
    make();
    const { ws } = await connected(['t1']);
    expect(ws.subscribes()).toEqual(['t1']);
    await tick(LIVE_LIMITS.heartbeatMs * 1.1);
    expect(ws.subscribes()).toEqual(['t1', 't1']);
    ws.ack('t1');
    await tick(LIVE_LIMITS.answerDeadlineMs + 1);
    expect(FakeSocket.all).toHaveLength(1);
    expect(client.getConnection().connected).toBe(true);
  });

  it('LIV-005 AC1: no answer within the deadline: the socket is treated as failed and replaced after the random delay', async () => {
    make();
    const { ws } = await connected(['t1']);
    await tick(LIVE_LIMITS.heartbeatMs * 1.1);
    await tick(LIVE_LIMITS.answerDeadlineMs + 1);
    expect(client.getConnection().connected).toBe(false);
    expect(ws.closedByClient).toBe(1000);
    await tick(LIVE_LIMITS.reconnectFirstWindowMs);
    expect(FakeSocket.all).toHaveLength(2);
  });

  it('LIV-005 AC1: the browser saying online asks at once, and the check counts towards the 50 messages', async () => {
    make();
    const { ws } = await connected(['t1']);
    onlineListener!();
    expect(ws.subscribes()).toEqual(['t1', 't1']);
    await tick(LIVE_LIMITS.answerDeadlineMs + 1);
    expect(client.getConnection().connected).toBe(false);

    // 49 messages already sent in this window: the check is the 50th, the next waits
    client.dispose();
    FakeSocket.all = [];
    make();
    const ids = Array.from({ length: 30 }, (_, i) => `a${i}`);
    const c = await connected(ids);
    c.handle.update([...ids.slice(0, 11)]); // 19 unsubscribes: 49 in all
    await tick();
    expect(c.ws.sent).toHaveLength(49);
    onlineListener!();
    onlineListener!();
    expect(c.ws.sent).toHaveLength(50);
    await tick(LIVE_LIMITS.messageWindowMs);
    expect(c.ws.sent).toHaveLength(51);
  });

  it('LIV-005 AC1: a subscribe that is never answered fails the socket', async () => {
    make();
    const { ws } = await connected(['t1'], false);
    await tick(LIVE_LIMITS.answerDeadlineMs - 1);
    expect(client.getConnection().connected).toBe(true);
    await tick(2);
    expect(client.getConnection().connected).toBe(false);
    expect(ws.closedByClient).toBe(1000);
  });
});

describe('LIV-005: loads and buffers', () => {
  it('LIV-005 AC1: a load gets an abort signal and is aborted after its deadline, then tried again', async () => {
    const signals: AbortSignal[] = [];
    make({
      loadTable: (_id, signal) => {
        signals.push(signal);
        return signals.length === 1 ? new Promise(() => undefined) : Promise.resolve({ seq: 4, score: null });
      },
    });
    const { ws } = await connected(['t1']);
    expect(signals[0]!.aborted).toBe(false);
    ws.ack('t1'); // the heartbeat's question later, if any
    await tick(LIVE_LIMITS.loadDeadlineMs + 1);
    expect(signals[0]!.aborted).toBe(true);
    await tick(LIVE_LIMITS.loadRetryMinMs + LIVE_LIMITS.loadRetrySpreadMs);
    expect(entry('t1')?.seq).toBe(4);
  });

  it('LIV-005 AC1: the buffer of a loading table is capped; when it is full it is dropped and the table loads again', async () => {
    const resolvers: Array<(e: LiveTableEntry) => void> = [];
    make({ loadTable: () => new Promise((r) => resolvers.push(r)) });
    const { ws } = await connected(['t1']);
    invalidated.length = 0;
    for (let i = 1; i <= LIVE_LIMITS.maxBufferedEvents + 1; i++) ws.event(score('t1', i));
    await tick(LIVE_LIMITS.reloadJitterMs);
    expect(count(K.standings)).toBeGreaterThanOrEqual(1);
    resolvers[0]!({ seq: 3, score: null });
    await tick(LIVE_LIMITS.minReloadGapMs + LIVE_LIMITS.reloadJitterMs);
    expect(resolvers).toHaveLength(2); // loaded again
    resolvers[1]!({ seq: 300, score: null });
    await tick();
    expect(entry('t1')?.seq).toBe(300);
  });

  it('LIV-005 AC1: after four failed loads it keeps trying, with a growing delay, for as long as the table is followed', async () => {
    let calls = 0;
    make({ loadTable: () => (++calls <= 6 ? Promise.reject(new Error('down')) : Promise.resolve({ seq: 9, score: null })) });
    rnd = 1;
    const { ws } = await connected(['t1']);
    await tick(1);
    const delays: number[] = [];
    for (let n = 1; n <= 6; n++) {
      const before = calls;
      let waited = 0;
      while (calls === before && waited < 70_000) {
        ws.ack('t1'); // answers the heartbeat's question, so the socket lives
        await tick(100);
        waited += 100;
      }
      delays.push(waited);
    }
    expect(calls).toBe(7);
    expect(delays.every((d, i) => i === 0 || d >= delays[i - 1]! - 200)).toBe(true);
    expect(delays[5]!).toBeGreaterThan(delays[1]!);
    expect(delays[5]!).toBeLessThanOrEqual(LIVE_LIMITS.loadRetryMaxMs + 200);
    ws.ack('t1');
    await tick();
    expect(entry('t1')?.seq).toBe(9);
  });

  it('LIV-005 AC1: a score event for another match than the entry holds reloads the table and is not merged', async () => {
    loaded.t1 = { seq: 1, score: { match: 'match-1', sets: [0, 0], points: [1, 0], server: 'A', setIndex: 1, timeoutEndsAt: null } };
    make();
    const { ws } = await connected(['t1']);
    await tick(LIVE_LIMITS.minReloadGapMs);
    loaded.t1 = { seq: 2, score: { match: 'match-2', sets: [0, 0], points: [0, 0], server: 'B', setIndex: 1, timeoutEndsAt: null } };
    loads.length = 0;
    ws.event(score('t1', 2, { match: 'match-2', points: [5, 5] }));
    expect(entry('t1')?.score?.match).toBe('match-1');
    await tick(LIVE_LIMITS.minReloadGapMs + LIVE_LIMITS.reloadJitterMs);
    expect(loads).toEqual(['t1']);
    expect(entry('t1')?.score).toMatchObject({ match: 'match-2', points: [0, 0] });
  });
});

describe('LIV-004: the cache entry of a followed table', () => {
  it('LIV-004 AC2: a followed table is never collected from the cache, and it is removed when its last follower leaves', async () => {
    make();
    const { ws, handle } = await connected(['t1']);
    expect(entry('t1')?.seq).toBe(0);
    expect(qc.getQueryCache().find({ queryKey: liveKeys.table('t1') })?.gcTime).toBe(Infinity);
    ws.event(score('t1', 1));
    handle.release();
    await tick();
    expect(qc.getQueryData(liveKeys.table('t1'))).toBeUndefined();
  });

  it('LIV-004 AC2: leaving and following again at once keeps the entry', async () => {
    make();
    const { handle } = await connected(['t1']);
    handle.release();
    client.watch(['t1']);
    await tick();
    expect(entry('t1')?.seq).toBe(0);
  });
});

describe('LIV-005: bursts are spread out', () => {
  it('LIV-005 AC1: a resync invalidates each shared key once, however many tables are shown, and reloads every table', async () => {
    make();
    const ids = ['t1', 't2', 't3', 't4'];
    const { ws } = await connected(ids);
    await tick(LIVE_LIMITS.minReloadGapMs);
    loads.length = 0;
    invalidated.length = 0;
    ws.receive({ type: 'resync' });
    await tick(LIVE_LIMITS.resyncSpreadMs);
    for (const key of [K.standings, K.bracket, K.tables]) expect(count(key)).toBe(1);
    await tick(LIVE_LIMITS.minReloadGapMs);
    expect(loads.sort()).toEqual(ids);
  });

  it('LIV-005 AC2: a reload after an ordinary refresh or a gap waits a random 0 to 500 ms', async () => {
    make();
    const { ws } = await connected(['t1']);
    await tick(LIVE_LIMITS.minReloadGapMs);
    loads.length = 0;
    rnd = 0.9;
    ws.event(refresh('t1', 1, 'queue'));
    await tick(LIVE_LIMITS.reloadJitterMs * 0.9 - 20);
    expect(loads).toEqual([]); // the random wait is 450 ms
    await tick(40);
    expect(loads).toEqual(['t1']);
  });
});

describe('LIV-004 and LIV-005: small cases', () => {
  it('LIV-005 AC1: an older snapshot than an event seen is asked for again, and the table shows as stale meanwhile', async () => {
    const calls: number[] = [];
    make({
      loadTable: () => {
        calls.push(calls.length);
        return Promise.resolve({ seq: calls.length === 1 ? 3 : 8, score: null });
      },
    });
    const { ws } = await connected(['t1'], false);
    ws.ack('t1');
    ws.event(score('t1', 8)); // seen while the first (old) snapshot was loading
    await tick();
    expect(calls).toHaveLength(1);
    expect(client.tableStatus('t1')).toBe('stale');
    await tick(LIVE_LIMITS.minReloadGapMs);
    expect(calls).toHaveLength(2);
    expect(client.tableStatus('t1')).toBe('current');
  });

  it('LIV-004 AC2: a refused table, a table without a socket and an unknown table are stale', async () => {
    make();
    expect(client.tableStatus('t1')).toBe('stale');
    const { ws } = await connected(['t1', 'bad'], false);
    ws.ack('t1');
    ws.receive({ type: 'error', code: 'TOO_MANY_SUBSCRIPTIONS', table: 'bad' });
    await tick();
    expect(client.tableStatus('t1')).toBe('current');
    expect(client.tableStatus('bad')).toBe('stale');
    ws.serverClose(1006);
    expect(client.tableStatus('t1')).toBe('stale');
  });

  it('LIV-004 AC2: an answer that is an error to a liveness check keeps the socket and the tables', async () => {
    make();
    const { ws } = await connected(['t1']);
    ws.ack('t1');
    await tick(LIVE_LIMITS.heartbeatMs);
    expect(ws.subscribes().filter((t) => t === 't1')).toHaveLength(2);
    ws.receive({ type: 'error', code: 'UNAVAILABLE', table: 't1' });
    await tick(LIVE_LIMITS.answerDeadlineMs + 1_000);
    expect(FakeSocket.all).toHaveLength(1);
    expect(client.followedTables()).toEqual(['t1']);
    expect(client.getConnection().connected).toBe(true);
  });

  it('LIV-004 AC2: table ids of 58 characters or more are never sent, 57 are', async () => {
    make();
    const { ws } = await connected(['a'.repeat(57), 'b'.repeat(58)], false);
    expect(ws.subscribes()).toEqual(['a'.repeat(57)]);
  });

  it('LIV-004 AC2: leaving a table and following it again quickly does not take the first answer for the second', async () => {
    make();
    const { ws, handle } = await connected(['t1'], false);
    expect(ws.subscribes()).toEqual(['t1']);
    handle.update([]);
    client.watch(['other']); // keeps the socket
    await tick();
    handle.update(['t1']);
    await tick();
    expect(ws.sent.map((m) => `${m.action}:${m.table}`)).toEqual(['subscribe:t1', 'unsubscribe:t1', 'subscribe:other', 'subscribe:t1']);
    ws.ack('t1'); // answers the first subscribe
    ws.receive({ type: 'unsubscribed', table: 't1' });
    await tick();
    expect(loads).toEqual([]); // the second subscribe has not been answered
    ws.ack('other');
    ws.ack('t1');
    await tick();
    expect(loads).toContain('t1');
  });

});

describe('LIV-005 AC1: a shared key that is fetched while an event arrives', () => {
  it('LIV-005 AC1: a first fetch that runs without data when the change comes is cancelled, so its old result does not clear the change', async () => {
    make();
    const { ws } = await connected(['t1']);
    await tick(LIVE_LIMITS.reloadJitterMs);
    let resolveFetch!: (v: unknown) => void;
    const first = qc
      .fetchQuery({
        queryKey: liveKeys.standings(),
        queryFn: () => new Promise((r) => (resolveFetch = r)),
      })
      .catch(() => undefined); // cancelled by the flush: the rejection is expected
    ws.event(refresh('t1', 1, 'standings'));
    await tick(LIVE_LIMITS.reloadJitterMs);
    resolveFetch([]); // the old fetch answers late, with the state before the change
    await first;
    await tick();
    expect(qc.getQueryState(liveKeys.standings())?.isInvalidated).toBe(true);
  });
});

describe('LIV-005 AC1: shared keys are merged and flushed once', () => {
  it('LIV-005 AC1: the same shared key from ten tables in one moment is invalidated once', async () => {
    make();
    const tables = Array.from({ length: 10 }, (_, i) => `t${i}`);
    const { ws } = await connected(tables);
    await tick(LIVE_LIMITS.reloadJitterMs);
    invalidated.length = 0;
    for (const t of tables) ws.event(refresh(t, 1, 'standings'));
    await tick(LIVE_LIMITS.reloadJitterMs);
    expect(count(K.standings)).toBe(1);
  });

  it('LIV-005 AC1: invalidations waiting for their flush are dropped with the socket state; the next connection refreshes them', async () => {
    make();
    const { ws } = await connected(['t1']);
    await tick(LIVE_LIMITS.reloadJitterMs);
    qc.setQueryData(liveKeys.standings(), []);
    invalidated.length = 0;
    ws.event(refresh('t1', 1, 'standings'));
    ws.serverClose(1006);
    // the pending flush does not run, but the standings are marked stale now, so their next fetch runs
    expect(qc.getQueryState(liveKeys.standings())?.isInvalidated).toBe(true);
    expect(count(K.standings)).toBe(1);
    await tick(6_000);
    const ws2 = last();
    ws2.open();
    ws2.ack('t1');
    await tick(LIVE_LIMITS.reloadJitterMs);
    expect(count(K.standings)).toBe(2);
  });
});

describe('LIV-005 AC1: a resync after failed loads', () => {
  it('LIV-005 AC1: on resync a table that waits after failed loads loads at once, within the random 0 to 500 ms', async () => {
    let fail = true;
    make({
      loadTable: (id) => {
        loads.push(id);
        return fail ? Promise.reject(new Error('down')) : Promise.resolve({ seq: 0, score: null });
      },
    });
    const { ws } = await connected(['t1']);
    expect(loads).toHaveLength(1); // the first load failed; the retry is due in 2 to 6 s
    fail = false;
    ws.receive({ type: 'resync' });
    await tick(LIVE_LIMITS.resyncSpreadMs * 0.5 + LIVE_LIMITS.reloadJitterMs * 0.5 + 10);
    expect(loads).toHaveLength(2);
  });
});

describe('LIV-005 AC1: what a load keeps', () => {
  it('LIV-005 AC1: events that came while a failed load waited are applied by the next load, not lost', async () => {
    let fail = true;
    make({
      loadTable: (id) => {
        loads.push(id);
        return fail ? Promise.reject(new Error('down')) : Promise.resolve({ seq: 0, score: null });
      },
    });
    const { ws } = await connected(['t1']);
    expect(loads).toHaveLength(1); // the first load failed; the retry is due in 2 to 6 s
    ws.event(score('t1', 1, { match: 'match-1', points: [7, 3] }));
    fail = false;
    await tick(LIVE_LIMITS.loadRetryMaxMs);
    expect(loads.length).toBeGreaterThanOrEqual(2);
    expect(entry('t1')?.score).toMatchObject({ match: 'match-1', points: [7, 3] });
  });
});
