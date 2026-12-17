import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import { z } from 'zod';
import { createLogger, type Logger } from '../../lib/logger.js';
import type { LiveListener } from './listener.js';
import type { LiveEvent } from './types.js';

/**
 * WebSocket hub (LIV-004 item 1, #255): public, read-only fan-out of table events.
 *
 * Client protocol (JSON text frames, path `/ws`, no sign-in):
 *
 *   client -> server  { "action": "subscribe",   "table": "<table id>" }
 *                     { "action": "unsubscribe", "table": "<table id>" }
 *   server -> client  { "type": "subscribed" | "unsubscribed", "table": "<id>" }   (acknowledgements)
 *                     { "type": "event", "event": LiveEvent }   (every event of a subscribed table, in order;
 *                                                                the event's own per-table `seq` orders them)
 *                     { "type": "resync" }                      (see below)
 *                     { "type": "error", "code": "<code>" }     (codes in HUB_ERROR_CODES)
 *
 *   resync: the server's LISTEN connection was lost and came back, so events may have been missed. The
 *   socket stays open and keeps its subscriptions; the client reloads the data of every table it shows
 *   (LIV-005) and continues from the next event. Sent once per reconnect to every open socket.
 *
 *   Close codes: 1012 (server restarting / shutting down) and 1013 (too slow, buffer full): reconnect with
 *   backoff and resubscribe. 1008 (policy): too many bad messages; do not reconnect at once.
 *   Handshake refusals are plain HTTP: 403 wrong Origin, 404 other path, 429 too many sockets from one
 *   address, 503 too many sockets in total.
 *
 * Nothing is kept beyond the open sockets: the subscription sets live on the socket, the hub only counts
 * subscribers per table so that one instance LISTENs once per table. Two instances behave identically.
 */

export const HUB_PATH = '/ws';

/** Defaults of the limits (LIV-004 Default); every value can be overridden through the hub options. */
export const HUB_LIMITS = {
  /** Sockets per instance. 70 players, 250 viewers and 10 referees fit many times over. */
  maxConnections: 2000,
  /** Sockets per address. A whole venue sits behind one address: must never refuse 260 sockets. */
  maxConnectionsPerAddress: 800,
  /** Tables one socket may follow. The TV needs all tables (up to 10). */
  maxSubscriptionsPerSocket: 32,
  /** Largest accepted client message in bytes (the shortest valid one is about 40). */
  maxMessageBytes: 512,
  /** Bad messages (invalid, too large, rate limited) before the socket is closed with 1008. */
  maxBadMessages: 5,
  /** Messages per window per socket. A TV subscribing to 10 tables sends 10 at once. */
  maxMessagesPerWindow: 60,
  messageWindowMs: 10_000,
  /** Cloudflare Tunnel closes idle connections after about 100 s, so ping well inside that. */
  pingIntervalMs: 25_000,
  /** Unsent bytes held for one socket before it is cut off (a stuck phone must not hold memory). */
  maxBufferedBytes: 256 * 1024,
  /** Time sockets get to close cleanly at shutdown before they are terminated. */
  shutdownGraceMs: 1000,
} as const;

export const HUB_ERROR_CODES = {
  BAD_MESSAGE: 'BAD_MESSAGE',
  MESSAGE_TOO_LARGE: 'MESSAGE_TOO_LARGE',
  UNKNOWN_ACTION: 'UNKNOWN_ACTION',
  INVALID_TABLE: 'INVALID_TABLE',
  TOO_MANY_SUBSCRIPTIONS: 'TOO_MANY_SUBSCRIPTIONS',
  RATE_LIMITED: 'RATE_LIMITED',
} as const;

export const CLOSE_RESTART = 1012;
export const CLOSE_SLOW = 1013;
export const CLOSE_POLICY = 1008;

export type HubLimits = { -readonly [K in keyof typeof HUB_LIMITS]: number };

const tableIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const actionSchema = z.object({ action: z.string().max(32), table: z.unknown().optional() });

/**
 * What may leave the server: exactly the fields of the event types (LIV-002), nothing else. Anything the
 * NOTIFY payload carries beyond that (a name, a token) is stripped before it reaches a public socket.
 */
const scorePair = z.tuple([z.number().int(), z.number().int()]);
const publicEventSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('score'),
    table: z.string(),
    seq: z.number().int(),
    match: z.string(),
    sets: scorePair,
    points: scorePair,
    server: z.enum(['A', 'B']),
    setIndex: z.number().int(),
    timeoutEndsAt: z.string().nullable(),
  }),
  z.object({
    kind: z.literal('refresh'),
    table: z.string(),
    seq: z.number().int(),
    what: z.enum(['match', 'queue', 'table', 'standings', 'bracket', 'stage']),
  }),
]);

export function toPublicEvent(raw: unknown): LiveEvent | null {
  const parsed = publicEventSchema.safeParse(raw);
  return parsed.success ? (parsed.data as LiveEvent) : null;
}

export interface LiveHubOptions {
  listener: Pick<LiveListener, 'subscribe' | 'onReconnect'>;
  /**
   * Allowed browser origin (APP_ORIGIN). When unset, a request whose Origin host differs from its Host
   * header is refused. A request without an Origin header (non-browser client, tests) is always allowed:
   * only browsers can be tricked into opening a socket for another site, and they always send Origin.
   */
  appOrigin?: string;
  logger?: Logger;
  limits?: Partial<HubLimits>;
}

export interface LiveHub {
  /** Handles the HTTP `upgrade` event of the server. */
  handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void;
  /** Closes every socket with 1012 and stops accepting new ones. */
  close(): Promise<void>;
  stats(): { connections: number; tables: number };
}

interface Client {
  ws: WebSocket;
  address: string;
  tables: Set<string>;
  alive: boolean;
  bad: number;
  windowStart: number;
  windowCount: number;
}

function clientAddress(req: IncomingMessage): string {
  const cf = req.headers['cf-connecting-ip'];
  if (typeof cf === 'string' && cf.trim()) return cf.trim();
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0]!.trim();
  return req.socket.remoteAddress ?? 'unknown';
}

function refuse(socket: Duplex, status: number, text: string): void {
  socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.destroy();
}

export function createLiveHub(options: LiveHubOptions): LiveHub {
  const limits: HubLimits = { ...HUB_LIMITS, ...options.limits };
  const logger = options.logger ?? createLogger();
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024, perMessageDeflate: false });
  const clients = new Set<Client>();
  const perAddress = new Map<string, number>();
  /** Per table: the listener unsubscribe function and the sockets following it. */
  const tables = new Map<string, { off: () => void; sockets: Set<Client> }>();
  let closing = false;

  function originAllowed(req: IncomingMessage): boolean {
    const origin = req.headers.origin;
    if (origin === undefined) return true;
    if (options.appOrigin) return origin === options.appOrigin;
    try {
      return new URL(origin).host === req.headers.host;
    } catch {
      return false;
    }
  }

  function send(client: Client, message: unknown): void {
    const ws = client.ws;
    if (ws.readyState !== WebSocket.OPEN) return;
    if (ws.bufferedAmount > limits.maxBufferedBytes) {
      logger.warn('live hub closed a slow socket', { code: 'slow_client' });
      ws.terminate();
      return;
    }
    ws.send(JSON.stringify(message), (err) => {
      if (err) ws.terminate();
    });
  }

  function follow(client: Client, tableId: string): void {
    client.tables.add(tableId);
    let entry = tables.get(tableId);
    if (!entry) {
      const sockets = new Set<Client>();
      const off = options.listener.subscribe(tableId, (raw) => {
        const event = toPublicEvent(raw);
        // an event for another table than its channel would leak across subscriptions
        if (!event || event.table !== tableId) return;
        const frame = JSON.stringify({ type: 'event', event });
        for (const c of sockets) {
          if (c.ws.readyState !== WebSocket.OPEN) continue;
          if (c.ws.bufferedAmount > limits.maxBufferedBytes) {
            logger.warn('live hub closed a slow socket', { code: 'slow_client' });
            c.ws.terminate();
            continue;
          }
          c.ws.send(frame, (err) => {
            if (err) c.ws.terminate();
          });
        }
      });
      entry = { off, sockets };
      tables.set(tableId, entry);
    }
    entry.sockets.add(client);
  }

  function unfollow(client: Client, tableId: string): void {
    client.tables.delete(tableId);
    const entry = tables.get(tableId);
    if (!entry) return;
    entry.sockets.delete(client);
    if (entry.sockets.size === 0) {
      entry.off();
      tables.delete(tableId);
    }
  }

  function bad(client: Client, code: string): void {
    send(client, { type: 'error', code });
    client.bad += 1;
    if (client.bad >= limits.maxBadMessages) {
      client.ws.close(CLOSE_POLICY, 'bad_messages');
    }
  }

  function onMessage(client: Client, data: RawData, isBinary: boolean): void {
    const now = Date.now();
    if (now - client.windowStart >= limits.messageWindowMs) {
      client.windowStart = now;
      client.windowCount = 0;
    }
    client.windowCount += 1;
    if (client.windowCount > limits.maxMessagesPerWindow) return bad(client, HUB_ERROR_CODES.RATE_LIMITED);

    const size = Array.isArray(data)
      ? data.reduce((n, b) => n + b.length, 0)
      : data instanceof ArrayBuffer
        ? data.byteLength
        : data.length;
    if (size > limits.maxMessageBytes) return bad(client, HUB_ERROR_CODES.MESSAGE_TOO_LARGE);
    if (isBinary) return bad(client, HUB_ERROR_CODES.BAD_MESSAGE);

    let json: unknown;
    try {
      json = JSON.parse(data.toString());
    } catch {
      return bad(client, HUB_ERROR_CODES.BAD_MESSAGE);
    }
    const message = actionSchema.safeParse(json);
    if (!message.success) return bad(client, HUB_ERROR_CODES.BAD_MESSAGE);
    const { action, table } = message.data;
    if (action !== 'subscribe' && action !== 'unsubscribe') return bad(client, HUB_ERROR_CODES.UNKNOWN_ACTION);
    const id = tableIdSchema.safeParse(table);
    if (!id.success) return bad(client, HUB_ERROR_CODES.INVALID_TABLE);

    if (action === 'subscribe') {
      if (!client.tables.has(id.data)) {
        if (client.tables.size >= limits.maxSubscriptionsPerSocket) {
          return bad(client, HUB_ERROR_CODES.TOO_MANY_SUBSCRIPTIONS);
        }
        follow(client, id.data);
      }
      send(client, { type: 'subscribed', table: id.data });
    } else {
      unfollow(client, id.data);
      send(client, { type: 'unsubscribed', table: id.data });
    }
  }

  function onClose(client: Client): void {
    for (const t of [...client.tables]) unfollow(client, t);
    if (clients.delete(client)) {
      const n = (perAddress.get(client.address) ?? 1) - 1;
      if (n <= 0) perAddress.delete(client.address);
      else perAddress.set(client.address, n);
    }
  }

  const offReconnect = options.listener.onReconnect(() => {
    for (const c of clients) send(c, { type: 'resync' });
  });

  const pinger = setInterval(() => {
    for (const c of clients) {
      if (!c.alive) {
        c.ws.terminate();
        continue;
      }
      c.alive = false;
      try {
        c.ws.ping();
      } catch {
        c.ws.terminate();
      }
    }
  }, limits.pingIntervalMs);
  pinger.unref();

  return {
    handleUpgrade(req, socket, head) {
      socket.on('error', () => undefined);
      let pathname = '';
      try {
        pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
      } catch {
        // falls through to 404
      }
      if (pathname !== HUB_PATH) return refuse(socket, 404, 'Not Found');
      if (closing) return refuse(socket, 503, 'Service Unavailable');
      if (!originAllowed(req)) {
        logger.warn('live hub refused a socket', { code: 'origin' });
        return refuse(socket, 403, 'Forbidden');
      }
      const address = clientAddress(req);
      if ((perAddress.get(address) ?? 0) >= limits.maxConnectionsPerAddress) {
        logger.warn('live hub refused a socket', { code: 'address_limit' });
        return refuse(socket, 429, 'Too Many Requests');
      }
      if (clients.size >= limits.maxConnections) {
        logger.warn('live hub refused a socket', { code: 'connection_limit' });
        return refuse(socket, 503, 'Service Unavailable');
      }
      // counted before the handshake completes so a burst cannot overshoot the caps
      perAddress.set(address, (perAddress.get(address) ?? 0) + 1);
      wss.handleUpgrade(req, socket, head, (ws) => {
        const client: Client = {
          ws,
          address,
          tables: new Set(),
          alive: true,
          bad: 0,
          windowStart: Date.now(),
          windowCount: 0,
        };
        clients.add(client);
        ws.on('pong', () => {
          client.alive = true;
        });
        ws.on('message', (data, isBinary) => {
          try {
            onMessage(client, data, isBinary);
          } catch {
            // never let one client's message take the server down
            logger.warn('live hub message failed', { code: 'handler_error' });
          }
        });
        ws.on('error', () => ws.terminate());
        ws.on('close', () => onClose(client));
      });
    },

    async close() {
      closing = true;
      clearInterval(pinger);
      offReconnect();
      const open = [...clients];
      const done = Promise.all(
        open.map((c) => new Promise<void>((resolve) => c.ws.once('close', () => resolve()))),
      );
      for (const c of open) c.ws.close(CLOSE_RESTART, 'restart');
      const timer = setTimeout(() => {
        for (const c of open) c.ws.terminate();
      }, limits.shutdownGraceMs);
      await done;
      clearTimeout(timer);
      wss.close();
    },

    stats() {
      return { connections: clients.size, tables: tables.size };
    },
  };
}

/** Wires the hub to the HTTP server's upgrade event. */
export function attachLiveHub(server: Server, hub: LiveHub): void {
  server.on('upgrade', (req, socket, head) => hub.handleUpgrade(req, socket, head));
}
