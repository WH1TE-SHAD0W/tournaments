import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import { z } from 'zod';
import { createLogger, type Logger } from '../../lib/logger.js';
import { clientAddressFromHeaders } from '../rate-limit/service.js';
import { getBuffetChannel } from '../../lib/events.js';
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
 *   `subscribed` is sent only once the table's channel is listened on, so a client loads its data AFTER
 *   `subscribed` and misses nothing. A well-formed id that is not a table gets INVALID_TABLE, but only after a
 *   successful table read that started after the request (an answer, not a bad message: it does not count
 *   towards the 1008 close, only towards the message rate). While a read is throttled (at most one per
 *   `unknownRefreshMinMs`) or has failed, the answer is UNAVAILABLE (retry with backoff): the table may be new.
 *   Error frames name the `table` when the id was read and well formed (INVALID_TABLE, UNAVAILABLE,
 *   TOO_MANY_SUBSCRIPTIONS, and a RATE_LIMITED from the queue). Errors raised before the id is read name no table
 *   (BAD_MESSAGE, UNKNOWN_ACTION, MESSAGE_TOO_LARGE, a RATE_LIMITED from the message window). A malformed id is a bad
 *   message: INVALID_TABLE with no `table`, counted towards the 1008 close. While the server has not yet connected to
 *   the database the subscribe waits; each socket has ONE deadline of `readyTimeoutMs` from its connect for all its
 *   waiting messages, after which, and at any time the LISTEN connection is down (also for a table already followed),
 *   a subscribe is answered with UNAVAILABLE. At most `maxPendingMessages` messages (subscribe and unsubscribe alike) may wait in one
 *   socket's queue; more count as RATE_LIMITED. That cap is at least `maxMessagesPerWindow`, so the queue never
 *   refuses a burst the window allows.
 *
 *   A table that was deleted: its followers get `{"type":"unsubscribed","table":"<id>"}` without having
 *   asked (the same message as the answer to their own unsubscribe) and are no longer subscribed to it.
 *   The browser removes the table from its screen and reloads the table list.
 *
 *   resync: events may have been missed (the server's LISTEN connection was lost and came back, or the
 *   server only just connected to the database for the first time). The socket stays open and keeps its
 *   subscriptions; the client reloads the data of every table it shows (LIV-005) after a short random
 *   delay, so 260 screens do not reload at once.
 *
 *   Close codes: 1012 (server restarting / shutting down). A client that was too slow is cut off without a
 *   close frame (its buffer is full), which a browser reports as 1006. Treat 1006 like 1012: reconnect
 *   with a spread-out, growing delay and resubscribe. 1008 (policy): too many bad messages; wait minutes.
 *   Handshake refusals are plain HTTP: 403 wrong Origin, 404 other path, 429 too many sockets from one
 *   address, 503 too many sockets in total, 400 a malformed
 *   `?tournament=`.
 *
 *   The player's own servings (LIV-011, #1457), only on a socket opened as `/ws?tournament=<id>`:
 *
 *   client -> server  { "type": "subscribe-player", "token": "<personal-link token>" }
 *   server -> client  { "type": "subscribed-player" }   (once the tournament's buffet channel is listened on)
 *                     { "type": "serving", "tournament": "<id>", "latestServingAt": "<ISO time>" | null }
 *                     { "type": "error", "code": "INVALID_PLAYER" }   (unknown, other tournament's, withdrawn or
 *                                                                       deleted player's token; no tournament on the
 *                                                                       socket; counts as a bad message; never retry)
 *                     { "type": "error", "code": "UNAVAILABLE", "player": true }   (the database or the LISTEN
 *                                                                       connection is down: retry after a resync)
 *
 *   The token is hashed and looked up, never logged and never sent back; no frame carries the player id. A socket
 *   follows at most one player: a second `subscribe-player` replaces the first. A `serving` frame goes only to the
 *   sockets of that one player, after a confirm (BUF-005) or an undo (BUF-006); `latestServingAt` is the player's
 *   latest serving after it. The hub LISTENs on a tournament's buffet channel only while one of its sockets follows
 *   a player of that tournament.
 *
 *   Per tournament (LIV-004 item 4, #1028): a socket opened as `/ws?tournament=<id>` follows only that
 *   tournament's tables (another tournament's table is INVALID_TABLE) and receives only events whose
 *   `tournament` is that id. Without the parameter a socket may follow any table (the old screens).
 *
 * Which tables exist: the hub listens permanently on the channels of the real tables, from a list read
 * from the database at start, every `tableRefreshMs`, and (at most every `unknownRefreshMinMs`) when a
 * client names an id that is not in the list. A table added during the event therefore reaches every
 * instance on its own (each reads the database), within seconds, without any message between instances.
 * A client cannot make the server LISTEN on anything.
 *
 * Nothing is kept beyond the open sockets: the subscription sets live on the socket, the hub only holds
 * the list of tables and the sockets per table. Two instances behave identically.
 */

export const HUB_PATH = '/ws';

/** Defaults of the limits (LIV-004 Default); every value can be overridden through the hub options. */
export const HUB_LIMITS = {
  /** Sockets per instance. 70 players, 250 viewers and 10 referees fit many times over. */
  maxConnections: 2000,
  /** Sockets per address. A whole venue sits behind one address: must never refuse 260 sockets. */
  maxConnectionsPerAddress: 800,
  /** Tables one socket may follow. The TV needs all tables (up to 12). */
  maxSubscriptionsPerSocket: 32,
  /** Largest accepted client message in bytes (the shortest valid one is about 40). */
  maxMessageBytes: 512,
  /** Bad messages (invalid, too large, rate limited) before the socket is closed with 1008. */
  maxBadMessages: 5,
  /** Messages per window per socket. A TV subscribing to 12 tables sends 12 at once. */
  maxMessagesPerWindow: 60,
  messageWindowMs: 10_000,
  /** Cloudflare Tunnel closes idle connections after about 100 s, so ping well inside that. */
  pingIntervalMs: 25_000,
  /** Unsent bytes held for one socket before it is cut off (a stuck phone must not hold memory). */
  maxBufferedBytes: 64 * 1024,
  /** Time sockets get to close cleanly at shutdown before they are terminated. */
  shutdownGraceMs: 1000,
  /** The list of real tables is read again this often. */
  tableRefreshMs: 15_000,
  /** An unknown (well-formed) table id causes a new read at most this often. */
  unknownRefreshMinMs: 2000,
  /** One deadline per socket, counted from its connect, for subscribes that wait for the database. */
  readyTimeoutMs: 10_000,
  /** Messages (subscribe or unsubscribe) queued on one socket at the same time. Equal to maxMessagesPerWindow, so a burst the window allows is never refused here. */
  maxPendingMessages: 60,
  /** Reading the table list (and the LISTEN answers) is given up after this long, then tried again. */
  tableReadTimeoutMs: 10_000,
  /** Refused handshakes are counted and logged as one line per this interval. */
  refusedLogIntervalMs: 60_000,
  /** The number of open sockets is logged this often, while there is at least one (#1542). */
  socketCountLogIntervalMs: 60_000,
} as const;

export const HUB_ERROR_CODES = {
  BAD_MESSAGE: 'BAD_MESSAGE',
  MESSAGE_TOO_LARGE: 'MESSAGE_TOO_LARGE',
  UNKNOWN_ACTION: 'UNKNOWN_ACTION',
  INVALID_TABLE: 'INVALID_TABLE',
  TOO_MANY_SUBSCRIPTIONS: 'TOO_MANY_SUBSCRIPTIONS',
  RATE_LIMITED: 'RATE_LIMITED',
  UNAVAILABLE: 'UNAVAILABLE',
  /** LIV-011 item 2: `subscribe-player` with a token that names no player of the socket's tournament. */
  INVALID_PLAYER: 'INVALID_PLAYER',
} as const;

export const CLOSE_RESTART = 1012;
export const CLOSE_POLICY = 1008;

export type HubLimits = { -readonly [K in keyof typeof HUB_LIMITS]: number };

/** Longest id: Postgres cuts channel names at 63 bytes and the channel is `table_<id>`. */
const tableIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,57}$/);
const matchIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
/** The `tournament` query parameter of the socket URL (LIV-004 item 4). */
const tournamentIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const actionSchema = z.object({ action: z.string().max(32), table: z.unknown().optional() });
/** LIV-011 item 2. The message size limit already caps the token; the shape is checked before any lookup. */
const subscribePlayerSchema = z.object({ type: z.literal('subscribe-player'), token: z.string().min(1).max(256) });
/** A buffet channel is `buffet_<id>`, cut by Postgres at 63 bytes: longer tournament ids cannot follow players. */
const buffetTournamentSchema = z.string().regex(/^[A-Za-z0-9_-]{1,56}$/);
/** What a buffet NOTIFY must carry (LIV-011 item 1); anything else is dropped. */
const servingNoticeSchema = z.object({ player: z.string().min(1), latestServingAt: z.iso.datetime({ offset: true }).nullable() });

/**
 * What may leave the server: exactly the fields of the event types (LIV-002), nothing else. Anything the
 * NOTIFY payload carries beyond that (a name, a token) is stripped before it reaches a public socket.
 */
const scorePair = z.tuple([z.number().int(), z.number().int()]);
const publicEventSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('score'),
    tournament: z.string(),
    table: z.string(),
    seq: z.number().int(),
    match: matchIdSchema,
    sets: scorePair,
    points: scorePair,
    server: z.enum(['A', 'B']),
    setIndex: z.number().int(),
    timeoutEndsAt: z.iso.datetime({ offset: true }).nullable(),
  }),
  z.object({
    kind: z.literal('refresh'),
    tournament: z.string(),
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
  /** `subscribeChannel` is needed only for the player subscription (LIV-011); without it the answer is UNAVAILABLE. */
  listener: Pick<LiveListener, 'subscribe' | 'onReconnect' | 'settled' | 'getState'> & Partial<Pick<LiveListener, 'subscribeChannel'>>;
  /**
   * LIV-011 item 2: the id of the player whose personal-link token this is, in that tournament, or null for an
   * unknown, withdrawn or deleted player. Hashes the token; the token never leaves it. Without it every
   * `subscribe-player` is INVALID_PLAYER.
   */
  findPlayer?: (token: string, tournamentId: string) => Promise<string | null>;
  /**
   * The real tables (one database read; the hub caches it), each with its tournament (`listLiveTables`). A bare id
   * names a table of no known tournament: a socket opened for a tournament can never follow it (LIV-004 item 4).
   */
  tableIds: () => Promise<ReadonlyArray<string | { id: string; tournamentId: string }>>;
  /**
   * Allowed browser origin (APP_ORIGIN; a trailing slash or path is ignored). When unset, a request whose Origin host differs from its Host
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
  /** `tables`: tables with at least one follower; `known`: tables the hub listens on. */
  stats(): { connections: number; tables: number; known: number };
}

interface Client {
  ws: WebSocket;
  address: string;
  /** LIV-004 item 4: the tournament the socket was opened for (`/ws?tournament=<id>`); null: any table (the old screens). */
  tournament: string | null;
  tables: Set<string>;
  /** LIV-011: the one player whose servings this socket follows, in `tournament`, or null. Never sent out. */
  player: string | null;
  alive: boolean;
  closing: boolean;
  queue: Promise<void>;
  pending: number;
  /** The one deadline for waiting on the database, fixed at connect. */
  readyDeadline: number;
  bad: number;
  windowStart: number;
  windowCount: number;
}

function clientAddress(req: IncomingMessage): string {
  const header = (name: string) => {
    const v = req.headers[name];
    return typeof v === 'string' ? v : undefined;
  };
  return clientAddressFromHeaders(header) ?? req.socket.remoteAddress ?? 'unknown';
}

function refuse(socket: Duplex, status: number, text: string): void {
  socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.destroy();
}

export function createLiveHub(options: LiveHubOptions): LiveHub {
  const limits: HubLimits = { ...HUB_LIMITS, ...options.limits };
  const logger = options.logger ?? createLogger();
  const allowedOrigin = options.appOrigin ? new URL(options.appOrigin).origin : undefined;
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024, perMessageDeflate: false });
  const clients = new Set<Client>();
  const perAddress = new Map<string, number>();
  /** Per real table: the permanent listener subscription and the sockets following it. */
  const channels = new Map<string, { off: () => void; sockets: Set<Client> }>();
  /** LIV-011 item 6: per tournament with a followed player, its buffet channel and the sockets following players. */
  const buffets = new Map<string, { off: () => void; sockets: Set<Client> }>();
  /** Tables whose channel is active (LISTEN answered). Only these can be subscribed. */
  let known = new Set<string>();
  /** The tournament of each real table; a table never moves to another tournament. */
  let tournamentOfTable = new Map<string, string>();
  let ready = false;
  let markReady: () => void = () => undefined;
  const readyPromise = new Promise<void>((resolve) => {
    markReady = resolve;
  });
  let lastRefresh = 0;
  let refreshing: Promise<boolean> | null = null;
  let closing = false;
  const refused = { origin: 0, address: 0, connections: 0 };

  /** Gives up on a promise that does not settle (a dead connection, a stuck query). */
  function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const limit = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('timeout')), ms);
      timer.unref();
    });
    return Promise.race([p, limit]).finally(() => clearTimeout(timer));
  }

  function frameTo(c: Client, frame: string): void {
    const ws = c.ws;
    if (ws.readyState !== WebSocket.OPEN) return;
    if (ws.bufferedAmount > limits.maxBufferedBytes) {
      logger.warn('live hub cut off a slow socket', { code: 'slow_client' });
      ws.terminate();
      return;
    }
    ws.send(frame, (err) => {
      if (err) ws.terminate();
    });
  }

  function send(c: Client, message: unknown): void {
    frameTo(c, JSON.stringify(message));
  }

  function openChannel(tableId: string): void {
    const sockets = new Set<Client>();
    const off = options.listener.subscribe(tableId, (raw) => {
      const event = toPublicEvent(raw);
      // an event for another table than its channel would leak across subscriptions
      if (!event || event.table !== tableId || sockets.size === 0) return;
      const frame = JSON.stringify({ type: 'event', event });
      // LIV-004 item 4: no event of one tournament reaches a socket opened for another
      for (const c of sockets) if (c.tournament === null || c.tournament === event.tournament) frameTo(c, frame);
    });
    channels.set(tableId, { off, sockets });
  }

  /**
   * Reads the real tables and keeps one permanent channel per table. Single flight.
   * Resolves true when the read completed (the table list and the LISTEN answers), false when it failed.
   */
  function refresh(): Promise<boolean> {
    if (refreshing) return refreshing;
    lastRefresh = Date.now();
    refreshing = (async () => {
      try {
        await null; // `refreshing` must be assigned before anything below can finish
        const rows = await withTimeout(options.tableIds(), limits.tableReadTimeoutMs);
        const owners = new Map<string, string>();
        const ids = new Set<string>();
        for (const row of rows) {
          if (typeof row === 'string') ids.add(row);
          else {
            ids.add(row.id);
            owners.set(row.id, row.tournamentId);
          }
        }
        tournamentOfTable = owners;
        for (const id of ids) {
          if (!channels.has(id) && tableIdSchema.safeParse(id).success) openChannel(id);
        }
        for (const [id, entry] of [...channels]) {
          if (!ids.has(id)) {
            entry.off();
            channels.delete(id);
            // the table was deleted: tell its followers, who stop following it
            for (const c of [...entry.sockets]) {
              c.tables.delete(id);
              send(c, { type: 'unsubscribed', table: id });
            }
            known.delete(id);
          }
        }
        // the channels count as active only once their LISTEN has been answered
        await withTimeout(options.listener.settled(), limits.tableReadTimeoutMs);
        known = new Set(channels.keys());
        if (!ready) {
          ready = true;
          markReady();
          // clients that were here before the first connection may have loaded data in the meantime
          for (const c of clients) send(c, { type: 'resync' });
        }
        return true;
      } catch {
        logger.warn('live hub could not read the tables', { code: 'tables_failed' });
        return false;
      } finally {
        refreshing = null;
      }
    })();
    return refreshing;
  }

  async function isKnown(client: Client, id: string): Promise<boolean | 'unavailable'> {
    if (!ready) {
      // one deadline per socket, not per message: the messages queued behind it share what is left
      const left = client.readyDeadline - Date.now();
      if (left > 0) {
        let timer: NodeJS.Timeout | undefined;
        const timeout = new Promise<void>((resolve) => {
          timer = setTimeout(resolve, left);
          timer.unref();
        });
        await Promise.race([readyPromise, timeout]);
        clearTimeout(timer);
      }
      if (!ready) return 'unavailable';
    }
    // events of a table cannot arrive while the LISTEN connection is down, so nothing is promised then
    const listenerUp = () => options.listener.getState().status === 'connected';
    if (!listenerUp()) return 'unavailable';
    if (known.has(id)) return true;
    // a read in flight started before this request and may predate the table: wait for it, then look again
    if (refreshing) await refreshing;
    // the LISTEN connection may have gone away during any await: then nothing is promised
    if (!listenerUp()) return 'unavailable';
    if (known.has(id)) return true;
    // the table may be new: a read is allowed at most every unknownRefreshMinMs; until one has been made
    // that started after this request, nothing can be said about the id, so the client is told to retry
    if (refreshing || Date.now() - lastRefresh < limits.unknownRefreshMinMs) return 'unavailable';
    if (!(await refresh())) return 'unavailable';
    if (!listenerUp()) return 'unavailable';
    return known.has(id);
  }

  function originAllowed(req: IncomingMessage): boolean {
    const origin = req.headers.origin;
    if (origin === undefined) return true;
    if (allowedOrigin) return origin === allowedOrigin;
    try {
      return new URL(origin).host === req.headers.host;
    } catch {
      return false;
    }
  }

  function follow(client: Client, tableId: string): void {
    const entry = channels.get(tableId);
    if (!entry) return;
    client.tables.add(tableId);
    entry.sockets.add(client);
  }

  function unfollow(client: Client, tableId: string): void {
    client.tables.delete(tableId);
    channels.get(tableId)?.sockets.delete(client);
  }

  function unfollowPlayer(client: Client): void {
    if (client.player === null || client.tournament === null) return;
    client.player = null;
    const entry = buffets.get(client.tournament);
    if (!entry) return;
    entry.sockets.delete(client);
    if (entry.sockets.size === 0) {
      entry.off();
      buffets.delete(client.tournament);
    }
  }

  function followPlayer(client: Client, tournament: string, player: string, subscribeChannel: NonNullable<LiveHubOptions['listener']['subscribeChannel']>): void {
    let entry = buffets.get(tournament);
    if (!entry) {
      const sockets = new Set<Client>();
      const off = subscribeChannel(getBuffetChannel(tournament), (raw) => {
        const notice = servingNoticeSchema.safeParse(raw);
        if (!notice.success) return;
        // LIV-011 item 3: only the sockets of that one player; the frame names neither the player nor a token
        const frame = JSON.stringify({ type: 'serving', tournament, latestServingAt: notice.data.latestServingAt });
        for (const c of sockets) if (c.player === notice.data.player) frameTo(c, frame);
      });
      entry = { off, sockets };
      buffets.set(tournament, entry);
    }
    client.player = player;
    entry.sockets.add(client);
  }

  /** LIV-011 item 2: `subscribe-player`, in order with the socket's other messages. */
  async function subscribePlayer(client: Client, token: string): Promise<void> {
    const tournament = client.tournament;
    if (tournament === null || !buffetTournamentSchema.safeParse(tournament).success) {
      unfollowPlayer(client);
      return bad(client, HUB_ERROR_CODES.INVALID_PLAYER);
    }
    const subscribeChannel = options.listener.subscribeChannel;
    const unavailable = () => send(client, { type: 'error', code: HUB_ERROR_CODES.UNAVAILABLE, player: true });
    if (!options.findPlayer || !subscribeChannel) {
      unfollowPlayer(client);
      return bad(client, HUB_ERROR_CODES.INVALID_PLAYER);
    }
    if (options.listener.getState().status !== 'connected') return unavailable();
    let player: string | null;
    try {
      player = await withTimeout(options.findPlayer(token, tournament), limits.tableReadTimeoutMs);
    } catch {
      logger.warn('live hub could not read the player', { code: 'player_failed' });
      return unavailable();
    }
    if (client.closing || client.ws.readyState !== WebSocket.OPEN) return;
    unfollowPlayer(client);
    if (player === null) return bad(client, HUB_ERROR_CODES.INVALID_PLAYER);
    followPlayer(client, tournament, player, subscribeChannel);
    try {
      await withTimeout(options.listener.settled(), limits.tableReadTimeoutMs);
    } catch {
      return unavailable();
    }
    if (client.closing || client.ws.readyState !== WebSocket.OPEN) return;
    if (options.listener.getState().status !== 'connected') return unavailable();
    send(client, { type: 'subscribed-player' });
  }

  function bad(client: Client, code: string, table?: string): void {
    send(client, table === undefined ? { type: 'error', code } : { type: 'error', code, table });
    client.bad += 1;
    if (client.bad >= limits.maxBadMessages && !client.closing) {
      client.closing = true;
      client.ws.close(CLOSE_POLICY, 'bad_messages');
    }
  }

  /** Synchronous checks first (so a flood is counted at once); the subscribe itself runs in order per socket. */
  function onMessage(client: Client, data: RawData, isBinary: boolean): void {
    if (client.closing) return;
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
    if (typeof json === 'object' && json !== null && (json as { type?: unknown }).type === 'subscribe-player') {
      const asked = subscribePlayerSchema.safeParse(json);
      if (client.pending >= limits.maxPendingMessages) return bad(client, HUB_ERROR_CODES.RATE_LIMITED);
      // a malformed request is refused like an unknown token: in its turn, and it drops the player followed so far
      const run = asked.success
        ? () => subscribePlayer(client, asked.data.token)
        : () => {
            unfollowPlayer(client);
            bad(client, HUB_ERROR_CODES.INVALID_PLAYER);
          };
      client.pending += 1;
      client.queue = client.queue
        .then(() => (client.closing || client.ws.readyState !== WebSocket.OPEN ? undefined : run()))
        .catch(() => {
          logger.warn('live hub message failed', { code: 'handler_error' });
        })
        .finally(() => {
          client.pending -= 1;
        });
      return;
    }
    const message = actionSchema.safeParse(json);
    if (!message.success) return bad(client, HUB_ERROR_CODES.BAD_MESSAGE);
    const { action, table } = message.data;
    if (action !== 'subscribe' && action !== 'unsubscribe') return bad(client, HUB_ERROR_CODES.UNKNOWN_ACTION);
    const id = tableIdSchema.safeParse(table);
    if (!id.success) return bad(client, HUB_ERROR_CODES.INVALID_TABLE);
    const tableId = id.data;

    if (client.pending >= limits.maxPendingMessages) return bad(client, HUB_ERROR_CODES.RATE_LIMITED, tableId);
    client.pending += 1;
    client.queue = client.queue
      .then(async () => {
        if (client.closing || client.ws.readyState !== WebSocket.OPEN) return;
        if (action === 'unsubscribe') {
          unfollow(client, tableId);
          send(client, { type: 'unsubscribed', table: tableId });
          return;
        }
        if (client.tables.has(tableId)) {
          // still followed, but its events cannot arrive while the LISTEN connection is down: say so
          if (options.listener.getState().status !== 'connected') {
            return send(client, { type: 'error', code: HUB_ERROR_CODES.UNAVAILABLE, table: tableId });
          }
          send(client, { type: 'subscribed', table: tableId });
          return;
        }
        if (client.tables.size >= limits.maxSubscriptionsPerSocket) {
          return bad(client, HUB_ERROR_CODES.TOO_MANY_SUBSCRIPTIONS, tableId);
        }
        const exists = await isKnown(client, tableId);
        if (client.closing || client.ws.readyState !== WebSocket.OPEN) return;
        if (exists === 'unavailable') {
          return send(client, { type: 'error', code: HUB_ERROR_CODES.UNAVAILABLE, table: tableId });
        }
        // a well-formed id that is not a table is an answer, not abuse: only the message rate limits it
        if (!exists) return send(client, { type: 'error', code: HUB_ERROR_CODES.INVALID_TABLE, table: tableId });
        // LIV-004 item 4: a table of another tournament is refused as if it were none
        if (client.tournament !== null && tournamentOfTable.get(tableId) !== client.tournament) {
          return send(client, { type: 'error', code: HUB_ERROR_CODES.INVALID_TABLE, table: tableId });
        }
        follow(client, tableId);
        send(client, { type: 'subscribed', table: tableId });
      })
      .catch(() => {
        // never let one client's message take the server down
        logger.warn('live hub message failed', { code: 'handler_error' });
      })
      .finally(() => {
        client.pending -= 1;
      });
  }

  function onClose(client: Client): void {
    for (const t of [...client.tables]) unfollow(client, t);
    unfollowPlayer(client);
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

  const tableTimer = setInterval(() => void refresh(), limits.tableRefreshMs);
  tableTimer.unref();

  // refused handshakes are counted, never logged one by one (a flood must not flood the log)
  function flushRefused(): void {
    if (refused.origin + refused.address + refused.connections === 0) return;
    logger.warn('live hub refused sockets', { ...refused });
    refused.origin = refused.address = refused.connections = 0;
  }
  const refusedTimer = setInterval(flushRefused, limits.refusedLogIntervalMs);
  refusedTimer.unref();

  const countTimer = setInterval(() => {
    if (clients.size > 0) logger.info('live hub open sockets', { connections: clients.size });
  }, limits.socketCountLogIntervalMs);
  countTimer.unref();

  void refresh();

  return {
    handleUpgrade(req, socket, head) {
      socket.on('error', () => undefined);
      let pathname = '';
      let tournament: string | null = null;
      let badTournament = false;
      try {
        const url = new URL(req.url ?? '/', 'http://localhost');
        pathname = url.pathname;
        const t = url.searchParams.get('tournament');
        if (t !== null) {
          if (tournamentIdSchema.safeParse(t).success) tournament = t;
          else badTournament = true;
        }
      } catch {
        // falls through to 404
      }
      if (pathname !== HUB_PATH) return refuse(socket, 404, 'Not Found');
      if (badTournament) return refuse(socket, 400, 'Bad Request');
      if (closing) return refuse(socket, 503, 'Service Unavailable');
      if (!originAllowed(req)) {
        refused.origin += 1;
        return refuse(socket, 403, 'Forbidden');
      }
      const address = clientAddress(req);
      if ((perAddress.get(address) ?? 0) >= limits.maxConnectionsPerAddress) {
        refused.address += 1;
        return refuse(socket, 429, 'Too Many Requests');
      }
      if (clients.size >= limits.maxConnections) {
        refused.connections += 1;
        return refuse(socket, 503, 'Service Unavailable');
      }
      // The callback runs synchronously and only for a completed handshake (ws never calls back for a bad
      // one or a client that has gone), so the counters are raised exactly when a socket is registered.
      wss.handleUpgrade(req, socket, head, (ws) => {
        const client: Client = {
          ws,
          address,
          tournament,
          tables: new Set(),
          player: null,
          alive: true,
          closing: false,
          queue: Promise.resolve(),
          pending: 0,
          readyDeadline: Date.now() + limits.readyTimeoutMs,
          bad: 0,
          windowStart: Date.now(),
          windowCount: 0,
        };
        clients.add(client);
        perAddress.set(address, (perAddress.get(address) ?? 0) + 1);
        ws.on('pong', () => {
          client.alive = true;
        });
        ws.on('message', (data, isBinary) => {
          try {
            onMessage(client, data, isBinary);
          } catch {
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
      clearInterval(tableTimer);
      clearInterval(refusedTimer);
      clearInterval(countTimer);
      flushRefused();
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
      for (const entry of channels.values()) entry.off();
      channels.clear();
      for (const entry of buffets.values()) entry.off();
      buffets.clear();
      wss.close();
    },

    stats() {
      let followed = 0;
      for (const entry of channels.values()) if (entry.sockets.size > 0) followed += 1;
      return { connections: clients.size, tables: followed, known: known.size };
    },
  };
}

/** Wires the hub to the HTTP server's upgrade event. */
export function attachLiveHub(server: Server, hub: LiveHub): void {
  server.on('upgrade', (req, socket, head) => hub.handleUpgrade(req, socket, head));
}
