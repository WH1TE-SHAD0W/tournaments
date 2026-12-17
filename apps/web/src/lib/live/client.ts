import type { QueryClient } from '@tanstack/react-query';
import { ALL_REFRESH, liveKeys, refreshTargets, type RefreshTargets } from './keys';
import {
  parseServerMessage,
  scoreOf,
  TABLE_ID_PATTERN,
  type LiveEvent,
  type LiveTableEntry,
} from './protocol';

/**
 * The browser side of the live updates (LIV-004 items 2 and 3, LIV-005): one WebSocket per tab,
 * shared by every component. A component calls `watch(tableIds)` and later `release()`; a counter per
 * table decides what the socket follows. Events write into the TanStack Query cache (`keys.ts`).
 *
 * Rules the code keeps (review of the server side):
 * - Reconnect after a random delay, spread over several seconds at first and growing to about 30 s;
 *   the growth is reset only by a connection that stayed up for a while. 1006 is treated like 1012 and
 *   1013 (a refused handshake is reported as 1006 too); after 1008 wait minutes.
 * - Table data is loaded only after the server's `subscribed`; events that are not newer than the loaded
 *   state are dropped; a gap in `seq` reloads the table; `resync` reloads every table shown, after a
 *   random delay.
 * - The socket is closed while the tab is hidden and while nothing is watched.
 * - At most 32 tables and 50 messages per 10 s per socket (the server allows 60); a table the server
 *   refuses is not asked for again on that socket, except an unknown one (INVALID_TABLE: a new table
 *   needs up to 15 s to be known), which is asked for a few more times. UNAVAILABLE (no database yet)
 *   is treated like a failed connection. A snapshot older than an event seen is loaded again after 1 s.
 */

export const LIVE_LIMITS = {
  maxTables: 32,
  /** The server allows 60 per 10 s; stay under it. */
  maxMessagesPerWindow: 50,
  messageWindowMs: 10_000,
  /** First reconnect: spread over this window, then it doubles up to the maximum. */
  reconnectFirstWindowMs: 6_000,
  reconnectMinMs: 1_000,
  reconnectMaxMs: 30_000,
  /** A connection must stay up this long before the growth of the delay starts over. */
  stableAfterMs: 30_000,
  /** After close code 1008 (policy). */
  policyWaitMinMs: 120_000,
  policyWaitMaxMs: 300_000,
  /** `resync`: every phone reloads at a random moment in this window. */
  resyncSpreadMs: 3_000,
  /** Reload of one table: retries after a failure, and the least time between two reloads. */
  loadRetryMinMs: 2_000,
  loadRetrySpreadMs: 4_000,
  loadRetries: 3,
  minReloadGapMs: 1_000,
  /** A table unknown to the server (brand new): ask again this many times, this far apart. */
  unknownTableRetries: 3,
  unknownTableRetryMinMs: 5_000,
  unknownTableRetrySpreadMs: 5_000,
} as const;

/** Loads a table's state; returns null when no snapshot is available (then only events fill the entry). */
export type LiveTableLoader = (tableId: string) => Promise<LiveTableEntry> | null;

export interface LiveSocket {
  readonly readyState: number;
  onopen: ((ev: unknown) => void) | null;
  onclose: ((ev: { code: number }) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export interface VisibilitySource {
  isVisible(): boolean;
  subscribe(listener: () => void): () => void;
}

export interface LiveClientOptions {
  queryClient: QueryClient;
  /** Loads the current state of a table (the snapshot route, #209). Without it only events fill the entry. */
  loadTable?: LiveTableLoader;
  /** Socket address; default `/ws` on the page's own host. */
  url?: string | (() => string);
  createSocket?: (url: string) => LiveSocket;
  visibility?: VisibilitySource;
  random?: () => number;
  now?: () => number;
}

/** What the connection is doing; polling (LIV-006) and the offline badge build on this. */
export interface LiveConnectionState {
  /** The socket is open. */
  connected: boolean;
  /** Since when `connected` has had this value (ms since the epoch; the client's creation at first). */
  since: number;
  /** A socket is wanted: something is watched and the tab is visible. False means idle, not broken. */
  wanted: boolean;
}

export interface LiveWatch {
  /** Replaces the table ids this handle follows (a table added to the list is followed from now on). */
  update(tableIds: readonly string[]): void;
  release(): void;
}

const OPEN = 1;

type Phase = 'subscribing' | 'loading' | 'live';
interface TableState {
  phase: Phase;
  /** Sequence number of the newest state held; null until known. */
  seq: number | null;
  buffer: LiveEvent[];
  generation: number;
  reloadTimer: ReturnType<typeof setTimeout> | null;
  reloadAgain: boolean;
  lastLoadAt: number;
  failures: number;
}

export interface LiveClient {
  watch(tableIds: readonly string[]): LiveWatch;
  getConnection(): LiveConnectionState;
  subscribeConnection(listener: () => void): () => void;
  /** Tables the socket follows now (for tests and diagnostics). */
  followedTables(): string[];
  dispose(): void;
}

function defaultUrl(): string {
  const { protocol, host } = globalThis.location;
  return `${protocol === 'https:' ? 'wss:' : 'ws:'}//${host}/ws`;
}

const documentVisibility: VisibilitySource = {
  isVisible: () => typeof document === 'undefined' || document.visibilityState !== 'hidden',
  subscribe(listener) {
    document.addEventListener('visibilitychange', listener);
    return () => document.removeEventListener('visibilitychange', listener);
  },
};

export function createLiveClient(options: LiveClientOptions): LiveClient {
  const { queryClient } = options;
  const random = options.random ?? Math.random;
  const now = options.now ?? Date.now;
  const visibility = options.visibility ?? documentVisibility;
  const createSocket =
    options.createSocket ??
    ((url: string) => new WebSocket(url) as unknown as LiveSocket);
  const L = LIVE_LIMITS;

  /** Per table: how many handles follow it (insertion order = order of asking). */
  const counters = new Map<string, number>();
  const handles = new Set<{ ids: Set<string> }>();
  const states = new Map<string, TableState>();
  /** Tables the server refused on the current socket. */
  const refused = new Set<string>();
  const unknownRetries = new Map<string, number>();
  const unknownTimers = new Set<ReturnType<typeof setTimeout>>();

  let socket: LiveSocket | null = null;
  let disposed = false;
  let reconcileQueued = false;
  let attempt = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let blockedUntil = 0;
  let stableTimer: ReturnType<typeof setTimeout> | null = null;
  let resyncTimer: ReturnType<typeof setTimeout> | null = null;
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  let outbox: Array<{ action: 'subscribe' | 'unsubscribe'; table: string }> = [];
  let inflight: Array<{ action: 'subscribe' | 'unsubscribe'; table: string }> = [];
  let sentAt: number[] = [];

  let connection: LiveConnectionState = { connected: false, since: now(), wanted: false };
  const listeners = new Set<() => void>();
  function setConnection(patch: Partial<LiveConnectionState>): void {
    const next = { ...connection, ...patch };
    if (next.connected === connection.connected && next.wanted === connection.wanted) return;
    if (next.connected !== connection.connected) next.since = now();
    connection = next;
    for (const l of [...listeners]) l();
  }

  const desired = (): string[] => {
    const out: string[] = [];
    for (const [id, n] of counters) {
      if (n > 0 && TABLE_ID_PATTERN.test(id) && !refused.has(id)) out.push(id);
    }
    return out.slice(0, L.maxTables);
  };
  const anyWatched = (): boolean => [...counters.values()].some((n) => n > 0);

  function scheduleReconcile(): void {
    if (reconcileQueued || disposed) return;
    reconcileQueued = true;
    // A deferral of one microtask: React StrictMode (mount, unmount, mount) must not open a socket twice.
    queueMicrotask(() => {
      reconcileQueued = false;
      reconcile();
    });
  }

  function clearTimers(): void {
    if (reconnectTimer) clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  function dropSocketState(): void {
    for (const s of states.values()) if (s.reloadTimer) clearTimeout(s.reloadTimer);
    states.clear();
    outbox = [];
    inflight = [];
    sentAt = [];
    refused.clear();
    unknownRetries.clear();
    for (const t of unknownTimers) clearTimeout(t);
    unknownTimers.clear();
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = null;
    if (stableTimer) clearTimeout(stableTimer);
    stableTimer = null;
    if (resyncTimer) clearTimeout(resyncTimer);
    resyncTimer = null;
  }

  function closeSocket(): void {
    const ws = socket;
    socket = null;
    if (ws) {
      ws.onopen = ws.onclose = ws.onmessage = ws.onerror = null;
      try {
        ws.close(1000, 'idle');
      } catch {
        // already closed
      }
    }
    dropSocketState();
  }

  function reconcile(): void {
    if (disposed) return;
    const want = anyWatched() && visibility.isVisible();
    if (!want) {
      clearTimers();
      closeSocket();
      setConnection({ connected: false, wanted: false });
      return;
    }
    setConnection({ wanted: true });
    if (!socket) {
      if (reconnectTimer) return;
      const wait = blockedUntil - now();
      if (wait > 0) scheduleReconnect(wait);
      else connect();
      return;
    }
    if (socket.readyState === OPEN) syncSubscriptions();
  }

  function scheduleReconnect(delay: number): void {
    if (reconnectTimer) clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      reconcile();
    }, delay);
  }

  function backoff(): number {
    const window = Math.min(L.reconnectMaxMs, L.reconnectFirstWindowMs * 2 ** attempt);
    attempt += 1;
    return L.reconnectMinMs + random() * (window - L.reconnectMinMs);
  }

  function connect(): void {
    const url = typeof options.url === 'function' ? options.url() : (options.url ?? defaultUrl());
    let ws: LiveSocket;
    try {
      ws = createSocket(url);
    } catch {
      scheduleReconnect(backoff());
      return;
    }
    socket = ws;
    ws.onopen = () => {
      if (socket !== ws) return;
      setConnection({ connected: true });
      stableTimer = setTimeout(() => {
        attempt = 0;
      }, L.stableAfterMs);
      syncSubscriptions();
    };
    ws.onmessage = (ev) => {
      if (socket === ws) onFrame(ev.data);
    };
    ws.onerror = () => undefined;
    ws.onclose = (ev) => {
      if (socket !== ws) return;
      socket = null;
      dropSocketState();
      setConnection({ connected: false });
      if (!(anyWatched() && visibility.isVisible())) {
        setConnection({ wanted: false });
        return;
      }
      if (ev.code === 1008) {
        const wait = L.policyWaitMinMs + random() * (L.policyWaitMaxMs - L.policyWaitMinMs);
        blockedUntil = now() + wait;
        scheduleReconnect(wait);
      } else {
        // 1006, 1012, 1013 and everything else: the same random, growing delay.
        scheduleReconnect(backoff());
      }
    };
  }

  // ---- outgoing messages, under the server's rate limit ----

  function enqueue(action: 'subscribe' | 'unsubscribe', table: string): void {
    outbox.push({ action, table });
    flush();
  }

  function flush(): void {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    const ws = socket;
    if (!ws || ws.readyState !== OPEN) return;
    const t = now();
    sentAt = sentAt.filter((s) => t - s < L.messageWindowMs);
    while (outbox.length > 0 && sentAt.length < L.maxMessagesPerWindow) {
      const m = outbox.shift()!;
      sentAt.push(t);
      inflight.push(m);
      ws.send(JSON.stringify({ action: m.action, table: m.table }));
    }
    if (outbox.length > 0) {
      flushTimer = setTimeout(flush, Math.max(1, sentAt[0]! + L.messageWindowMs - t));
    }
  }

  function syncSubscriptions(): void {
    const want = desired();
    const wantSet = new Set(want);
    for (const [id, s] of [...states]) {
      if (wantSet.has(id)) continue;
      if (s.reloadTimer) clearTimeout(s.reloadTimer);
      states.delete(id);
      enqueue('unsubscribe', id);
    }
    for (const id of want) {
      if (states.has(id)) continue;
      states.set(id, {
        phase: 'subscribing',
        seq: null,
        buffer: [],
        generation: 0,
        reloadTimer: null,
        reloadAgain: false,
        lastLoadAt: 0,
        failures: 0,
      });
      enqueue('subscribe', id);
    }
  }

  // ---- incoming ----

  function onFrame(data: unknown): void {
    const msg = parseServerMessage(data);
    if (!msg) return;
    switch (msg.type) {
      case 'subscribed': {
        const s = states.get(msg.table);
        inflight = removeFirst(inflight, 'subscribe', msg.table);
        if (s && s.phase === 'subscribing') void load(msg.table, s);
        return;
      }
      case 'unsubscribed':
        inflight = removeFirst(inflight, 'unsubscribe', msg.table);
        return;
      case 'event':
        onEvent(msg.event);
        return;
      case 'resync':
        scheduleResync();
        return;
      case 'error': {
        // The server answers every message with exactly one frame, in order, so an error belongs to
        // the oldest message still unanswered.
        const m = inflight.shift();
        if (msg.code === 'UNAVAILABLE') {
          // the server has no database yet: the same as a failed connection
          failSocket();
          return;
        }
        if (m?.action === 'subscribe') {
          refused.add(m.table);
          const s = states.get(m.table);
          if (s?.reloadTimer) clearTimeout(s.reloadTimer);
          states.delete(m.table);
          if (msg.code === 'INVALID_TABLE') retryUnknownTable(m.table);
        }
        return;
      }
    }
  }

  /**
   * A table created a moment ago can be unknown to the server for up to 15 s: reload the list of tables
   * and ask again a few times, a few seconds apart, then leave it until the next connection.
   */
  function retryUnknownTable(table: string): void {
    void queryClient.invalidateQueries({ queryKey: liveKeys.tables() });
    const n = (unknownRetries.get(table) ?? 0) + 1;
    unknownRetries.set(table, n);
    if (n > L.unknownTableRetries) return;
    const timer = setTimeout(() => {
      unknownTimers.delete(timer);
      refused.delete(table);
      reconcile();
    }, L.unknownTableRetryMinMs + random() * L.unknownTableRetrySpreadMs);
    unknownTimers.add(timer);
  }

  /** Drops the socket as if the connection had failed and tries again after the growing random delay. */
  function failSocket(): void {
    const ws = socket;
    if (!ws) return;
    socket = null;
    ws.onopen = ws.onclose = ws.onmessage = ws.onerror = null;
    try {
      ws.close(1000, 'unavailable');
    } catch {
      // already closed
    }
    dropSocketState();
    setConnection({ connected: false });
    scheduleReconnect(backoff());
  }

  function removeFirst(list: typeof inflight, action: string, table: string): typeof inflight {
    const i = list.findIndex((m) => m.action === action && m.table === table);
    return i < 0 ? list : [...list.slice(0, i), ...list.slice(i + 1)];
  }

  function onEvent(ev: LiveEvent): void {
    const s = states.get(ev.table);
    // Before `subscribed` the load has not started, so the load will be newer than this event.
    if (!s || s.phase === 'subscribing') return;
    if (s.phase === 'loading') {
      s.buffer.push(ev);
      return;
    }
    apply(ev.table, s, ev);
  }

  function apply(table: string, s: TableState, ev: LiveEvent): void {
    if (s.seq !== null) {
      if (ev.seq <= s.seq) return; // already seen or older than the loaded state
      if (ev.seq > s.seq + 1) {
        // an event was missed: reload the table (LIV-005 item 2)
        reload(table, s, ALL_REFRESH);
        return;
      }
    }
    s.seq = ev.seq;
    if (ev.kind === 'score') {
      queryClient.setQueryData<LiveTableEntry>(liveKeys.table(table), (prev) => ({
        ...prev,
        seq: ev.seq,
        score: scoreOf(ev),
      }));
      return;
    }
    runRefresh(table, s, refreshTargets(ev));
  }

  function runRefresh(table: string, s: TableState, targets: RefreshTargets): void {
    for (const key of targets.invalidate) void queryClient.invalidateQueries({ queryKey: key });
    if (targets.reloadTable) reload(table, s, null);
  }

  /** Reloads a table now, or soon if one reload ran a moment ago; several asks make one reload. */
  function reload(table: string, s: TableState, also: RefreshTargets | null): void {
    if (also) for (const key of also.invalidate) void queryClient.invalidateQueries({ queryKey: key });
    if (s.phase === 'loading') {
      s.reloadAgain = true;
      return;
    }
    if (s.reloadTimer) return;
    const sinceLast = now() - s.lastLoadAt;
    const delay = Math.max(L.minReloadGapMs - sinceLast, 0);
    if (delay <= 0) {
      void load(table, s);
      return;
    }
    s.reloadTimer = setTimeout(() => {
      s.reloadTimer = null;
      if (states.get(table) === s) void load(table, s);
    }, delay);
  }

  function scheduleResync(): void {
    if (resyncTimer) return;
    resyncTimer = setTimeout(() => {
      resyncTimer = null;
      for (const [table, s] of states) {
        if (s.phase === 'subscribing') continue;
        reload(table, s, ALL_REFRESH);
      }
    }, random() * L.resyncSpreadMs);
  }

  async function load(table: string, s: TableState): Promise<void> {
    s.phase = 'loading';
    s.reloadAgain = false;
    s.buffer = [];
    const generation = ++s.generation;
    s.lastLoadAt = now();
    let entry: LiveTableEntry | null = null;
    let request: Promise<LiveTableEntry> | null;
    try {
      request = options.loadTable?.(table) ?? null;
    } catch {
      request = Promise.reject(new Error('load failed'));
    }
    if (request) {
      try {
        entry = await request;
      } catch {
        if (states.get(table) !== s || s.generation !== generation) return;
        s.failures += 1;
        if (s.failures <= L.loadRetries) {
          s.reloadTimer = setTimeout(
            () => {
              s.reloadTimer = null;
              if (states.get(table) === s) void load(table, s);
            },
            L.loadRetryMinMs + random() * L.loadRetrySpreadMs,
          );
          s.phase = 'loading';
          return;
        }
        // Give up for now: events are accepted from here on (polling, LIV-006, covers the rest).
        s.seq = null;
        s.phase = 'live';
        drain(table, s);
        return;
      }
    }
    if (states.get(table) !== s || s.generation !== generation) return;
    s.failures = 0;
    if (entry) {
      const loaded = entry;
      queryClient.setQueryData<LiveTableEntry>(liveKeys.table(table), (prev) =>
        prev && prev.seq > loaded.seq ? prev : loaded,
      );
      s.seq = loaded.seq;
    } else {
      s.seq = null;
    }
    s.phase = 'live';
    drain(table, s);
    if (s.reloadAgain) reload(table, s, null);
  }

  function drain(table: string, s: TableState): void {
    const pending = s.buffer.sort((a, b) => a.seq - b.seq);
    s.buffer = [];
    for (const ev of pending) {
      if (s.phase !== 'live' || states.get(table) !== s) return;
      apply(table, s, ev);
    }
  }

  const stopVisibility = visibility.subscribe(() => {
    // Back in view: connect at once (phones come back at different moments); a 1008 wait stays.
    reconcile();
  });

  return {
    watch(tableIds) {
      const handle = { ids: new Set<string>() };
      handles.add(handle);
      const set = (ids: readonly string[]) => {
        const next = new Set(ids);
        for (const id of handle.ids) {
          if (next.has(id)) continue;
          const n = (counters.get(id) ?? 1) - 1;
          if (n <= 0) counters.delete(id);
          else counters.set(id, n);
        }
        for (const id of next) if (!handle.ids.has(id)) counters.set(id, (counters.get(id) ?? 0) + 1);
        handle.ids = next;
        scheduleReconcile();
      };
      set(tableIds);
      return {
        update: set,
        release() {
          if (!handles.delete(handle)) return;
          set([]);
        },
      };
    },
    getConnection: () => connection,
    subscribeConnection(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    followedTables: () => [...states.keys()],
    dispose() {
      disposed = true;
      stopVisibility();
      clearTimers();
      closeSocket();
      counters.clear();
      handles.clear();
      listeners.clear();
    },
  };
}
