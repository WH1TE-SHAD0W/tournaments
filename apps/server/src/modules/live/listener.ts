import pg from 'pg';
import { DB_CONNECT_TIMEOUT_MS } from '../../lib/db.js';
import { getTableChannel } from '../../lib/events.js';
import { createLogger, type Logger } from '../../lib/logger.js';
import type { LiveEvent } from './types.js';

export type ListenerStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'closed';

export interface ListenerState {
  status: ListenerStatus;
  /** Consecutive failed connection attempts since the last success. */
  attempts: number;
  /** Number of table channels currently listened on. */
  channels: number;
  /** ISO time of the last successful connection, or null. */
  lastConnectedAt: string | null;
}

/** The server refused the LISTEN statement itself (SQLSTATE 08P01 for a NUL byte, 42601 for a syntax error). */
export function isMalformedStatementError(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  return code === '08P01' || code === '42601';
}

export type LiveEventHandler = (event: LiveEvent) => void;

export interface LiveListenerOptions {
  connectionString: string;
  /** First retry delay in ms (default 250). */
  baseDelayMs?: number;
  /** Backoff cap in ms (default 2000, PLT-017 item 3). */
  maxDelayMs?: number;
  now?: () => Date;
  /** Connect timeout in ms (default 2000, PLT-017 item 1). */
  connectionTimeoutMs?: number;
  /** TCP keep-alive initial delay in ms (default 10000), so a silent Postgres is detected. */
  keepAliveInitialDelayMs?: number;
  /** Timeout for LISTEN/UNLISTEN queries in ms (default 5000). */
  queryTimeoutMs?: number;
  logger?: Logger;
}

export interface LiveListener {
  /** Connects the dedicated client; resolves once the first attempt has succeeded or been scheduled for retry. */
  start(): Promise<void>;
  /** Subscribes to a table's events; returns an unsubscribe function. */
  subscribe(tableId: string, handler: LiveEventHandler): () => void;
  /**
   * Subscribes to any channel by its full name (LIV-011: a tournament's buffet channel), with the parsed JSON payload
   * unchecked: the caller validates it. Returns an unsubscribe function.
   */
  subscribeChannel(channel: string, handler: (payload: unknown) => void): () => void;
  /**
   * Called after every successful reconnect (not the first connect). NOTIFYs sent
   * while the connection was down are lost, so subscribers should reload state.
   */
  onReconnect(handler: () => void): () => void;
  getState(): ListenerState;
  /** Resolves once connected and every LISTEN issued so far has been answered (the channels are active). */
  settled(): Promise<void>;
  /** Resolves when the listener is connected (rejects if closed first). */
  whenConnected(): Promise<void>;
  stop(): Promise<void>;
}

/** PLT-017 item 3: the reconnect delay never exceeds 2 s, so live updates resume within 2 s of a new leader. */
export const LISTENER_MAX_DELAY_MS = 2000;

function quoteIdentifier(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`;
}

/**
 * One dedicated (non-pooled) LISTEN connection per server instance (LIV-009 AC2).
 * Reconnects with capped exponential backoff and re-issues LISTEN for every
 * active table channel; fans events out to in-process subscribers.
 */
export function createLiveListener(options: LiveListenerOptions): LiveListener {
  const baseDelay = options.baseDelayMs ?? 250;
  const maxDelay = options.maxDelayMs ?? LISTENER_MAX_DELAY_MS;
  const now = options.now ?? (() => new Date());
  const logger = options.logger ?? createLogger();
  const connectionTimeoutMs = options.connectionTimeoutMs ?? DB_CONNECT_TIMEOUT_MS;
  const keepAliveDelay = options.keepAliveInitialDelayMs ?? 10_000;
  const queryTimeoutMs = options.queryTimeoutMs ?? 5000;
  const reconnectHandlers = new Set<() => void>();
  let hasConnected = false;

  // Never log payloads, channel contents beyond the table channel, or the connection string.
  function errorCode(err: unknown): string {
    const code = (err as { code?: unknown } | null)?.code;
    return typeof code === 'string' ? code : 'unknown';
  }

  const handlers = new Map<string, Set<(payload: unknown) => void>>(); // channel -> handlers
  let client: pg.Client | null = null;
  let status = 'idle' as ListenerStatus;
  let attempts = 0;
  let lastConnectedAt: string | null = null;
  let timer: NodeJS.Timeout | null = null;
  let waiters: Array<{ resolve: () => void; reject: (e: Error) => void }> = [];

  function isClosed(): boolean {
    return status === 'closed';
  }

  function setConnected(): void {
    // #1542: the loss was logged, so the return is too: once, when it took more than the first try.
    if (hasConnected || attempts > 0) logger.info('live listener reconnected', { code: 'reconnected', attempts });
    status = 'connected';
    attempts = 0;
    lastConnectedAt = now().toISOString();
    const isReconnect = hasConnected;
    hasConnected = true;
    const w = waiters;
    waiters = [];
    w.forEach((x) => x.resolve());
    if (isReconnect) {
      for (const h of [...reconnectHandlers]) {
        try {
          h();
        } catch {
          logger.warn('live listener reconnect handler failed', { code: 'handler_error' });
        }
      }
    }
  }

  function onNotification(msg: pg.Notification): void {
    const set = handlers.get(msg.channel);
    if (!set || !msg.payload) return;
    let event: unknown;
    try {
      event = JSON.parse(msg.payload);
    } catch {
      logger.warn('live listener dropped malformed payload', { code: 'bad_payload', channel: msg.channel });
      return;
    }
    for (const handler of [...set]) {
      try {
        handler(event);
      } catch {
        // a failing subscriber must not break the others
        logger.warn('live listener handler failed', { code: 'handler_error', channel: msg.channel });
      }
    }
  }

  function dropClient(c: pg.Client): void {
    if (client !== c) return;
    client = null;
    c.removeAllListeners('end');
    c.end().catch(() => undefined);
    scheduleReconnect();
  }

  function scheduleReconnect(): void {
    if (status === 'closed' || timer) return;
    status = 'reconnecting';
    const delay = Math.min(maxDelay, baseDelay * 2 ** attempts);
    attempts += 1;
    timer = setTimeout(() => {
      timer = null;
      void connect();
    }, delay);
  }

  async function connect(): Promise<void> {
    if (status === 'closed') return;
    if (status === 'idle') status = 'connecting';
    const next = new pg.Client({
      connectionString: options.connectionString,
      connectionTimeoutMillis: connectionTimeoutMs,
      keepAlive: true,
      keepAliveInitialDelayMillis: keepAliveDelay,
      query_timeout: queryTimeoutMs,
    });
    next.on('error', (err) => {
      logger.warn('live listener connection error', { code: errorCode(err), attempt: attempts });
      // 'end' normally follows; make sure a dead client is replaced either way
      dropClient(next);
    });
    next.on('notification', onNotification);
    next.on('end', () => {
      if (client === next) {
        client = null;
        scheduleReconnect();
      }
    });
    try {
      await next.connect();
      for (const channel of handlers.keys()) {
        try {
          await next.query(`LISTEN ${quoteIdentifier(channel)}`);
        } catch (err) {
          // a channel the server cannot parse is skipped, or it would stop every reconnect. Any other error
          // (a connection error, a transient refusal of a valid channel) fails the attempt: backoff, then retry
          if (!isMalformedStatementError(err)) throw err;
          logger.warn('live listener LISTEN refused', { code: errorCode(err), channel });
        }
      }
    } catch (err) {
      logger.warn('live listener connect failed', { code: errorCode(err), attempt: attempts });
      next.removeAllListeners('end');
      await next.end().catch(() => undefined);
      scheduleReconnect();
      return;
    }
    if (isClosed()) {
      next.removeAllListeners('end');
      await next.end().catch(() => undefined);
      return;
    }
    client = next;
    setConnected();
  }

  const pendingListens = new Set<Promise<unknown>>();
  /**
   * LISTEN and UNLISTEN go out one after another on the one client: node-postgres queues parallel queries
   * on a client and warns that this is deprecated (pg 9 removes it), so each waits for the one before.
   */
  let listenChain: Promise<unknown> = Promise.resolve();

  function runOnClient(c: pg.Client, sql: string, onError: (err: unknown) => void): void {
    const p = listenChain.then(() => c.query(sql)).catch(onError);
    listenChain = p;
    pendingListens.add(p);
    void p.finally(() => pendingListens.delete(p));
  }

  function listenNow(channel: string): void {
    if (client && status === 'connected') {
      const c = client;
      runOnClient(c, `LISTEN ${quoteIdentifier(channel)}`, (err) => {
        logger.warn('live listener LISTEN failed', { code: errorCode(err), channel });
        dropClient(c);
      });
    }
  }

  function unlistenNow(channel: string): void {
    if (client && status === 'connected') {
      runOnClient(client, `UNLISTEN ${quoteIdentifier(channel)}`, () => undefined);
    }
  }

  function subscribeChannel(channel: string, handler: (payload: unknown) => void): () => void {
    let set = handlers.get(channel);
    if (!set) {
      set = new Set();
      handlers.set(channel, set);
      listenNow(channel);
    }
    set.add(handler);
    return () => {
      const current = handlers.get(channel);
      if (!current?.delete(handler)) return;
      if (current.size === 0) {
        handlers.delete(channel);
        unlistenNow(channel);
      }
    };
  }

  return {
    async start() {
      if (status !== 'idle') return;
      await connect();
    },
    subscribe(tableId, handler) {
      return subscribeChannel(getTableChannel(tableId), handler as (payload: unknown) => void);
    },
    subscribeChannel,
    onReconnect(handler) {
      reconnectHandlers.add(handler);
      return () => {
        reconnectHandlers.delete(handler);
      };
    },
    async settled() {
      await this.whenConnected();
      while (pendingListens.size > 0) await Promise.all([...pendingListens]);
    },
    getState() {
      return { status, attempts, channels: handlers.size, lastConnectedAt };
    },
    whenConnected() {
      if (status === 'connected') return Promise.resolve();
      if (status === 'closed') return Promise.reject(new Error('listener closed'));
      return new Promise((resolve, reject) => waiters.push({ resolve, reject }));
    },
    async stop() {
      status = 'closed';
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      const w = waiters;
      waiters = [];
      w.forEach((x) => x.reject(new Error('listener closed')));
      const c = client;
      client = null;
      handlers.clear();
      reconnectHandlers.clear();
      if (c) {
        c.removeAllListeners('end');
        await c.end().catch(() => undefined);
      }
    },
  };
}
