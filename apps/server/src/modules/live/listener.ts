import pg from 'pg';
import { getTableChannel } from '../../lib/events.js';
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

export type LiveEventHandler = (event: LiveEvent) => void;

export interface LiveListenerOptions {
  connectionString: string;
  /** First retry delay in ms (default 250). */
  baseDelayMs?: number;
  /** Backoff cap in ms (default 10000). */
  maxDelayMs?: number;
  now?: () => Date;
}

export interface LiveListener {
  /** Connects the dedicated client; resolves once the first attempt has succeeded or been scheduled for retry. */
  start(): Promise<void>;
  /** Subscribes to a table's events; returns an unsubscribe function. */
  subscribe(tableId: string, handler: LiveEventHandler): () => void;
  getState(): ListenerState;
  /** Resolves when the listener is connected (rejects if closed first). */
  whenConnected(): Promise<void>;
  stop(): Promise<void>;
}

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
  const maxDelay = options.maxDelayMs ?? 10_000;
  const now = options.now ?? (() => new Date());

  const handlers = new Map<string, Set<LiveEventHandler>>(); // channel -> handlers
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
    status = 'connected';
    attempts = 0;
    lastConnectedAt = now().toISOString();
    const w = waiters;
    waiters = [];
    w.forEach((x) => x.resolve());
  }

  function onNotification(msg: pg.Notification): void {
    const set = handlers.get(msg.channel);
    if (!set || !msg.payload) return;
    let event: LiveEvent;
    try {
      event = JSON.parse(msg.payload) as LiveEvent;
    } catch {
      return;
    }
    for (const handler of [...set]) {
      try {
        handler(event);
      } catch {
        // a failing subscriber must not break the others
      }
    }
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
    const next = new pg.Client({ connectionString: options.connectionString });
    next.on('error', () => {
      // handled by the 'end' event; prevents an unhandled error crash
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
        await next.query(`LISTEN ${quoteIdentifier(channel)}`);
      }
    } catch {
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

  function listenNow(channel: string): void {
    if (client && status === 'connected') {
      client.query(`LISTEN ${quoteIdentifier(channel)}`).catch(() => undefined);
    }
  }

  function unlistenNow(channel: string): void {
    if (client && status === 'connected') {
      client.query(`UNLISTEN ${quoteIdentifier(channel)}`).catch(() => undefined);
    }
  }

  return {
    async start() {
      if (status !== 'idle') return;
      await connect();
    },
    subscribe(tableId, handler) {
      const channel = getTableChannel(tableId);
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
      if (c) {
        c.removeAllListeners('end');
        await c.end().catch(() => undefined);
      }
    },
  };
}
