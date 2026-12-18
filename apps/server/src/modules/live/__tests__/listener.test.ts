import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import net from 'node:net';
import pg from 'pg';
import { createTestDatabase } from '../../../lib/test-db.js';
import { getTableChannel } from '../../../lib/events.js';
import { createLogger } from '../../../lib/logger.js';
import { createLiveListener, isMalformedStatementError } from '../listener.js';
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
  return { kind: 'refresh', tournament: 'trn1', table, seq, what: 'queue' };
}

async function notify(table: string, seq: number): Promise<void> {
  await ctx.pool.query('SELECT pg_notify($1, $2)', [
    getTableChannel(table),
    JSON.stringify(event(table, seq)),
  ]);
}

async function waitFor(cond: () => boolean | Promise<boolean>, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await cond())) {
    if (Date.now() > end) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 10));
  }
}

async function listenerPids(probe: pg.Client, prefix: string): Promise<number[]> {
  const { rows } = await probe.query<{ pid: number }>(
    `SELECT pid FROM pg_stat_activity
     WHERE datname = current_database() AND pid <> pg_backend_pid()
       AND query LIKE $1`,
    [`LISTEN "${getTableChannel(prefix)}%`],
  );
  return rows.map((r) => r.pid);
}

/** Terminates only the backend(s) that LISTEN on channels starting with this test's own prefix. */
async function terminateListenerBackend(prefix: string): Promise<void> {
  const probe = new pg.Client({ connectionString: ctx.connectionString });
  await probe.connect();
  try {
    let pids: number[] = [];
    await waitFor(async () => {
      pids = await listenerPids(probe, prefix);
      return pids.length > 0;
    });
    for (const pid of pids) await probe.query('SELECT pg_terminate_backend($1)', [pid]);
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
    l.subscribe('r1-stôl', (e) => got.push(e));
    await l.start();
    expect(reconnects).toBe(0); // not on the first connect

    await terminateListenerBackend('r1-');
    await waitFor(() => reconnects === 1);
    expect(l.getState().status).toBe('connected');
    expect(l.getState().attempts).toBe(0);

    await notify('r1-stôl', 7);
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
      maxDelayMs: 80,
      logger,
    });
    await l.start();
    await waitFor(() => stamps.length >= 7);
    const gaps = stamps.slice(1).map((t, i) => t - stamps[i]);
    // timers never fire meaningfully early: delays are at least ~40 ms, then ~80 ms
    expect(gaps[0]).toBeGreaterThanOrEqual(35);
    expect(gaps[1]).toBeGreaterThanOrEqual(70);
    // capped at 80 ms: uncapped delays 160+320+640+1280 ms would be about 2400 ms
    const capped = gaps.slice(2, 6).reduce((a, b) => a + b, 0);
    expect(capped).toBeGreaterThanOrEqual(4 * 70);
    expect(capped).toBeLessThan(1500);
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

  it('LIV-009 AC2: stop() during connect leaves the listener closed and no LISTEN backend behind', async () => {
    const l = make();
    l.subscribe('s1-stôl', () => undefined);
    const started = l.start();
    await l.stop();
    await started;
    expect(l.getState().status).toBe('closed');
    await expect(l.whenConnected()).rejects.toThrow();
    const probe = new pg.Client({ connectionString: ctx.connectionString });
    await probe.connect();
    try {
      await waitFor(async () => (await listenerPids(probe, 's1-')).length === 0);
    } finally {
      await probe.end();
    }
    expect(l.getState().status).toBe('closed');
  });

  it('LIV-009 AC2: a server that accepts but never answers hits the connect timeout and is retried', async () => {
    const sockets = new Set<net.Socket>();
    const silent = net.createServer((c) => {
      sockets.add(c);
      c.on('error', () => undefined);
    });
    await new Promise<void>((r) => silent.listen(0, '127.0.0.1', r));
    const port = (silent.address() as net.AddressInfo).port;
    const connectionString = `postgresql://user:sekret-pw@127.0.0.1:${port}/db`;
    const lines: string[] = [];
    const l = createLiveListener({
      connectionString,
      baseDelayMs: 10,
      maxDelayMs: 20,
      connectionTimeoutMs: 100,
      logger: createLogger((line) => lines.push(line)),
    });
    try {
      await l.start();
      await waitFor(() => sockets.size >= 2); // second attempt = retry after the timeout
      expect(l.getState().status).toBe('reconnecting');
      expect(lines.length).toBeGreaterThanOrEqual(1);
      for (const line of lines) {
        expect(line).not.toContain('sekret-pw');
        expect(line).not.toContain(connectionString);
      }
    } finally {
      await l.stop();
      sockets.forEach((c) => c.destroy());
      await new Promise<void>((r) => silent.close(() => r()));
    }
  });

  it('LIV-009 AC2: log lines carry no payload and no connection string', async () => {
    const lines: string[] = [];
    const l = make({ logger: createLogger((line) => lines.push(line)) });
    const got: LiveEvent[] = [];
    l.subscribe('l1-stôl', () => {
      throw new Error('SECRET-HANDLER');
    });
    l.subscribe('l1-stôl', (e) => got.push(e));
    await l.start();
    await ctx.pool.query('SELECT pg_notify($1, $2)', [getTableChannel('l1-stôl'), 'not-json-SECRETPAYLOAD']);
    await notify('l1-stôl', 1);
    await waitFor(() => got.length === 1);
    expect(lines.length).toBeGreaterThanOrEqual(2); // malformed payload + throwing handler
    for (const line of lines) {
      expect(line).not.toContain('SECRETPAYLOAD');
      expect(line).not.toContain('SECRET-HANDLER');
      expect(line).not.toContain(ctx.connectionString);
    }
    await l.stop();
  });

  it('LIV-009 AC2: subscribe and unsubscribe during a reconnect take effect on the new connection', async () => {
    const l = make({ baseDelayMs: 200, maxDelayMs: 200 });
    const first: LiveEvent[] = [];
    const gone: LiveEvent[] = [];
    const late: LiveEvent[] = [];
    l.subscribe('u1-stôl-a', (e) => first.push(e));
    const offGone = l.subscribe('u1-stôl-b', (e) => gone.push(e));
    await l.start();

    await terminateListenerBackend('u1-');
    await waitFor(() => l.getState().status === 'reconnecting');
    l.subscribe('u1-stôl-c', (e) => late.push(e)); // while down
    offGone(); // while down
    expect(l.getState().channels).toBe(2);

    await l.whenConnected();
    await notify('u1-stôl-a', 1);
    await notify('u1-stôl-b', 1);
    await notify('u1-stôl-c', 1);
    await waitFor(() => first.length === 1 && late.length === 1);
    expect(gone).toEqual([]); // events on one connection arrive in order, so b was already skipped
    await l.stop();
  });
});

describe('live listener: one refused LISTEN', () => {
  it('LIV-009 AC2: a LISTEN the server refuses does not block the next ones: they are still issued and deliver', async () => {
    const l = make();
    const got: LiveEvent[] = [];
    let reconnects = 0;
    l.onReconnect(() => {
      reconnects += 1;
    });
    await l.start();
    // the NUL byte makes the server read the LISTEN up to it and refuse it (a syntax error); the connection is cut
    // by the listener, which reconnects and issues the good LISTEN again (the chain is not stopped by the refusal)
    l.subscribe('bad\u0000id', () => undefined);
    l.subscribe('stôl-5', (e) => got.push(e));
    await waitFor(() => reconnects === 1);
    await waitFor(() => l.getState().status === 'connected');
    await notify('stôl-5', 1);
    await waitFor(() => got.length === 1);
    expect(got[0]).toEqual(event('stôl-5', 1));
    await l.stop();
  });

  it('LIV-009 AC2: on a reconnect the refused channel is skipped and the good one is listened on again', async () => {
    const l = make();
    const got: LiveEvent[] = [];
    let reconnects = 0;
    l.onReconnect(() => {
      reconnects += 1;
    });
    l.subscribe('bad\u0000id', () => undefined);
    l.subscribe('stôl-6', (e) => got.push(e));
    await l.start();
    await waitFor(() => l.getState().status === 'connected');
    // the connection is cut: the listener reconnects and must not stop at the refused channel
    await ctx.pool.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
       WHERE datname = current_database() AND pid <> pg_backend_pid() AND query LIKE 'LISTEN "table_%'`,
    );
    await waitFor(() => reconnects === 1);
    await waitFor(() => l.getState().status === 'connected');
    await notify('stôl-6', 2);
    await waitFor(() => got.length === 1);
    expect(got[0]).toEqual(event('stôl-6', 2));
    await l.stop();
  });

  it('LIV-009 AC2: only a statement the server cannot parse is skipped; a transient refusal of a valid channel is not', async () => {
    // real errors from the database: 08P01 for a NUL byte in a LISTEN, 57014 for a statement over its timeout
    const nul = new pg.Client({ connectionString: ctx.connectionString });
    await nul.connect();
    const refusedNul = await nul.query('LISTEN "table_bad\u0000id"').catch((e: unknown) => e);
    await nul.end().catch(() => undefined);
    expect((refusedNul as { code?: string }).code).toBe('08P01');
    expect(isMalformedStatementError(refusedNul)).toBe(true);

    const slow = new pg.Client({ connectionString: ctx.connectionString });
    await slow.connect();
    await slow.query('SET statement_timeout = 1');
    const timedOut = await slow.query('SELECT pg_sleep(1)').catch((e: unknown) => e);
    await slow.end();
    expect((timedOut as { code?: string }).code).toBe('57014');
    expect(isMalformedStatementError(timedOut)).toBe(false);
    expect(isMalformedStatementError(new Error('connection reset'))).toBe(false);
  });
});
