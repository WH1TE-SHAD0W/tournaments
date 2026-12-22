import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { pageTournamentId } from '../tournament-path';
import { liveKeys, refreshTargets, SHARED_KEYS } from './keys';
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
 * Rules the code keeps:
 * - Reconnect after a random delay, spread over several seconds at first and growing to about 30 s;
 *   the growth is reset only by a connection that stayed up for a while. 1006 is treated like 1012 and
 *   1013 (a refused handshake is reported as 1006 too); after 1008 wait minutes.
 * - Table data is loaded only after the server's `subscribed` (the last one, if the table was left and
 *   followed again); events that are not newer than the loaded state are dropped, but what a refresh
 *   event names (standings, bracket, table list) is invalidated even then, because the snapshot covers
 *   only the table. A gap in `seq` reloads the table; `resync` reloads every table shown, after a random
 *   delay. A snapshot older than an event seen is loaded again after a second.
 * - After every (re)connection the standings, the bracket and the table list are invalidated once,
 *   when the tables are subscribed: the screen's first fetch may be older than the subscription.
 * - A socket that looks open but is dead is found: about every 30 s (and at once on `online`) a
 *   `subscribe` for a followed table is sent again; every message must be answered within 15 s or the
 *   socket is treated as failed. A load has a deadline too and gets an abort signal. A load that
 *   fails is tried again for as long as the table is followed, with a growing delay.
 * - The socket is closed while the tab is hidden and while nothing is watched.
 * - At most 32 tables and 50 messages per 10 s per socket (the server allows 60); a table the server
 *   refuses is not asked for again on that socket, except an unknown one (INVALID_TABLE: a new table
 *   needs up to 15 s to be known), which is asked for a few more times. UNAVAILABLE and RATE_LIMITED
 *   retry that one table after a growing delay.
 * - Shared keys (standings, bracket, table list) are invalidated once per burst: the invalidations of a
 *   moment are merged and flushed after a random 0 to 500 ms. A fetch that runs without data when the
 *   flush comes is cancelled first, so its result cannot hide the change.
 * - A socket stuck in CONNECTING is failed after `connectDeadlineMs`.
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
  /** While the socket is wanted and down (LIV-006): every watched table is loaded again this often. */
  downPollMs: 3_000,
  /** Reload of a table after an event or a gap: a random delay up to this, and at least this far apart. */
  reloadJitterMs: 500,
  minReloadGapMs: 1_000,
  /** A load that fails: tried again after this plus a random part that doubles each time, to the cap. */
  loadRetryMinMs: 2_000,
  loadRetrySpreadMs: 4_000,
  loadRetryMaxMs: 60_000,
  /** A load gets this long before it is aborted and counted as failed. */
  loadDeadlineMs: 15_000,
  /** Events kept while a table loads; more than this and the table is reloaded instead. */
  maxBufferedEvents: 200,
  /** A snapshot older than an event seen is asked for again, at most this many times in a row. */
  staleRetries: 5,
  /** A table unknown to the server (brand new): ask again this many times, this far apart. */
  unknownTableRetries: 3,
  unknownTableRetryMinMs: 5_000,
  unknownTableRetrySpreadMs: 5_000,
  /** A socket still CONNECTING after this long is failed and retried. */
  connectDeadlineMs: 15_000,
  /** Check that the socket is alive: about this often; an answer must come within `answerDeadlineMs`. */
  heartbeatMs: 30_000,
  /** The server may wait 10 s for its database before it answers `UNAVAILABLE`. */
  answerDeadlineMs: 15_000,
} as const;

/**
 * Loads a table's state (the snapshot route, #209); the signal aborts a load that takes too long.
 * Returns null when no snapshot is available (then only events fill the entry).
 */
export type LiveTableLoader = (tableId: string, signal: AbortSignal) => Promise<LiveTableEntry> | null;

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

/** Tells when the browser says the network is back (the `online` event). */
export interface OnlineSource {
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
  online?: OnlineSource;
  random?: () => number;
  now?: () => number;
}

/** What the connection is doing; polling (#318) and the offline badge (#360) build on this. */
export interface LiveConnectionState {
  /** The socket is open. */
  connected: boolean;
  /** Since when `connected` has had this value (ms since the epoch; the client's creation at first). */
  since: number;
  /** A socket is wanted: something is watched and the tab is visible. False means idle, not broken. */
  wanted: boolean;
}

/** `current`: connected and the table's data is up to date. `stale`: anything else (also a refused table). */
export type LiveTableStatus = 'current' | 'stale';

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
  /** The highest sequence number any event of this table has shown. */
  seen: number;
  buffer: LiveEvent[];
  generation: number;
  reloadTimer: ReturnType<typeof setTimeout> | null;
  loadTimer: ReturnType<typeof setTimeout> | null;
  abort: AbortController | null;
  reloadAgain: boolean;
  lastLoadAt: number;
  failures: number;
  staleTries: number;
}

type Action = 'subscribe' | 'unsubscribe';
interface Message {
  action: Action;
  table: string;
  /** Sent only to see whether the socket still answers. */
  probe: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

/**
 * LIV-011: following the player's own servings. `confirmed`: the server answered `subscribed-player` on the open
 * socket; `off`: nothing followed, refused (INVALID_PLAYER, not asked again on that socket), or no socket.
 */
export type LivePlayerStatus = 'confirmed' | 'off';

export interface LivePlayerHandlers {
  /** A `serving` event: the player's latest serving after a confirm or an undo. */
  onServing(latestServingAt: string | null): void;
  /** Each `subscribed-player` (after a connect, a reconnect or a resync): the page reads its answer once. */
  onSubscribed(): void;
}

export interface LiveClient {
  watch(tableIds: readonly string[]): LiveWatch;
  /**
   * LIV-011 item 2: follows the servings of the player whose personal-link token this is, one player per tab; a
   * second call replaces the first. The token goes only into a socket message, never into the URL.
   */
  followPlayer(token: string, handlers: LivePlayerHandlers): { release(): void };
  playerStatus(): LivePlayerStatus;
  subscribePlayer(listener: () => void): () => void;
  getConnection(): LiveConnectionState;
  subscribeConnection(listener: () => void): () => void;
  /** Whether a table's data is up to date; changes are announced through `subscribeTables`. */
  tableStatus(tableId: string): LiveTableStatus;
  subscribeTables(listener: () => void): () => void;
  /** Tables the socket follows now (for tests and diagnostics). */
  followedTables(): string[];
  dispose(): void;
}

function defaultUrl(): string {
  const { protocol, host } = globalThis.location;
  // A page under `/t/<id>/` follows that tournament's tables only (LIV-004, #1030); read at each connect.
  const tournament = pageTournamentId();
  const query = tournament ? `?tournament=${encodeURIComponent(tournament)}` : '';
  return `${protocol === 'https:' ? 'wss:' : 'ws:'}//${host}/ws${query}`;
}

const documentVisibility: VisibilitySource = {
  isVisible: () => typeof document === 'undefined' || document.visibilityState !== 'hidden',
  subscribe(listener) {
    if (typeof document === 'undefined') return () => undefined;
    document.addEventListener('visibilitychange', listener);
    return () => document.removeEventListener('visibilitychange', listener);
  },
};

const windowOnline: OnlineSource = {
  subscribe(listener) {
    if (typeof window === 'undefined') return () => undefined;
    window.addEventListener('online', listener);
    return () => window.removeEventListener('online', listener);
  },
};

export function createLiveClient(options: LiveClientOptions): LiveClient {
  const { queryClient } = options;
  const random = options.random ?? Math.random;
  const now = options.now ?? Date.now;
  const visibility = options.visibility ?? documentVisibility;
  const online = options.online ?? windowOnline;
  const createSocket =
    options.createSocket ?? ((url: string) => new WebSocket(url) as unknown as LiveSocket);
  const L = LIVE_LIMITS;

  /** Per table: how many handles follow it (insertion order = order of asking). */
  const counters = new Map<string, number>();
  const handles = new Set<{ ids: Set<string> }>();
  /** Tables that lost their last follower; their cache entry goes when the follower did not come back. */
  const leaving = new Set<string>();
  const states = new Map<string, TableState>();
  /** Tables the server refused on the current socket. */
  const refused = new Set<string>();
  const unknownRetries = new Map<string, number>();
  const unknownTimers = new Set<ReturnType<typeof setTimeout>>();
  /** Shared keys waiting for their flush (see `invalidate`). */
  const pendingShared = new Map<string, QueryKey>();
  let sharedTimer: ReturnType<typeof setTimeout> | null = null;
  let connectTimer: ReturnType<typeof setTimeout> | null = null;
  /** LIV-006: while the socket is wanted and down, the watched tables are loaded again (one timer, one load per table). */
  let downPollTimer: ReturnType<typeof setTimeout> | null = null;
  const downLoads = new Map<string, AbortController>();
  /** Tables the server answered UNAVAILABLE or RATE_LIMITED: not asked again before this time. */
  const retryAt = new Map<string, number>();
  const retryCount = new Map<string, number>();

  let socket: LiveSocket | null = null;
  let disposed = false;
  let reconcileQueued = false;
  let attempt = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let blockedUntil = 0;
  let stableTimer: ReturnType<typeof setTimeout> | null = null;
  let resyncTimer: ReturnType<typeof setTimeout> | null = null;
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  let heartbeatTimer: ReturnType<typeof setTimeout> | null = null;
  let probeCursor = 0;
  let sharedRefreshed = false;
  let outbox: Message[] = [];
  let inflight: Message[] = [];
  let sentAt: number[] = [];

  /** LIV-011: the followed player, and where its subscription stands on the current socket. */
  let player: { token: string; handlers: LivePlayerHandlers } | null = null;
  let playerPhase: 'none' | 'sent' | 'confirmed' | 'refused' | 'unavailable' = 'none';
  /** The token last sent on the current socket: the player the server follows for it until a new one is sent. */
  let sentToken: string | null = null;
  /** `subscribe-player` requests on this socket still without an answer; the server answers them in order. */
  let playerAwaiting = 0;
  /** True when an answer is for an earlier request than the last one sent, so it says nothing about the current player. */
  function stalePlayerAnswer(): boolean {
    if (playerAwaiting > 0) playerAwaiting -= 1;
    return playerAwaiting > 0;
  }
  const playerListeners = new Set<() => void>();
  function setPlayerPhase(next: typeof playerPhase): void {
    const was = playerPhase === 'confirmed';
    playerPhase = next;
    if (was !== (next === 'confirmed')) for (const l of [...playerListeners]) l();
  }
  /** Sends `subscribe-player` once per socket (again after a resync or an UNAVAILABLE answer, never after INVALID_PLAYER). */
  function sendPlayer(): void {
    const ws = socket;
    if (!player || !ws || ws.readyState !== OPEN) return;
    if (playerPhase !== 'none' && playerPhase !== 'unavailable') return;
    sentAt.push(now());
    ws.send(JSON.stringify({ type: 'subscribe-player', token: player.token }));
    sentToken = player.token;
    playerAwaiting += 1;
    setPlayerPhase('sent');
  }

  let connection: LiveConnectionState = { connected: false, since: now(), wanted: false };
  const listeners = new Set<() => void>();
  const tableListeners = new Set<() => void>();
  function notifyTables(): void {
    for (const l of [...tableListeners]) l();
  }
  function setConnection(patch: Partial<LiveConnectionState>): void {
    const next = { ...connection, ...patch };
    if (next.connected === connection.connected && next.wanted === connection.wanted) return;
    if (next.connected !== connection.connected) next.since = now();
    connection = next;
    syncDownPolling();
    for (const l of [...listeners]) l();
    notifyTables();
  }

  /** LIV-006: polling runs while the socket is wanted and down; it stops when the socket opens or nothing is wanted. */
  function syncDownPolling(): void {
    const down = connection.wanted && !connection.connected && !disposed;
    if (!down) {
      stopDownPolling();
      return;
    }
    // a random first delay, so that many phones do not poll in step
    if (!downPollTimer) scheduleDownPoll(L.downPollMs + random() * L.reloadJitterMs);
  }

  function scheduleDownPoll(delay: number): void {
    downPollTimer = setTimeout(() => {
      downPollTimer = null;
      pollDownTables();
      scheduleDownPoll(L.downPollMs);
    }, delay);
  }

  function stopDownPolling(): void {
    if (downPollTimer) clearTimeout(downPollTimer);
    downPollTimer = null;
    for (const c of downLoads.values()) c.abort();
    downLoads.clear();
  }

  /** Every watched table without a load in flight is loaded again (no table is loaded twice at once). */
  function pollDownTables(): void {
    if (!options.loadTable) return;
    for (const [id, n] of counters) {
      if (n <= 0 || !TABLE_ID_PATTERN.test(id) || downLoads.has(id)) continue;
      void loadWhileDown(id);
    }
  }

  /** One load of a watched table while the socket is down: a deadline, an abort signal, the newer snapshot wins. */
  async function loadWhileDown(table: string): Promise<void> {
    const ctrl = new AbortController();
    downLoads.set(table, ctrl);
    const deadline = { timer: null as ReturnType<typeof setTimeout> | null };
    let entry: LiveTableEntry | null;
    try {
      const request = options.loadTable?.(table, ctrl.signal) ?? null;
      entry = await Promise.race([
        Promise.resolve(request),
        new Promise<never>((_, reject) => {
          deadline.timer = setTimeout(() => {
            ctrl.abort();
            reject(new Error('load timed out'));
          }, L.loadDeadlineMs);
        }),
      ]);
    } catch {
      entry = null;
    } finally {
      if (deadline.timer) clearTimeout(deadline.timer);
    }
    // stopped (the socket opened, the tab was hidden, or dispose) while it loaded: its answer is dropped
    if (downLoads.get(table) !== ctrl) return;
    downLoads.delete(table);
    if (!entry) return;
    const loaded = entry;
    queryClient.setQueryData<LiveTableEntry>(liveKeys.table(table), (prev) =>
      prev && prev.seq > loaded.seq ? prev : loaded,
    );
  }

  const desired = (): string[] => {
    const out: string[] = [];
    for (const [id, n] of counters) {
      if (n > 0 && TABLE_ID_PATTERN.test(id) && !refused.has(id) && !retryAt.has(id)) out.push(id);
    }
    return out.slice(0, L.maxTables);
  };
  const anyWatched = (): boolean => player !== null || [...counters.values()].some((n) => n > 0);

  /**
   * Merges the keys of a moment and flushes them once after a random 0 to 500 ms: ten tables sending the
   * same standings event are one fetch per key, not ten. The flush cancels a fetch that runs without data
   * (it began before the event and could return the old state), then invalidates.
   */
  function invalidate(keys: readonly QueryKey[]): void {
    for (const k of keys) pendingShared.set(JSON.stringify(k), k);
    if (sharedTimer === null && pendingShared.size > 0) {
      sharedTimer = setTimeout(flushInvalidations, random() * L.reloadJitterMs);
    }
  }

  function flushInvalidations(): void {
    sharedTimer = null;
    const keys = [...pendingShared.values()];
    pendingShared.clear();
    for (const queryKey of keys) {
      for (const q of queryClient.getQueryCache().findAll({ queryKey })) {
        if (q.state.fetchStatus === 'fetching' && q.state.data === undefined) {
          void queryClient.cancelQueries({ queryKey: q.queryKey, exact: true }, { silent: true, revert: true });
        }
      }
      void queryClient.invalidateQueries({ queryKey });
    }
  }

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
    for (const s of states.values()) {
      if (s.reloadTimer) clearTimeout(s.reloadTimer);
      if (s.loadTimer) clearTimeout(s.loadTimer);
      s.abort?.abort();
    }
    states.clear();
    for (const m of [...inflight, ...outbox]) if (m.timer) clearTimeout(m.timer);
    outbox = [];
    inflight = [];
    sentAt = [];
    refused.clear();
    retryAt.clear();
    retryCount.clear();
    unknownRetries.clear();
    for (const t of unknownTimers) clearTimeout(t);
    unknownTimers.clear();
    sharedRefreshed = false;
    setPlayerPhase('none');
    sentToken = null;
    playerAwaiting = 0;
    if (sharedTimer) clearTimeout(sharedTimer);
    sharedTimer = null;
    // The flush that would have refetched them is gone: each key is marked stale (no fetch now), so its next fetch runs.
    for (const queryKey of pendingShared.values()) void queryClient.invalidateQueries({ queryKey, refetchType: 'none' });
    pendingShared.clear();
    if (connectTimer) clearTimeout(connectTimer);
    connectTimer = null;
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = null;
    if (stableTimer) clearTimeout(stableTimer);
    stableTimer = null;
    if (resyncTimer) clearTimeout(resyncTimer);
    resyncTimer = null;
    if (heartbeatTimer) clearTimeout(heartbeatTimer);
    heartbeatTimer = null;
  }

  function detach(ws: LiveSocket, reason: string): void {
    ws.onopen = ws.onclose = ws.onmessage = ws.onerror = null;
    try {
      ws.close(1000, reason);
    } catch {
      // already closed
    }
  }

  function closeSocket(): void {
    const ws = socket;
    socket = null;
    if (ws) detach(ws, 'idle');
    dropSocketState();
  }

  /** The followers of a table that left in the meantime are gone for good: its cache entry goes too. */
  function releaseLeft(): void {
    for (const id of leaving) {
      if ((counters.get(id) ?? 0) > 0) continue;
      queryClient.removeQueries({ queryKey: liveKeys.table(id), exact: true });
      queryClient.setQueryDefaults(liveKeys.table(id), {});
    }
    leaving.clear();
  }

  function reconcile(): void {
    if (disposed) return;
    releaseLeft();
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

  function scheduleHeartbeat(): void {
    if (heartbeatTimer) clearTimeout(heartbeatTimer);
    heartbeatTimer = setTimeout(
      () => {
        heartbeatTimer = null;
        probe();
        if (socket) scheduleHeartbeat();
      },
      L.heartbeatMs * (0.9 + 0.2 * random()),
    );
  }

  /** Asks again for a followed table (the hub answers `subscribed`); a missing answer fails the socket. */
  function probe(): void {
    const ws = socket;
    if (!ws || ws.readyState !== OPEN) return;
    const followed = [...states].filter(([, s]) => s.phase !== 'subscribing').map(([id]) => id);
    if (followed.length === 0) return;
    const table = followed[probeCursor++ % followed.length]!;
    enqueue('subscribe', table, true);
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
    connectTimer = setTimeout(() => {
      connectTimer = null;
      if (socket === ws && ws.readyState !== OPEN) failSocket();
    }, L.connectDeadlineMs);
    ws.onopen = () => {
      if (socket !== ws) return;
      if (connectTimer) clearTimeout(connectTimer);
      connectTimer = null;
      setConnection({ connected: true });
      stableTimer = setTimeout(() => {
        attempt = 0;
      }, L.stableAfterMs);
      scheduleHeartbeat();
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

  /** Drops the socket as if the connection had failed and tries again after the growing random delay. */
  function failSocket(): void {
    const ws = socket;
    if (!ws) return;
    socket = null;
    detach(ws, 'failed');
    dropSocketState();
    setConnection({ connected: false });
    scheduleReconnect(backoff());
  }

  // ---- outgoing messages, under the server's rate limit ----

  function enqueue(action: Action, table: string, isProbe = false): void {
    outbox.push({ action, table, probe: isProbe, timer: null });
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
      // every message is answered (also an error): an answer that does not come means a dead socket
      m.timer = setTimeout(() => {
        if (socket === ws && inflight.includes(m)) failSocket();
      }, L.answerDeadlineMs);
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
      if (s.loadTimer) clearTimeout(s.loadTimer);
      s.abort?.abort();
      states.delete(id);
      enqueue('unsubscribe', id);
    }
    for (const id of want) {
      if (states.has(id)) continue;
      states.set(id, {
        phase: 'subscribing',
        seq: null,
        seen: -1,
        buffer: [],
        generation: 0,
        reloadTimer: null,
        loadTimer: null,
        abort: null,
        reloadAgain: false,
        lastLoadAt: 0,
        failures: 0,
        staleTries: 0,
      });
      enqueue('subscribe', id);
      // a table added on this socket: what the screens fetched before its subscription is old again
      sharedRefreshed = false;
    }
    sendPlayer();
    notifyTables();
  }

  // ---- incoming ----

  /** Takes the oldest unanswered message of this kind out of the list (and stops its deadline). */
  function answered(action: Action, table: string): Message | undefined {
    const i = inflight.findIndex((m) => m.action === action && m.table === table);
    if (i < 0) return undefined;
    const [m] = inflight.splice(i, 1);
    if (m!.timer) clearTimeout(m!.timer);
    return m;
  }

  /** Once the subscriptions of this connection are answered: what the screens fetched earlier is old. */
  function refreshSharedOnce(): void {
    if (sharedRefreshed || states.size === 0) return;
    if ([...inflight, ...outbox].some((m) => m.action === 'subscribe' && !m.probe)) return;
    sharedRefreshed = true;
    invalidate(SHARED_KEYS);
  }

  function onFrame(data: unknown): void {
    const msg = parseServerMessage(data);
    if (!msg) return;
    switch (msg.type) {
      case 'subscribed': {
        answered('subscribe', msg.table);
        retryCount.delete(msg.table);
        const s = states.get(msg.table);
        // Only the answer to the last subscribe of a table counts: after a quick leave and return the
        // first answer comes from before the unsubscribe and says nothing about the second.
        const later = [...inflight, ...outbox].some((m) => m.table === msg.table);
        if (s && s.phase === 'subscribing' && !later) void load(msg.table, s);
        refreshSharedOnce();
        notifyTables();
        return;
      }
      case 'unsubscribed': {
        if (answered('unsubscribe', msg.table)) return;
        // Not an answer to our unsubscribe: the table was deleted and its followers were told. Stop following
        // it; the list of tables is read again (a deleted table does not come back on this socket).
        const s = states.get(msg.table);
        if (s) dropTable(msg.table, s);
        refused.add(msg.table);
        invalidate([liveKeys.tables()]);
        notifyTables();
        return;
      }
      case 'event':
        onEvent(msg.event);
        return;
      case 'resync':
        scheduleResync();
        // LIV-011 item 4: events may have been missed: subscribe again, and the page reads its answer once
        if (playerPhase === 'confirmed' || playerPhase === 'unavailable') {
          setPlayerPhase('none');
          sendPlayer();
        }
        return;
      case 'subscribed-player':
        if (stalePlayerAnswer() || playerPhase !== 'sent') return;
        setPlayerPhase('confirmed');
        player?.handlers.onSubscribed();
        return;
      case 'serving':
        if (playerPhase === 'confirmed') player?.handlers.onServing(msg.latestServingAt);
        return;
      case 'error': {
        if (msg.player) {
          if (stalePlayerAnswer()) return;
          // LIV-011 item 2: INVALID_PLAYER is never asked again on this socket; UNAVAILABLE after a resync
          if (playerPhase === 'sent' || playerPhase === 'confirmed') setPlayerPhase(msg.code === 'INVALID_PLAYER' ? 'refused' : 'unavailable');
          return;
        }
        // The answer belongs to the oldest message for the table it names (a frame without a table is not
        // matched to any message: the hub only sends those for bad input, which this client never sends).
        if (msg.table === undefined) {
          failSocket();
          return;
        }
        const m = takeInflight(msg.table);
        if (m?.timer) clearTimeout(m.timer);
        if (m?.probe) {
          // the answer to a liveness check: the socket is alive, whatever the answer says
          refreshSharedOnce();
          notifyTables();
          return;
        }
        if (m?.action === 'subscribe' && !later(msg.table)) {
          switch (msg.code) {
            case 'UNAVAILABLE':
            case 'RATE_LIMITED':
              // the database or the hub's queue is busy: this table only, after a growing delay
              dropTable(msg.table, states.get(msg.table));
              retryLater(msg.table);
              break;
            case 'INVALID_TABLE':
              dropTable(msg.table, states.get(msg.table));
              refused.add(msg.table);
              retryUnknownTable(msg.table);
              break;
            default:
              // TOO_MANY_SUBSCRIPTIONS and the rest: not asked for again on this socket
              dropTable(msg.table, states.get(msg.table));
              refused.add(msg.table);
          }
        }
        refreshSharedOnce();
        notifyTables();
        return;
      }
    }
  }

  /** The oldest message for a table, taken out of the list: its answer is the one that came. */
  function takeInflight(table: string): Message | undefined {
    const i = inflight.findIndex((m) => m.table === table);
    if (i < 0) return undefined;
    return inflight.splice(i, 1)[0];
  }

  /** Another message for the table is still waiting: its answer, not this one, decides. */
  function later(table: string): boolean {
    return [...inflight, ...outbox].some((m) => m.table === table);
  }

  /** Stops following a table on this socket: its timers go, its loads are aborted. */
  function dropTable(table: string, s: TableState | undefined): void {
    if (s) {
      if (s.reloadTimer) clearTimeout(s.reloadTimer);
      if (s.loadTimer) clearTimeout(s.loadTimer);
      s.abort?.abort();
    }
    states.delete(table);
  }

  /** A table the server could not answer for now: asked again after a growing random delay. */
  function retryLater(table: string): void {
    const n = (retryCount.get(table) ?? 0) + 1;
    retryCount.set(table, n);
    const delay = retryDelay(n);
    retryAt.set(table, now() + delay);
    const timer = setTimeout(() => {
      unknownTimers.delete(timer);
      retryAt.delete(table);
      reconcile();
    }, delay);
    unknownTimers.add(timer);
  }

  /**
   * A table created a moment ago can be unknown to the server for up to 15 s: reload the list of tables
   * and ask again a few times, a few seconds apart, then leave it until the next connection.
   */
  function retryUnknownTable(table: string): void {
    invalidate([liveKeys.tables()]);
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

  function onEvent(ev: LiveEvent): void {
    const s = states.get(ev.table);
    if (!s) return;
    s.seen = Math.max(s.seen, ev.seq);
    // Before `subscribed` the load has not started, so the load will be newer than this event.
    if (s.phase === 'subscribing') return;
    if (s.phase === 'loading') {
      if (s.buffer.length >= L.maxBufferedEvents) {
        // too many to keep: forget them, the next load (and the shared keys) catch up
        s.buffer = [];
        s.reloadAgain = true;
        invalidate(SHARED_KEYS);
      } else {
        s.buffer.push(ev);
      }
      notifyTables();
      return;
    }
    apply(ev.table, s, ev);
    notifyTables();
  }

  function apply(table: string, s: TableState, ev: LiveEvent): void {
    if (s.seq !== null) {
      if (ev.seq <= s.seq) {
        // Already in the loaded state, so the table's entry is current. The snapshot does not cover the
        // standings, the bracket or the table list, though: what this event names may still be old there.
        if (ev.kind === 'refresh') invalidate(refreshTargets(ev).invalidate);
        return;
      }
      if (ev.seq > s.seq + 1) {
        // an event was missed: reload the table and everything that may have changed (LIV-005 item 2)
        invalidate(SHARED_KEYS);
        reload(table, s);
        return;
      }
    }
    if (ev.kind === 'score') {
      const prev = queryClient.getQueryData<LiveTableEntry>(liveKeys.table(table));
      if (options.loadTable && prev?.score && prev.score.match !== ev.match) {
        // another match than the entry holds: its players and more are not in the event, load it
        reload(table, s);
        return;
      }
      s.seq = ev.seq;
      queryClient.setQueryData<LiveTableEntry>(liveKeys.table(table), (old) => ({
        ...old,
        seq: ev.seq,
        score: scoreOf(ev),
      }));
      return;
    }
    s.seq = ev.seq;
    const targets = refreshTargets(ev);
    invalidate(targets.invalidate);
    if (targets.reloadTable) reload(table, s);
  }

  /** Reloads a table soon: after a random moment, and not within a second of the last load. Asks merge. */
  function reload(table: string, s: TableState, jitter = true): void {
    if (s.phase === 'loading') {
      s.reloadAgain = true;
      return;
    }
    if (s.reloadTimer) return;
    const gap = L.minReloadGapMs - (now() - s.lastLoadAt);
    const delay = Math.max(gap, jitter ? random() * L.reloadJitterMs : 0, 0);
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
      // each shared key once, however many tables are shown
      invalidate(SHARED_KEYS);
      for (const [table, s] of states) {
        if (s.phase === 'subscribing') continue;
        // A load in flight answers for itself (a reload is asked for after it). A table waiting after
        // failed loads (phase still `loading`, a retry timer set) does not wait any longer.
        if (s.phase === 'loading' && !s.reloadTimer) {
          s.reloadAgain = true;
          continue;
        }
        // every table loads at its own random moment within 0 to 500 ms
        if (s.reloadTimer) clearTimeout(s.reloadTimer);
        s.reloadTimer = setTimeout(() => {
          s.reloadTimer = null;
          if (states.get(table) === s) void load(table, s);
        }, random() * L.reloadJitterMs);
      }
    }, random() * L.resyncSpreadMs);
  }

  function retryDelay(failures: number): number {
    const spread = L.loadRetrySpreadMs * 2 ** Math.min(failures - 1, 10);
    return Math.min(L.loadRetryMaxMs, L.loadRetryMinMs + random() * spread);
  }

  async function load(table: string, s: TableState): Promise<void> {
    s.phase = 'loading';
    s.reloadAgain = false;
    // The buffer is kept: events that came while an earlier load failed wait here for this one (drain drops what it covers).
    const generation = ++s.generation;
    s.lastLoadAt = now();
    s.abort?.abort();
    const abort = new AbortController();
    s.abort = abort;
    notifyTables();
    let entry: LiveTableEntry | null = null;
    let request: Promise<LiveTableEntry> | null;
    try {
      request = options.loadTable?.(table, abort.signal) ?? null;
    } catch {
      request = Promise.reject(new Error('load failed'));
    }
    if (request) {
      try {
        entry = await Promise.race([
          request,
          new Promise<never>((_, reject) => {
            s.loadTimer = setTimeout(() => {
              abort.abort();
              reject(new Error('load timed out'));
            }, L.loadDeadlineMs);
          }),
        ]);
      } catch {
        if (states.get(table) !== s || s.generation !== generation) return;
        if (s.loadTimer) clearTimeout(s.loadTimer);
        s.loadTimer = null;
        // Never give up while the table is followed: events wait in the buffer (capped), the delay grows.
        s.failures += 1;
        s.reloadTimer = setTimeout(() => {
          s.reloadTimer = null;
          if (states.get(table) === s) void load(table, s);
        }, retryDelay(s.failures));
        notifyTables();
        return;
      }
      if (s.loadTimer) clearTimeout(s.loadTimer);
      s.loadTimer = null;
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
      // no snapshot: the entry's old score is not current; the next event fills it, and the table is stale until then
      s.seq = null;
      queryClient.setQueryData<LiveTableEntry>(liveKeys.table(table), (prev) =>
        prev ? { ...prev, score: null } : undefined,
      );
    }
    s.phase = 'live';
    drain(table, s);
    if (states.get(table) !== s) return;
    if (s.seq !== null && s.seen > s.seq && s.staleTries < L.staleRetries) {
      // the snapshot is older than an event seen (the server may keep snapshots for a moment): ask again
      s.staleTries += 1;
      reload(table, s, false);
    } else if (s.seq === null || s.seen <= s.seq) {
      s.staleTries = 0;
    }
    if (s.reloadAgain) reload(table, s);
    notifyTables();
  }

  /** Applies what came in while the table loaded, in order; `apply` keeps what the snapshot already covers. */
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

  const stopOnline = online.subscribe(() => {
    if (socket?.readyState === OPEN) {
      probe();
    } else if (!socket && reconnectTimer && blockedUntil <= now() && anyWatched() && visibility.isVisible()) {
      // the network is back: do not wait out the rest of a long delay (a little spread, all phones do it)
      scheduleReconnect(random() * 1000);
    }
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
          if (n <= 0) {
            counters.delete(id);
            leaving.add(id);
          } else counters.set(id, n);
        }
        for (const id of next) {
          if (handle.ids.has(id)) continue;
          const n = counters.get(id) ?? 0;
          // a followed table's entry must not be collected after five minutes without a reader
          if (n === 0) queryClient.setQueryDefaults(liveKeys.table(id), { gcTime: Infinity });
          counters.set(id, n + 1);
        }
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
    followPlayer(token, handlers) {
      const entry = { token, handlers };
      // another player than the one this socket asked for (also after a release): ask again, which replaces it
      const replaced = playerPhase !== 'none' && sentToken !== token;
      player = entry;
      if (replaced) setPlayerPhase('none');
      if (playerPhase === 'none') sendPlayer();
      scheduleReconcile();
      return {
        release() {
          if (player !== entry) return;
          // the server keeps it until the socket closes; its events are ignored from now on (no player)
          player = null;
          for (const l of [...playerListeners]) l();
          scheduleReconcile();
        },
      };
    },
    playerStatus: () => (player !== null && playerPhase === 'confirmed' ? 'confirmed' : 'off'),
    subscribePlayer(listener) {
      playerListeners.add(listener);
      return () => playerListeners.delete(listener);
    },
    getConnection: () => connection,
    subscribeConnection(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    tableStatus(tableId) {
      const s = states.get(tableId);
      if (!connection.connected || !s || s.phase !== 'live' || s.seq === null) return 'stale';
      return s.seen > s.seq ? 'stale' : 'current';
    },
    subscribeTables(listener) {
      tableListeners.add(listener);
      return () => tableListeners.delete(listener);
    },
    followedTables: () => [...states.keys()],
    dispose() {
      disposed = true;
      stopVisibility();
      stopOnline();
      clearTimers();
      stopDownPolling();
      closeSocket();
      counters.clear();
      handles.clear();
      listeners.clear();
      tableListeners.clear();
      playerListeners.clear();
      player = null;
    },
  };
}
