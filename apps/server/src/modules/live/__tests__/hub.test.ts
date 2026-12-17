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
import { createTestDatabase } from '../../../lib/test-db.js';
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
  opts: { appOrigin?: string; limits?: Partial<HubLimits>; staticDir?: string } = {},
): Promise<Running> {
  const logs: string[] = [];
  const logger = createLogger((line) => logs.push(line));
  const listener = createLiveListener({
    connectionString: ctx.connectionString,
    baseDelayMs: 10,
    maxDelayMs: 40,
    logger,
  });
  await listener.start();
  const hub = createLiveHub({ listener, appOrigin: opts.appOrigin, limits: opts.limits, logger });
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

async function waitFor(cond: () => boolean | Promise<boolean>, ms = 8000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await cond())) {
    if (Date.now() > end) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 5));
  }
}

const tag = `hub${Date.now().toString(36)}`;
let counter = 0;
const newTable = () => `${tag}_t${counter++}`;

function refresh(table: string, seq: number, extra: Record<string, unknown> = {}) {
  return { kind: 'refresh', table, seq, what: 'queue', ...extra };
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
    const a = newTable();
    const b = newTable();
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
    const a = newTable();
    const c = await Client.open(r.url);
    await c.subscribe(a);
    await notify(a, refresh(a, 1));
    await waitFor(() => c.events().length === 1);
    c.send({ action: 'unsubscribe', table: a });
    await waitFor(() => c.messages.some((m) => m.type === 'unsubscribed'));
    expect(r.hub.stats().tables).toBe(0);
    expect(r.listener.getState().channels).toBe(0);
    await notify(a, refresh(a, 2));
    await new Promise((res) => setTimeout(res, 150));
    expect(c.events()).toHaveLength(1);
  });

  it('LIV-004 AC3: one socket follows several tables; two sockets get the same event', async () => {
    const r = await start();
    const [a, b] = [newTable(), newTable()];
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
  });

  it('LIV-004 AC1: a score event arrives with every field of its type', async () => {
    const r = await start();
    const a = newTable();
    const c = await Client.open(r.url);
    await c.subscribe(a);
    const score = {
      kind: 'score',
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
    const a = newTable();
    const c = await Client.open(r.url);
    await c.subscribe(a);
    await notify(a, refresh(a, 1, { name: 'Jana Nováková', token: 'test-token-not-real', email: 'jana@example.test' }));
    await notify(a, { kind: 'refresh', table: 'other', seq: 2, what: 'queue' }); // wrong table for the channel
    await notify(a, { kind: 'chat', table: a, seq: 3 }); // unknown kind
    await notify(a, refresh(a, 4));
    await waitFor(() => c.events().length === 2);
    expect(c.events()[0]).toEqual(refresh(a, 1));
    expect(JSON.stringify(c.messages)).not.toMatch(/Nováková|test-token-not-real|example\.test/);
    expect(c.events()[1].seq).toBe(4);
  });

  it('LIV-004: a client cannot send anything but subscribe and unsubscribe, and logs hold no ids or text', async () => {
    const r = await start();
    const c = await Client.open(r.url);
    const secretTable = `${newTable()}`;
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
    const a = newTable();
    const c = await Client.open(r.url);
    c.send('not json');
    c.send(JSON.stringify([1, 2]));
    c.send(JSON.stringify({ action: 'subscribe' }));
    await waitFor(() => c.messages.length === 3);
    expect(c.messages.map((m) => m.code)).toEqual(['BAD_MESSAGE', 'BAD_MESSAGE', 'INVALID_TABLE']);
    // the server still serves other clients and this one
    const other = await Client.open(r.url);
    await other.subscribe(a);
    c.send({ action: 'subscribe', table: 'bad id!' });
    await waitFor(() => c.closed !== null);
    expect(c.closed!.code).toBe(1008);
    await notify(a, refresh(a, 1));
    await waitFor(() => other.events().length === 1);
  });

  it('LIV-004: a message over the size limit is refused with a code', async () => {
    const r = await start();
    const c = await Client.open(r.url);
    c.send(JSON.stringify({ action: 'subscribe', table: 'x'.repeat(2000) }));
    await waitFor(() => c.messages.length === 1);
    expect(c.messages[0]).toEqual({ type: 'error', code: 'MESSAGE_TOO_LARGE' });
  });

  it('LIV-004: subscriptions per socket are limited; the TV can follow 10 tables', async () => {
    const r = await start({ limits: { maxSubscriptionsPerSocket: 12 } });
    const c = await Client.open(r.url);
    for (let i = 0; i < 12; i++) await c.subscribe(newTable());
    c.send({ action: 'subscribe', table: newTable() });
    await waitFor(() => c.messages.some((m) => m.code === 'TOO_MANY_SUBSCRIPTIONS'));
    expect(c.closed).toBeNull();
  });

  it('LIV-004: messages per window are limited', async () => {
    const r = await start({ limits: { maxMessagesPerWindow: 3, maxBadMessages: 100 } });
    const c = await Client.open(r.url);
    for (let i = 0; i < 5; i++) c.send({ action: 'unsubscribe', table: 'x' });
    await waitFor(() => c.messages.length === 5);
    expect(c.messages.filter((m) => m.code === 'RATE_LIMITED')).toHaveLength(2);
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
    const a = newTable();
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
    const a = newTable();
    const slow = new WsClient(r.url);
    sockets.push(slow);
    await new Promise<void>((resolve) => slow.on('open', () => resolve()));
    slow.send(JSON.stringify({ action: 'subscribe', table: a }));
    await waitFor(() => r.listener.getState().channels === 1);
    // stop reading: the kernel buffers fill and the hub's own buffer grows
    (slow as unknown as { _socket: { pause(): void } })._socket.pause();
    const channel = getTableChannel(a);
    await ctx.pool.query(
      `SELECT pg_notify($1, format('{"kind":"refresh","table":"%s","seq":%s,"what":"queue"}', $2::text, i))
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
    const a = newTable();
    const c = await Client.open(r.url);
    const idle = await Client.open(r.url);
    await c.subscribe(a);
    const probe = new pg.Client({ connectionString: ctx.connectionString });
    await probe.connect();
    try {
      const { rows } = await probe.query<{ pid: number }>(
        `SELECT pid FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND query LIKE $1`,
        [`LISTEN "${getTableChannel(a)}%`],
      );
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) await probe.query('SELECT pg_terminate_backend($1)', [row.pid]);
    } finally {
      await probe.end();
    }
    await waitFor(() => c.messages.some((m) => m.type === 'resync') && idle.messages.some((m) => m.type === 'resync'));
    expect(c.closed).toBeNull();
    await notify(a, refresh(a, 9));
    await waitFor(() => c.events().length === 1);
    expect(c.events()[0].seq).toBe(9);
  });

  it('LIV-004: shutdown closes every socket with 1012 so clients reconnect', async () => {
    const r = await start();
    const clients = await Promise.all([1, 2, 3].map(() => Client.open(r.url)));
    await clients[0]!.subscribe(newTable());
    await r.hub.close();
    await waitFor(() => clients.every((c) => c.closed !== null));
    expect(clients.map((c) => c.closed!.code)).toEqual([1012, 1012, 1012]);
    expect(r.hub.stats().connections).toBe(0);
    expect(await rawStatus(r, {})).toBe(503);
  });
});
