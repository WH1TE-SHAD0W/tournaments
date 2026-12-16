import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import net from 'node:net';
import pg from 'pg';
import { createTestDatabase } from '../../../lib/test-db.js';
import { getTableChannel } from '../../../lib/events.js';
import { createLogger } from '../../../lib/logger.js';
import { createLiveListener } from '../listener.js';
import type { LiveEvent } from '../types.js';

type Ctx = Awaited<ReturnType<typeof createTestDatabase>>;
let ctx: Ctx;

beforeAll(async () => {
  ctx = await createTestDatabase();
});
afterAll(async () => {
  await ctx.cleanup();
});

const quiet = createLogger(() => undefined);

function event(table: string, seq: number): LiveEvent {
  return { kind: 'refresh', table, seq, what: 'queue' };
}

async function notify(table: string, seq: number): Promise<void> {
  await ctx.pool.query('SELECT pg_notify($1, $2)', [
    getTableChannel(table),
    JSON.stringify(event(table, seq)),
  ]);
}

async function waitFor(cond: () => boolean, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 10));
  }
}

async function terminateListenerBackend(): Promise<void> {
  const probe = new pg.Client({ connectionString: ctx.connectionString });
  await probe.connect();
  try {
    const { rows } = await probe.query<{ pid: number }>(
      `SELECT pid FROM pg_stat_activity
       WHERE datname = current_database() AND pid <> pg_backend_pid()
         AND state = 'idle' AND query LIKE 'LISTEN %'`,
    );
    expect(rows).toHaveLength(1);
    await probe.query('SELECT pg_terminate_backend($1)', [rows[0].pid]);
  } finally {
    await probe.end();
  }
}

function make(extra: Partial<Parameters<typeof createLiveListener>[0]> = {}) {
  return createLiveListener({
    connectionString: ctx.connectionString,
    baseDelayMs: 10,
    maxDelayMs: 40,
    logger: quiet,
    ...extra,
  });
}

describe('live listener', () => {
  it('LIV-009 AC2: delivers events for subscribed tables only and stops after unsubscribe', async () => {
    const l = make();
    const got: LiveEvent[] = [];
    const off = l.subscribe('stôl-1', (e) => got.push(e));
    await l.start();
    await notify('stôl-2', 1);
    await notify('stôl-1', 2);
    await waitFor(() => got.length === 1);
    expect(got[0]).toEqual(event('stôl-1', 2));
    off();
    expect(l.getState().channels).toBe(0);
    await l.stop();
    expect(l.getState().status).toBe('closed');
  });

  it('LIV-009 AC2: reconnects after its own backend is terminated, events flow again, onReconnect fires', async () => {
    const l = make();
    let reconnects = 0;
    l.onReconnect(() => {
      reconnects += 1;
    });
    const got: LiveEvent[] = [];
    l.subscribe('stôl-3', (e) => got.push(e));
    await l.start();
    expect(reconnects).toBe(0); // not on the first connect

    await terminateListenerBackend();
    await waitFor(() => reconnects === 1);
    expect(l.getState().status).toBe('connected');
    expect(l.getState().attempts).toBe(0);

    await notify('stôl-3', 7);
    await waitFor(() => got.length === 1);
    expect(got[0].seq).toBe(7);
    await l.stop();
  });

  it('LIV-009 AC2: backoff delays grow, are capped, and the listener finally connects', async () => {
    // Reserve a free port, point the listener at it, and only start a forwarding proxy later.
    const probe = net.createServer();
    await new Promise<void>((r) => probe.listen(0, '127.0.0.1', r));
    const port = (probe.address() as net.AddressInfo).port;
    await new Promise<void>((r) => probe.close(() => r()));

    const url = new URL(ctx.connectionString);
    const target = { host: url.hostname, port: Number(url.port || 5432) };
    url.hostname = '127.0.0.1';
    url.port = String(port);

    const stamps: number[] = [];
    const logger = createLogger((line) => {
      if (line.includes('connect failed')) stamps.push(Date.now());
    });
    const l = createLiveListener({
      connectionString: url.toString(),
      baseDelayMs: 40,
      maxDelayMs: 100,
      logger,
    });
    await l.start();
    await waitFor(() => stamps.length >= 5);
    const gaps = stamps.slice(1).map((t, i) => t - stamps[i]);
    expect(gaps[1]).toBeGreaterThan(gaps[0] * 1.3); // 40 -> 80
    for (const g of gaps.slice(2)) {
      expect(g).toBeGreaterThanOrEqual(80); // capped at 100, never below the cap region
      expect(g).toBeLessThan(100 + 400); // never grows past the cap (generous scheduler slack)
    }
    expect(l.getState().status).toBe('reconnecting');

    const sockets = new Set<net.Socket>();
    const proxy = net.createServer((c) => {
      const up = net.connect(target);
      sockets.add(c);
      sockets.add(up);
      c.pipe(up);
      up.pipe(c);
      c.on('error', () => up.destroy());
      up.on('error', () => c.destroy());
    });
    await new Promise<void>((r) => proxy.listen(port, '127.0.0.1', r));
    try {
      await l.whenConnected();
      expect(l.getState().status).toBe('connected');
    } finally {
      await l.stop();
      sockets.forEach((s) => s.destroy());
      await new Promise<void>((r) => proxy.close(() => r()));
    }
  });

  it('LIV-009 AC2: one failing subscriber does not block others', async () => {
    const l = make();
    const got: LiveEvent[] = [];
    l.subscribe('stôl-4', () => {
      throw new Error('boom');
    });
    l.subscribe('stôl-4', (e) => got.push(e));
    await l.start();
    await notify('stôl-4', 1);
    await waitFor(() => got.length === 1);
    await l.stop();
  });

  it('LIV-009 AC2: stop() during connect leaves the listener closed with no open client', async () => {
    const l = make();
    const started = l.start();
    await l.stop();
    await started;
    expect(l.getState().status).toBe('closed');
    await new Promise((r) => setTimeout(r, 100));
    expect(l.getState().status).toBe('closed');
    await expect(l.whenConnected()).rejects.toThrow();
  });

  it('LIV-009 AC2: subscribe and unsubscribe during a reconnect take effect on the new connection', async () => {
    const l = make({ baseDelayMs: 200, maxDelayMs: 200 });
    const first: LiveEvent[] = [];
    const late: LiveEvent[] = [];
    l.subscribe('stôl-5', (e) => first.push(e));
    const offGone = l.subscribe('stôl-6', () => {
      throw new Error('must be unsubscribed');
    });
    await l.start();

    await terminateListenerBackend();
    await waitFor(() => l.getState().status === 'reconnecting');
    l.subscribe('stôl-7', (e) => late.push(e)); // while down
    offGone(); // while down
    expect(l.getState().channels).toBe(2);

    await l.whenConnected();
    await notify('stôl-5', 1);
    await notify('stôl-6', 1);
    await notify('stôl-7', 1);
    await waitFor(() => first.length === 1 && late.length === 1);
    await l.stop();
  });
});
