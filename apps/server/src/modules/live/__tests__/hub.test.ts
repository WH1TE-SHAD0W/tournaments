import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { WebSocket as WsClient } from 'ws';
import { serve } from '@hono/node-server';
import { createApp } from '../../../app.js';
import { getTableChannel } from '../../../lib/events.js';
import { createLogger } from '../../../lib/logger.js';
import { eq } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { tables as tablesTable } from '../../tables/schema.js';
import { tournaments } from '../../tournament/schema.js';
import { listLiveTables, listTableIds } from '../service.js';
import net from 'node:net';
import { attachLiveHub, createLiveHub, type HubLimits, type LiveHub } from '../hub.js';
import { createLiveListener, type LiveListener } from '../listener.js';

type Ctx = Awaited<ReturnType<typeof createTestDatabase>>;
let ctx: Ctx;
beforeAll(async () => {
  ctx = await createTestDatabase();
});
afterAll(async () => {
  await ctx.cleanup();
});

interface Running {
  server: Server;
  hub: LiveHub;
  listener: LiveListener;
  url: string;
  logs: string[];
}
const running: Running[] = [];
const sockets: Array<{ close(): void }> = [];

afterEach(async () => {
  for (const s of sockets.splice(0)) {
    try {
      s.close();
    } catch {
      // already closed
    }
  }
  for (const r of running.splice(0)) {
    await r.hub.close();
    await r.listener.stop();
    await new Promise<void>((resolve) => {
      r.server.close(() => resolve());
      r.server.closeAllConnections();
    });
  }
});

async function start(
  opts: {
    appOrigin?: string;
    limits?: Partial<HubLimits>;
    staticDir?: string;
    startListener?: boolean;
    listenerDelayMs?: number;
    tableIds?: () => Promise<ReadonlyArray<string | { id: string; tournamentId: string }>>;
  } = {},
): Promise<Running> {
  const logs: string[] = [];
  const logger = createLogger((line) => logs.push(line));
  const listener = createLiveListener({
    connectionString: ctx.connectionString,
    baseDelayMs: opts.listenerDelayMs ?? 10,
    maxDelayMs: opts.listenerDelayMs ?? 40,
    logger,
  });
  if (opts.startListener !== false) await listener.start();
  const hub = createLiveHub({
    listener,
    appOrigin: opts.appOrigin,
    // tests add tables right before subscribing, so an unknown id re-reads the list at once by default
    limits: { unknownRefreshMinMs: 0, ...opts.limits },
    logger,
    tableIds: opts.tableIds ?? (() => listTableIds(ctx.db)),
  });
  const app = createApp({ db: ctx.db, staticDir: opts.staticDir, logger });
  const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' }) as Server;
  attachLiveHub(server, hub);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const { port } = server.address() as AddressInfo;
  const r = { server, hub, listener, url: `ws://127.0.0.1:${port}/ws`, logs };
  running.push(r);
  return r;
}

interface Msg {
  type?: string;
  code?: string;
  table?: string;
  event?: Record<string, unknown>;
}

class Client {
  messages: Msg[] = [];
  closed: { code: number } | null = null;
  constructor(readonly ws: WebSocket) {
    ws.addEventListener('message', (m) => this.messages.push(JSON.parse(String(m.data))));
    ws.addEventListener('close', (e) => {
      this.closed = { code: e.code };
    });
    sockets.push(ws);
  }
  static async open(url: string): Promise<Client> {
    const ws = new WebSocket(url);
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener('open', () => resolve());
      ws.addEventListener('error', () => reject(new Error('open failed')));
    });
    return new Client(ws);
  }
  send(v: unknown): void {
    this.ws.send(typeof v === 'string' ? v : JSON.stringify(v));
  }
  async subscribe(table: string): Promise<void> {
    const n = this.messages.filter((m) => m.type === 'subscribed').length;
    this.send({ action: 'subscribe', table });
    await waitFor(() => this.messages.filter((m) => m.type === 'subscribed').length > n);
  }
  events(): Array<Record<string, unknown>> {
    return this.messages.filter((m) => m.type === 'event').map((m) => m.event as Record<string, unknown>);
  }
}

/** Error frames only: a resync or an acknowledgement is not an answer to a bad message. */
function errors(c: Client): Msg[] {
  return c.messages.filter((m) => m.type === 'error');
}

async function waitFor(cond: () => boolean | Promise<boolean>, ms = 8000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await cond())) {
    if (Date.now() > end) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 5));
  }
}

const tag = `hub${Date.now().toString(36)}`;
let counter = 0;
/** A real table of a second tournament (LIV-004 item 4). */
async function newTableOf(tournamentId: string): Promise<string> {
  await ctx.db
    .insert(tournaments)
    .values({ id: tournamentId, name: 'Jarný turnaj', date: '2027-04-10', venue: 'Košice', refereePinHash: 'hash' })
    .onConflictDoNothing();
  const id = `${tag}_t${counter++}`;
  await ctx.db.insert(tablesTable).values({ id, tournamentId, label: String(counter) });
  return id;
}

/** A real table row (the hub only listens to real tables). */
async function newTable(): Promise<string> {
  await ctx.db
    .insert(tournaments)
    .values({ id: 'current', name: 'Vianočný turnaj', date: '2026-12-29', venue: 'Bratislava', refereePinHash: 'hash' })
    .onConflictDoNothing();
  const [t] = await ctx.db.select({ id: tournaments.id }).from(tournaments);
  const id = `${tag}_t${counter++}`;
  await ctx.db.insert(tablesTable).values({ id, tournamentId: t!.id, label: String(counter) });
  return id;
}

function refresh(table: string, seq: number, extra: Record<string, unknown> = {}) {
  return { kind: 'refresh', tournament: 'trn1', table, seq, what: 'queue', ...extra };
}
async function notify(table: string, payload: unknown): Promise<void> {
  await ctx.pool.query('SELECT pg_notify($1, $2)', [getTableChannel(table), JSON.stringify(payload)]);
}

function rawStatus(r: Running, headers: Record<string, string>, path = '/ws'): Promise<number> {
  return new Promise((resolve) => {
    const c = new WsClient(r.url.replace('/ws', path), { headers });
    c.on('unexpected-response', (_req, res) => {
      resolve(res.statusCode ?? 0);
      c.terminate();
    });
    c.on('open', () => {
      resolve(101);
      sockets.push(c);
    });
    c.on('error', () => undefined);
  });
}

describe('LIV-004 AC1/AC3: subscribe, unsubscribe and forward by table', () => {
  it('LIV-004 AC1: forwards events of a subscribed table, in order, and nothing else', async () => {
    const r = await start();
    const a = await newTable();
    const b = await newTable();
    const c = await Client.open(r.url);
    await c.subscribe(a);
    for (let i = 1; i <= 20; i++) await notify(a, refresh(a, i));
    await notify(b, refresh(b, 1));
    await waitFor(() => c.events().length >= 20);
    expect(c.events().map((e) => e.seq)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    expect(c.events().every((e) => e.table === a)).toBe(true);
  });

  it('LIV-004 AC1: unsubscribe stops the events and frees the channel', async () => {
    const r = await start();
    const a = await newTable();
    const c = await Client.open(r.url);
    await c.subscribe(a);
    await notify(a, refresh(a, 1));
    await waitFor(() => c.events().length === 1);
    c.send({ action: 'unsubscribe', table: a });
    await waitFor(() => c.messages.some((m) => m.type === 'unsubscribed'));
    expect(r.hub.stats().tables).toBe(0); // nobody follows it; the channel itself stays (real tables are listened on permanently)
    await notify(a, refresh(a, 2));
    await new Promise((res) => setTimeout(res, 150));
    expect(c.events()).toHaveLength(1);
  });

  it('LIV-004 AC3: one socket follows several tables; two sockets get the same event', async () => {
    const r = await start();
    const [a, b] = [await newTable(), await newTable()];
    const tv = await Client.open(r.url);
    const phone = await Client.open(r.url);
    await tv.subscribe(a);
    await tv.subscribe(b);
    await phone.subscribe(a);
    await notify(a, refresh(a, 1));
    await notify(b, refresh(b, 1));
    await waitFor(() => tv.events().length === 2 && phone.events().length === 1);
    expect(phone.events()[0]).toEqual(refresh(a, 1));
    expect(r.hub.stats().tables).toBe(2);
    phone.ws.close();
    await waitFor(() => r.hub.stats().connections === 1);
    expect(r.hub.stats().tables).toBe(2); // the TV still follows both
    tv.ws.close();
    await waitFor(() => r.hub.stats().tables === 0);
    expect(r.hub.stats().known).toBeGreaterThanOrEqual(2);
  });

  it('LIV-004 AC1: a score event arrives with every field of its type', async () => {
    const r = await start();
    const a = await newTable();
    const c = await Client.open(r.url);
    await c.subscribe(a);
    const score = {
      kind: 'score',
      tournament: 'trn1',
      table: a,
      seq: 7,
      match: 'm1',
      sets: [1, 0],
      points: [5, 3],
      server: 'A',
      setIndex: 1,
      timeoutEndsAt: null,
    };
    await notify(a, score);
    await waitFor(() => c.events().length === 1);
    expect(c.events()[0]).toEqual(score);
  });
});

describe('LIV-004: public and read-only, no personal data', () => {
  it('LIV-004: only the fields of the event types leave the server; foreign tables and junk are dropped', async () => {
    const r = await start();
    const a = await newTable();
    const c = await Client.open(r.url);
    await c.subscribe(a);
    await notify(a, refresh(a, 1, { name: 'Jana Nováková', token: 'test-token-not-real', email: 'jana@example.test' }));
    await notify(a, { kind: 'refresh', tournament: 'trn1', table: 'other', seq: 2, what: 'queue' }); // wrong table for the channel
    await notify(a, { kind: 'chat', table: a, seq: 3 }); // unknown kind
    const score = { kind: 'score', tournament: 'trn1', table: a, seq: 5, sets: [0, 0], points: [0, 0], server: 'A', setIndex: 0 };
    await notify(a, { ...score, match: 'Jana Nováková', timeoutEndsAt: null }); // a match id is an id, not a name
    await notify(a, { ...score, match: 'm1', timeoutEndsAt: 'Jana Nováková' }); // a date, not text
    await notify(a, refresh(a, 4));
    await waitFor(() => c.events().length === 2);
    expect(c.events()[0]).toEqual(refresh(a, 1));
    expect(JSON.stringify(c.messages)).not.toMatch(/Nováková|test-token-not-real|example\.test/);
    expect(c.events()[1].seq).toBe(4);
  });

  it('LIV-004: a client cannot send anything but subscribe and unsubscribe, and logs hold no ids or text', async () => {
    const r = await start();
    const c = await Client.open(r.url);
    const secretTable = `${tag}_secret`;
    c.send({ action: 'emit', table: secretTable, event: refresh(secretTable, 1) });
    await waitFor(() => c.messages.some((m) => m.code === 'UNKNOWN_ACTION'));
    c.send({ action: 'subscribe', table: 'Jana Nováková' });
    await waitFor(() => c.messages.some((m) => m.code === 'INVALID_TABLE'));
    const log = r.logs.join('\n');
    expect(log).not.toContain(secretTable);
    expect(log).not.toContain('Nováková');
  });

  it('LIV-004: a plain request to /ws is answered with an error code, not the SPA', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hub-spa-'));
    writeFileSync(join(dir, 'index.html'), '<html>spa</html>');
    const r = await start({ staticDir: dir });
    const res = await fetch(r.url.replace('ws://', 'http://'));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ code: 'BAD_REQUEST' });
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    const spa = await fetch(r.url.replace('ws://', 'http://').replace('/ws', '/anything'));
    expect(await spa.text()).toContain('spa');
  });

  it('LIV-004: other paths do not upgrade', async () => {
    const r = await start();
    expect(await rawStatus(r, {}, '/other')).toBe(404);
    expect(await rawStatus(r, {})).toBe(101);
  });
});

describe('LIV-004: bad messages and limits', () => {
  it('LIV-004: bad messages get an error code and the server keeps working; repeated ones close the socket', async () => {
    const r = await start({ limits: { maxBadMessages: 4 } });
    const a = await newTable();
    const c = await Client.open(r.url);
    c.send('not json');
    c.send(JSON.stringify([1, 2]));
    c.send(JSON.stringify({ action: 'subscribe' }));
    // only error frames are counted: the first table read may also send a resync to this socket
    await waitFor(() => errors(c).length === 3);
    expect(errors(c).map((m) => m.code)).toEqual(['BAD_MESSAGE', 'BAD_MESSAGE', 'INVALID_TABLE']);
    // the server still serves other clients and this one
    const other = await Client.open(r.url);
    await other.subscribe(a);
    c.send({ action: 'subscribe', table: 'bad id!' });
    c.send({ action: 'subscribe', table: 'bad id 2!' }); // after the 4th bad one: ignored, no answer
    c.send({ action: 'subscribe', table: 'bad id 3!' });
    await waitFor(() => c.closed !== null);
    expect(c.closed!.code).toBe(1008);
    expect(c.messages.filter((m) => m.type === 'error')).toHaveLength(4);
    await notify(a, refresh(a, 1));
    await waitFor(() => other.events().length === 1);
  });

  it('LIV-004: a message over the size limit is refused with a code', async () => {
    const r = await start();
    const c = await Client.open(r.url);
    c.send(JSON.stringify({ action: 'subscribe', table: 'x'.repeat(2000) }));
    await waitFor(() => errors(c).length === 1);
    expect(errors(c)[0]).toEqual({ type: 'error', code: 'MESSAGE_TOO_LARGE' });
  });

  it('LIV-004: subscriptions per socket are limited; the TV can follow 10 tables', async () => {
    const r = await start({ limits: { maxSubscriptionsPerSocket: 12 } });
    const c = await Client.open(r.url);
    for (let i = 0; i < 12; i++) await c.subscribe(await newTable());
    c.send({ action: 'subscribe', table: await newTable() });
    await waitFor(() => c.messages.some((m) => m.code === 'TOO_MANY_SUBSCRIPTIONS'));
    expect(c.closed).toBeNull();
  });

  it('LIV-004: messages per window are limited', async () => {
    const r = await start({ limits: { maxMessagesPerWindow: 3, maxBadMessages: 100 } });
    const c = await Client.open(r.url);
    for (let i = 0; i < 5; i++) c.send({ action: 'unsubscribe', table: 'x' });
    // three were answered (unsubscribed), two were over the window (errors); the order between them is not fixed
    await waitFor(
      () => errors(c).length === 2 && c.messages.filter((m) => m.type === 'unsubscribed').length === 3,
    );
    expect(errors(c).map((m) => m.code)).toEqual(['RATE_LIMITED', 'RATE_LIMITED']);
    expect(c.messages.filter((m) => m.type === 'unsubscribed')).toHaveLength(3);
  });

  it('LIV-004: sockets per address and in total are capped; the cap frees when sockets close', async () => {
    const r = await start({ limits: { maxConnectionsPerAddress: 3, maxConnections: 100 } });
    const open = await Promise.all([1, 2, 3].map(() => Client.open(r.url)));
    expect(await rawStatus(r, {})).toBe(429);
    open[0]!.ws.close();
    await waitFor(() => r.hub.stats().connections === 2);
    expect(await rawStatus(r, {})).toBe(101);

    const r2 = await start({ limits: { maxConnections: 2 } });
    await Client.open(r2.url);
    await Client.open(r2.url);
    expect(await rawStatus(r2, {})).toBe(503);
  });

  it('LIV-004: a venue of 260 sockets behind one address is never refused, and one event reaches all quickly', async () => {
    const r = await start();
    const a = await newTable();
    // opened in batches of 20: 260 handshakes in one burst lose about 10% on the Windows dev machine
    // even against a bare `ws` server (client or OS side, not the hub); the hub's caps are not involved
    const all: Client[] = [];
    for (let i = 0; i < 260; i += 20) {
      all.push(...(await Promise.all(Array.from({ length: 20 }, () => Client.open(r.url)))));
    }
    await Promise.all(all.map((c) => c.subscribe(a)));
    expect(r.hub.stats().connections).toBe(260);
    const t0 = performance.now();
    await notify(a, refresh(a, 1));
    await waitFor(() => all.every((c) => c.events().length === 1));
    const ms = performance.now() - t0;
    console.log(`LIV-004 load: one NOTIFY reached 260 sockets in ${ms.toFixed(1)} ms (includes the NOTIFY round trip)`);
    expect(ms).toBeLessThan(2000);
  });
});

describe('LIV-004: Origin check', () => {
  it('LIV-004: an Origin other than APP_ORIGIN is refused; the right one and a missing one are allowed', async () => {
    const r = await start({ appOrigin: 'https://rally.example.test' });
    expect(await rawStatus(r, { Origin: 'https://evil.example.test' })).toBe(403);
    expect(await rawStatus(r, { Origin: 'https://rally.example.test.evil.test' })).toBe(403);
    expect(await rawStatus(r, { Origin: 'https://rally.example.test' })).toBe(101);
    expect(await rawStatus(r, {})).toBe(101); // non-browser client
  });

  it('LIV-004: APP_ORIGIN with a trailing slash still matches the browser Origin', async () => {
    const r = await start({ appOrigin: 'https://rally.example.test/' });
    expect(await rawStatus(r, { Origin: 'https://rally.example.test' })).toBe(101);
    expect(await rawStatus(r, { Origin: 'https://evil.example.test' })).toBe(403);
  });

  it('LIV-004: refused handshakes are counted and logged as one line, not one per request', async () => {
    const r = await start({ appOrigin: 'https://rally.example.test' });
    for (let i = 0; i < 10; i++) await rawStatus(r, { Origin: 'https://evil.example.test' });
    expect(r.logs.filter((l) => l.includes('refused'))).toHaveLength(0);
    await r.hub.close();
    const lines = r.logs.filter((l) => l.includes('refused'));
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!).origin).toBe(10);
  });

  it('LIV-004: without APP_ORIGIN only the same host is accepted', async () => {
    const r = await start();
    const host = new URL(r.url.replace('ws:', 'http:')).host;
    expect(await rawStatus(r, { Origin: `http://${host}` })).toBe(101);
    expect(await rawStatus(r, { Origin: 'https://evil.example.test' })).toBe(403);
    expect(await rawStatus(r, { Origin: 'null' })).toBe(403);
  });
});

describe('LIV-004: slow and dead clients', () => {
  it('LIV-004: a client that does not read is cut off once its buffer passes the cap', async () => {
    const r = await start({ limits: { maxBufferedBytes: 32 * 1024 } });
    const a = await newTable();
    const slow = new WsClient(r.url);
    sockets.push(slow);
    await new Promise<void>((resolve) => slow.on('open', () => resolve()));
    slow.send(JSON.stringify({ action: 'subscribe', table: a }));
    await waitFor(() => r.hub.stats().tables === 1);
    // stop reading: the kernel buffers fill and the hub's own buffer grows
    (slow as unknown as { _socket: { pause(): void } })._socket.pause();
    const channel = getTableChannel(a);
    await ctx.pool.query(
      `SELECT pg_notify($1, format('{"kind":"refresh","tournament":"trn1","table":"%s","seq":%s,"what":"queue"}', $2::text, i))
       FROM generate_series(1, 400000) AS i`,
      [channel, a],
    );
    await waitFor(() => r.hub.stats().connections === 0, 20000);
  });

  it('LIV-004: a client that never answers pings is dropped, one that answers stays', async () => {
    const r = await start({ limits: { pingIntervalMs: 60 } });
    const dead = new WsClient(r.url, { autoPong: false });
    const alive = new WsClient(r.url);
    sockets.push(dead, alive);
    await Promise.all(
      [dead, alive].map((w) => new Promise<void>((resolve) => w.on('open', () => resolve()))),
    );
    expect(r.hub.stats().connections).toBe(2);
    await waitFor(() => r.hub.stats().connections === 1);
    await new Promise((res) => setTimeout(res, 300));
    expect(r.hub.stats().connections).toBe(1);
    expect(alive.readyState).toBe(WsClient.OPEN);
  });
});

describe('LIV-004: listener reconnect and shutdown', () => {
  it('LIV-004: after the LISTEN connection was lost and came back, every client gets resync and events flow again', async () => {
    const r = await start();
    const a = await newTable();
    const c = await Client.open(r.url);
    const idle = await Client.open(r.url);
    await c.subscribe(a);
    const resyncs = (x: Client) => x.messages.filter((m) => m.type === 'resync').length;
    const [before, beforeIdle] = [resyncs(c), resyncs(idle)]; // the first read may already have sent one
    const probe = new pg.Client({ connectionString: ctx.connectionString });
    await probe.connect();
    try {
      const { rows } = await probe.query<{ pid: number }>(
        `SELECT pid FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND query LIKE $1`,
        [`LISTEN "table_%`],
      );
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) await probe.query('SELECT pg_terminate_backend($1)', [row.pid]);
    } finally {
      await probe.end();
    }
    await waitFor(() => resyncs(c) > before && resyncs(idle) > beforeIdle);
    expect(c.closed).toBeNull();
    await notify(a, refresh(a, 9));
    await waitFor(() => c.events().length === 1);
    expect(c.events()[0].seq).toBe(9);
  });

  it('LIV-004: shutdown closes every socket with 1012 so clients reconnect', async () => {
    const r = await start();
    const clients = await Promise.all([1, 2, 3].map(() => Client.open(r.url)));
    await clients[0]!.subscribe(await newTable());
    await r.hub.close();
    await waitFor(() => clients.every((c) => c.closed !== null));
    expect(clients.map((c) => c.closed!.code)).toEqual([1012, 1012, 1012]);
    expect(r.hub.stats().connections).toBe(0);
    expect(await rawStatus(r, {})).toBe(503);
  });
});

describe('LIV-004: only real tables are listened on; handshakes and readiness', () => {
  it('LIV-004: a flood of unknown table ids causes no LISTEN and at most one table read', async () => {
    let reads = 0;
    await newTable(); // before the hub starts, so its first read (at once) already sees it
    const total = (await listTableIds(ctx.db)).length;
    const r = await start({
      limits: { unknownRefreshMinMs: 60_000, maxMessagesPerWindow: 1000, maxBadMessages: 1000, maxPendingMessages: 1000 },
      tableIds: () => {
        reads += 1;
        return listTableIds(ctx.db);
      },
    });
    await waitFor(() => r.hub.stats().known === total); // the first read is done
    const channels = r.listener.getState().channels;
    const readsBefore = reads;
    const flood = await Promise.all([1, 2, 3].map(() => Client.open(r.url)));
    for (const c of flood) for (let i = 0; i < 100; i++) c.send({ action: 'subscribe', table: `unknown_${i}` });
    // the reads are throttled (60 s), so nothing is known about these ids yet: UNAVAILABLE, never INVALID_TABLE
    await waitFor(() => flood.every((c) => c.messages.filter((m) => m.code === 'UNAVAILABLE').length === 100));
    expect(r.listener.getState().channels).toBe(channels);
    expect(reads - readsBefore).toBeLessThanOrEqual(1);
    expect(r.hub.stats().tables).toBe(0);
  });

  it('LIV-004: a table added during the event is picked up by the periodic read, without anyone asking', async () => {
    const r = await start({ limits: { unknownRefreshMinMs: 60_000, tableRefreshMs: 40 } });
    const c = await Client.open(r.url);
    const added = await newTable();
    const total = (await listTableIds(ctx.db)).length;
    // the periodic read finds it; subscribing then works although asking never re-reads (60 s minimum)
    await waitFor(() => r.hub.stats().known === total);
    await c.subscribe(added);
    await notify(added, refresh(added, 1));
    await waitFor(() => c.events().length === 1);
  });

  it('LIV-004: a socket is counted only for a completed handshake, so bad handshakes never lock an address out', async () => {
    const r = await start({ limits: { maxConnectionsPerAddress: 3 } });
    const port = new URL(r.url.replace('ws:', 'http:')).port;
    for (let i = 0; i < 10; i++) {
      await new Promise<void>((resolve) => {
        const s = net.connect(Number(port), '127.0.0.1', () => {
          // no Sec-WebSocket-Key: the handshake is invalid
          s.write('GET /ws HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n');
        });
        s.on('data', () => s.destroy());
        s.on('close', () => resolve());
        s.on('error', () => undefined);
      });
      // and a client that connects and vanishes before the handshake finishes
      await new Promise<void>((resolve) => {
        const s = net.connect(Number(port), '127.0.0.1', () => {
          s.write('GET /ws HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n');
          s.destroy();
        });
        s.on('close', () => resolve());
        s.on('error', () => undefined);
      });
    }
    expect(await rawStatus(r, {})).toBe(101);
    expect(r.hub.stats().connections).toBe(1);
  });

  it('LIV-004: a socket that joins before the first database connection waits for subscribed, then gets resync and events', async () => {
    const r = await start({ startListener: false });
    const a = await newTable();
    const c = await Client.open(r.url);
    c.send({ action: 'subscribe', table: a });
    await new Promise((res) => setTimeout(res, 200));
    expect(c.messages).toEqual([]); // not subscribed: nothing could be delivered yet
    await r.listener.start();
    await waitFor(() => c.messages.some((m) => m.type === 'subscribed'));
    expect(c.messages.some((m) => m.type === 'resync')).toBe(true);
    await notify(a, refresh(a, 1));
    await waitFor(() => c.events().length === 1);
  });

  it('LIV-004: subscribed means the channel is listened on: an event sent right after it is never missed', async () => {
    const r = await start();
    const tablesAdded = await Promise.all(Array.from({ length: 6 }, () => newTable()));
    const c = await Client.open(r.url);
    for (const t of tablesAdded) {
      await c.subscribe(t);
      await notify(t, refresh(t, 1));
    }
    await waitFor(() => c.events().length === tablesAdded.length);
  });

  it('LIV-004: a subscribe while the database cannot be reached ends with UNAVAILABLE, not a hang', async () => {
    const r = await start({ startListener: false, limits: { readyTimeoutMs: 100 } });
    const a = await newTable();
    const c = await Client.open(r.url);
    c.send({ action: 'subscribe', table: a });
    await waitFor(() => c.messages.some((m) => m.code === 'UNAVAILABLE'));
  });
});

describe('LIV-004: database trouble, deadlines and deleted tables', () => {
  it('LIV-004: a table read that hangs is given up after its time limit and tried again', async () => {
    let calls = 0;
    const a = await newTable();
    const r = await start({
      limits: { tableReadTimeoutMs: 100, tableRefreshMs: 100, readyTimeoutMs: 5000 },
      tableIds: () => {
        calls += 1;
        return calls === 1 ? new Promise<never>(() => undefined) : listTableIds(ctx.db);
      },
    });
    const c = await Client.open(r.url);
    await c.subscribe(a); // waits for the first read, which only works after the hung one was given up
    expect(calls).toBeGreaterThanOrEqual(2);
  });

  it('LIV-004: the database itself ends a table read that takes too long (a lock held from another connection)', async () => {
    const holder = new pg.Client({ connectionString: ctx.connectionString });
    await holder.connect();
    try {
      await holder.query('BEGIN');
      await holder.query('LOCK TABLE tables IN ACCESS EXCLUSIVE MODE');
      const started = Date.now();
      await expect(listTableIds(ctx.db, 300)).rejects.toThrow();
      expect(Date.now() - started).toBeLessThan(3000);
    } finally {
      await holder.query('ROLLBACK');
      await holder.end();
    }
    expect(await listTableIds(ctx.db, 300)).toBeInstanceOf(Array); // and the pool works again
  });

  it('LIV-004: while the LISTEN connection is down a subscribe gets UNAVAILABLE, and works again once it is back', async () => {
    const a = await newTable();
    const r = await start({ listenerDelayMs: 1500 });
    const c = await Client.open(r.url);
    await c.subscribe(a);
    const probe = new pg.Client({ connectionString: ctx.connectionString });
    await probe.connect();
    try {
      await probe.query(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
         WHERE datname = current_database() AND pid <> pg_backend_pid() AND query LIKE 'LISTEN "table_%'`,
      );
    } finally {
      await probe.end();
    }
    await waitFor(() => r.listener.getState().status !== 'connected');
    const other = await newTable();
    c.send({ action: 'subscribe', table: other });
    await waitFor(() => c.messages.some((m) => m.code === 'UNAVAILABLE'));
    expect(c.messages.filter((m) => m.type === 'subscribed' && m.table === other)).toHaveLength(0);
    await waitFor(() => r.listener.getState().status === 'connected');
    await c.subscribe(other);
  });

  it('LIV-004: waiting subscribes share one deadline per socket, and only a few may wait', async () => {
    const r = await start({ startListener: false, limits: { readyTimeoutMs: 400, maxPendingMessages: 4 } });
    const ids = await Promise.all([1, 2, 3, 4, 5, 6].map(() => newTable()));
    const c = await Client.open(r.url);
    const t0 = Date.now();
    for (const id of ids) c.send({ action: 'subscribe', table: id });
    await waitFor(() => c.messages.filter((m) => m.code === 'UNAVAILABLE').length === 4);
    expect(Date.now() - t0).toBeLessThan(1000); // four waits did not take 4 x 400 ms
    expect(c.messages.filter((m) => m.code === 'RATE_LIMITED')).toHaveLength(2);
  });

  it('LIV-004: an unknown but well-formed table id is an answer, not a bad message, so the socket stays open', async () => {
    const r = await start({ limits: { maxBadMessages: 3, maxPendingMessages: 1000 } });
    const c = await Client.open(r.url);
    for (let i = 0; i < 20; i++) c.send({ action: 'subscribe', table: `no_such_table_${i}` });
    await waitFor(() => c.messages.filter((m) => m.code === 'INVALID_TABLE').length === 20);
    expect(c.closed).toBeNull();
    c.send({ action: 'subscribe', table: 'not valid!' }); // malformed still counts
    await waitFor(() => c.messages.filter((m) => m.code === 'INVALID_TABLE').length === 21);
  });

  it('LIV-004: followers of a deleted table get unsubscribed and can subscribe to nothing there any more', async () => {
    const r = await start({ limits: { tableRefreshMs: 50 } });
    const gone = await newTable();
    const kept = await newTable();
    const c = await Client.open(r.url);
    await c.subscribe(gone);
    await c.subscribe(kept);
    await ctx.db.delete(tablesTable).where(eq(tablesTable.id, gone));
    await waitFor(() => c.messages.some((m) => m.type === 'unsubscribed' && m.table === gone));
    expect(r.hub.stats().tables).toBe(1);
    c.send({ action: 'subscribe', table: gone });
    await waitFor(() => c.messages.some((m) => m.code === 'INVALID_TABLE'));
    await notify(kept, refresh(kept, 1));
    await waitFor(() => c.events().length === 1);
  });
});

describe('LIV-004: answers while a table is new, bursts, and failed reads', () => {
  it('LIV-004 AC1: a new table is not refused while a read is in flight: a second socket in the same window gets it too', async () => {
    const tables: string[] = [];
    const r = await start({
      limits: { unknownRefreshMinMs: 2000 }, // the default window, not the test helper's 0
      tableIds: async () => [...tables],
    });
    await new Promise((resolve) => setTimeout(resolve, 2100)); // the window after the first read has passed
    tables.push(await newTable());
    const [table] = tables;
    const a = await Client.open(r.url);
    const b = await Client.open(r.url);
    a.send({ action: 'subscribe', table });
    b.send({ action: 'subscribe', table });
    await waitFor(
      () =>
        a.messages.some((m) => m.type === 'subscribed' && m.table === table) &&
        b.messages.some((m) => m.type === 'subscribed' && m.table === table),
    );
    expect(errors(a)).toEqual([]);
    expect(errors(b)).toEqual([]);
  });

  it('LIV-004 AC1: a new table asked for inside the throttle window gets UNAVAILABLE, never INVALID_TABLE, and works after the window', async () => {
    const tables: string[] = [];
    let reads = 0;
    const r = await start({
      limits: { unknownRefreshMinMs: 2000 },
      tableIds: async () => {
        reads += 1;
        return [...tables];
      },
    });
    await waitFor(() => reads >= 1); // the first read has taken its snapshot of the list
    tables.push(await newTable());
    const [table] = tables;
    const c = await Client.open(r.url);
    c.send({ action: 'subscribe', table });
    await waitFor(() => errors(c).length === 1 || c.messages.some((m) => m.type === 'subscribed'));
    expect(errors(c).map((m) => m.code)).not.toContain('INVALID_TABLE');
    await new Promise((resolve) => setTimeout(resolve, 2100));
    c.send({ action: 'subscribe', table });
    await waitFor(() => c.messages.some((m) => m.type === 'subscribed' && m.table === table));
    expect(c.closed).toBeNull();
  });

  it('LIV-004 AC1: a failed table read answers UNAVAILABLE with the table id, and the next try after it works', async () => {
    const tables: string[] = [];
    let reads = 0;
    let failing = false;
    const r = await start({
      tableIds: async () => {
        reads += 1;
        if (failing) throw new Error('database unreachable');
        return [...tables];
      },
    });
    await waitFor(() => reads >= 1);
    tables.push(await newTable());
    const [table] = tables;
    failing = true;
    const c = await Client.open(r.url);
    c.send({ action: 'subscribe', table });
    await waitFor(() => errors(c).length === 1);
    expect(errors(c)[0]).toEqual({ type: 'error', code: 'UNAVAILABLE', table });
    failing = false;
    c.send({ action: 'subscribe', table });
    await waitFor(() => c.messages.some((m) => m.type === 'subscribed' && m.table === table));
    expect(errors(c)).toHaveLength(1);
  });

  it('LIV-004: a burst of 32 subscribes on one socket, the most it may follow, is all answered and the socket stays open', async () => {
    const r = await start();
    const ids: string[] = [];
    for (let i = 0; i < 32; i++) ids.push(await newTable());
    const c = await Client.open(r.url);
    for (const id of ids) c.send({ action: 'subscribe', table: id });
    await waitFor(() => c.messages.filter((m) => m.type === 'subscribed').length === 32, 15000);
    expect(errors(c)).toEqual([]);
    expect(c.closed).toBeNull();
  });

  it('LIV-004: 10 unsubscribes and 10 subscribes sent in one burst are all answered, none refused', async () => {
    const r = await start();
    const first: string[] = [];
    const fresh: string[] = [];
    for (let i = 0; i < 10; i++) first.push(await newTable());
    for (let i = 0; i < 10; i++) fresh.push(await newTable());
    const c = await Client.open(r.url);
    for (const id of first) await c.subscribe(id);
    for (const id of first) c.send({ action: 'unsubscribe', table: id });
    for (const id of fresh) c.send({ action: 'subscribe', table: id });
    await waitFor(
      () =>
        c.messages.filter((m) => m.type === 'unsubscribed').length === 10 &&
        c.messages.filter((m) => m.type === 'subscribed' && fresh.includes(m.table ?? '')).length === 10,
    );
    expect(errors(c)).toEqual([]);
  });
});

describe('LIV-004: the LISTEN connection is checked again after each await', () => {
  it('LIV-004 AC1: a table already followed is answered UNAVAILABLE while the LISTEN connection is down', async () => {
    const a = await newTable();
    const r = await start();
    const c = await Client.open(r.url);
    await c.subscribe(a);
    await r.listener.stop();
    c.send({ action: 'subscribe', table: a });
    await waitFor(() => c.messages.some((m) => m.code === 'UNAVAILABLE' && m.table === a));
    expect(c.messages.filter((m) => m.type === 'subscribed' && m.table === a)).toHaveLength(1);
  });

  it('LIV-004 AC1: a listener lost during a table read in flight leaves both waiting subscribes UNAVAILABLE, never known', async () => {
    const tables: string[] = [];
    let reads = 0;
    let gate: Promise<void> | null = null;
    const r = await start({
      tableIds: async () => {
        reads += 1;
        if (gate) await gate; // the read is held here until the test lets it go
        return [...tables];
      },
    });
    const fresh = await newTable();
    tables.push(fresh);
    let release: () => void = () => undefined;
    gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const readsBefore = reads;
    const a = await Client.open(r.url);
    const b = await Client.open(r.url);
    a.send({ action: 'subscribe', table: fresh }); // starts a read, held at the gate
    await waitFor(() => reads > readsBefore);
    b.send({ action: 'subscribe', table: fresh }); // waits for the read in flight
    await new Promise((resolve) => setTimeout(resolve, 50));
    await r.listener.stop();
    release();
    await waitFor(() => errors(a).length === 1 && errors(b).length === 1);
    expect(errors(a)).toEqual([{ type: 'error', code: 'UNAVAILABLE', table: fresh }]);
    expect(errors(b)).toEqual([{ type: 'error', code: 'UNAVAILABLE', table: fresh }]);
    expect(a.messages.some((m) => m.type === 'subscribed')).toBe(false);
    expect(b.messages.some((m) => m.type === 'subscribed')).toBe(false);
  });
});


describe('LIV-004 AC4: a socket follows one tournament (#1028)', () => {
  it('LIV-004 AC4: a socket opened for a tournament gets INVALID_TABLE for another tournament\'s table and only that tournament\'s events; the per-table seq is unchanged', async () => {
    const r = await start({ tableIds: () => listLiveTables(ctx.db) });
    const mine = await newTable();
    const [own] = await ctx.db.select({ id: tablesTable.tournamentId }).from(tablesTable).where(eq(tablesTable.id, mine));
    const theirs = await newTableOf('jarny');
    const c = await Client.open(`${r.url}?tournament=${own!.id}`);
    await c.subscribe(mine);
    c.send({ action: 'subscribe', table: theirs });
    await waitFor(() => errors(c).some((m) => m.code === 'INVALID_TABLE' && m.table === theirs));
    expect(c.messages.some((m) => m.type === 'subscribed' && m.table === theirs)).toBe(false);
    // An event naming another tournament never reaches it, even on its own table's channel.
    await notify(mine, { ...refresh(mine, 1), tournament: 'jarny' });
    await notify(mine, { ...refresh(mine, 2), tournament: own!.id });
    await notify(theirs, { ...refresh(theirs, 1), tournament: 'jarny' });
    await waitFor(() => c.events().length === 1);
    await new Promise((res) => setTimeout(res, 100));
    expect(c.events()).toEqual([{ ...refresh(mine, 2), tournament: own!.id }]);
    // A socket for the other tournament follows its own table; one without a tournament may follow any (old screens).
    const other = await Client.open(`${r.url}?tournament=jarny`);
    await other.subscribe(theirs);
    other.send({ action: 'subscribe', table: mine });
    await waitFor(() => errors(other).some((m) => m.code === 'INVALID_TABLE' && m.table === mine));
    const any = await Client.open(r.url);
    await any.subscribe(theirs);
    await any.subscribe(mine);
  });

  it('LIV-004 AC4: a malformed tournament in the socket URL is refused at the handshake', async () => {
    const r = await start({ tableIds: () => listLiveTables(ctx.db) });
    await expect(Client.open(`${r.url}?tournament=${encodeURIComponent('bad id;')}`)).rejects.toThrow('open failed');
  });
});
