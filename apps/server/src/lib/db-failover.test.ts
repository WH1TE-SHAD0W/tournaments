import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import net from 'node:net';
import { Hono } from 'hono';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { z } from 'zod';
import { createApp } from '../app.js';
import { createLiveListener, LISTENER_MAX_DELAY_MS } from '../modules/live/listener.js';
import { publicRoute } from '../modules/public/respond.js';
import { hashPin, updateTournamentDetails } from '../modules/tournament/service.js';
import { createDb, createPool, DB_CONNECT_TIMEOUT_MS, DB_STATEMENT_TIMEOUT_MS } from './db.js';
import { classifyDbError, ERROR_CODES, isDbUnavailableError, registerErrorHandlers } from './errors.js';
import { createLogger } from './logger.js';
import { createTestDatabase } from './test-db.js';

type Ctx = Awaited<ReturnType<typeof createTestDatabase>>;
let ctx: Ctx;

beforeAll(async () => {
  ctx = await createTestDatabase();
  await updateTournamentDetails(ctx.db, { refereePinHash: await hashPin('1234'), pinVersion: 1 }, 'admin@example.test');
});
afterAll(async () => {
  await ctx.cleanup();
});

const quiet = createLogger(() => undefined);

/**
 * A TCP hop in front of the real Postgres, like HAProxy in front of the leader (PLT-015): `up` forwards,
 * `down` cuts every open connection and resets new ones, `silent` accepts and never answers.
 */
async function startHop(target: URL) {
  let mode: 'up' | 'down' | 'silent' = 'up';
  const open = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    open.add(socket);
    socket.on('close', () => open.delete(socket));
    socket.on('error', () => undefined);
    if (mode === 'down') {
      socket.destroy();
      return;
    }
    if (mode === 'silent') return;
    const upstream = net.connect(Number(target.port || 5432), target.hostname);
    open.add(upstream);
    upstream.on('close', () => {
      open.delete(upstream);
      socket.destroy();
    });
    upstream.on('error', () => undefined);
    socket.on('close', () => upstream.destroy());
    socket.pipe(upstream).pipe(socket);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as net.AddressInfo).port;
  const url = new URL(target.toString());
  url.hostname = '127.0.0.1';
  url.port = String(port);
  return {
    url: url.toString(),
    set(next: typeof mode) {
      mode = next;
      if (next !== 'up') for (const s of [...open]) s.destroy();
    },
    async close() {
      for (const s of [...open]) s.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

async function elapsed<T>(work: Promise<T>): Promise<{ ms: number; error: unknown }> {
  const started = Date.now();
  try {
    await work;
    return { ms: Date.now() - started, error: undefined };
  } catch (error) {
    return { ms: Date.now() - started, error };
  }
}

/** POST /api/referee/signin: a mutation whose first step writes the PIN attempt counter (PLT-004). */
function signin(app: ReturnType<typeof createApp>, requestId: string) {
  return app.request('/api/referee/signin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-request-id': requestId },
    body: JSON.stringify({ pin: '1234' }),
  });
}

describe('PLT-017: the server fails fast and recovers quickly when the database moves', () => {
  it('PLT-017 AC1: a connection attempt gives up after 2 s, and Postgres cancels a statement after 5 s', async () => {
    expect(DB_CONNECT_TIMEOUT_MS).toBe(2000);
    expect(DB_STATEMENT_TIMEOUT_MS).toBe(5000);

    const hop = await startHop(new URL(ctx.connectionString));
    const silentPool = createPool(hop.url, quiet);
    try {
      hop.set('silent');
      const connect = await elapsed(silentPool.query('SELECT 1'));
      expect(connect.error).toBeInstanceOf(Error);
      expect(connect.ms).toBeGreaterThanOrEqual(1900);
      expect(connect.ms).toBeLessThan(3500);
    } finally {
      await silentPool.end().catch(() => undefined);
      await hop.close();
    }

    const pool = createPool(ctx.connectionString, quiet);
    try {
      const statement = await elapsed(pool.query('SELECT pg_sleep(10)'));
      expect((statement.error as { code?: string }).code).toBe('57014');
      expect(statement.ms).toBeGreaterThanOrEqual(4900);
      expect(statement.ms).toBeLessThan(7000);
      // the connection stays usable after the cancel
      expect((await pool.query('SELECT 1 AS n')).rows).toEqual([{ n: 1 }]);
    } finally {
      await pool.end();
    }
  });

  it('PLT-017 AC2: an unreachable database answers a mutation 503 DB_UNAVAILABLE within the connect timeout, never 500 or prose', async () => {
    const hop = await startHop(new URL(ctx.connectionString));
    const pool = createPool(hop.url, quiet);
    const reported: unknown[] = [];
    const outages: unknown[] = [];
    const app = createApp({ db: createDb(pool), reportError: (err) => reported.push(err), reportOutage: (err) => outages.push(err) });
    try {
      expect((await signin(app, 'plt017-up')).status).toBe(200);

      hop.set('down');
      const refused = await signin(app, 'plt017-down');
      expect(refused.status).toBe(503);
      expect(await refused.json()).toEqual({ code: ERROR_CODES.DB_UNAVAILABLE });
      expect(refused.headers.get('retry-after')).toBe('1');

      hop.set('silent');
      const started = Date.now();
      const hung = await signin(app, 'plt017-silent');
      expect(Date.now() - started).toBeLessThan(3500);
      expect(hung.status).toBe(503);
      expect(await hung.json()).toEqual({ code: 'DB_UNAVAILABLE' });

      hop.set('up');
      expect((await signin(app, 'plt017-back')).status).toBe(200);
      expect(reported).toEqual([]);
      expect(outages.map(isDbUnavailableError)).toEqual([true, true]);
    } finally {
      await pool.end().catch(() => undefined);
      await hop.close();
    }
  });

  it('PLT-017 AC2 (Default): with the database away a public read answers 503 DB_UNAVAILABLE too, is logged by its code and reported as the outage', async () => {
    const hop = await startHop(new URL(ctx.connectionString));
    const pool = createPool(hop.url, quiet);
    const reported: unknown[] = [];
    const outages: unknown[] = [];
    const lines: string[] = [];
    const app = createApp({
      db: createDb(pool),
      reportError: (err) => reported.push(err),
      reportOutage: (err) => outages.push(err),
      logger: createLogger((line) => lines.push(line)),
    });
    try {
      expect((await app.request('/api/public/tournaments')).status).toBe(200);
      hop.set('down');
      for (const path of ['/api/player?token=test-token-not-real', '/api/public/tournaments', '/api/public/tables', '/api/public/t/abc/standings']) {
        lines.length = 0;
        outages.length = 0;
        const res = await app.request(path);
        expect(res.status, path).toBe(503);
        expect(await res.json()).toEqual({ code: 'DB_UNAVAILABLE' });
        expect(res.headers.get('retry-after')).toBe('1');
        expect(res.headers.get('cache-control')).toBe('no-store');
        expect(lines.filter((line) => line.includes('database not available for a request'))).toHaveLength(1);
        expect(lines.join()).not.toContain('test-token-not-real');
        expect(outages, path).toHaveLength(1);
      }
      expect(reported).toEqual([]);
    } finally {
      await pool.end().catch(() => undefined);
      await hop.close();
    }
  });

  it('PLT-017 AC2: a database that turned read-only (25006) answers a mutation 503 DB_UNAVAILABLE', async () => {
    const pool = createPool(ctx.connectionString, quiet);
    const app = createApp({ db: createDb(pool), reportError: () => undefined });
    const admin = new pg.Client({ connectionString: ctx.connectionString });
    await admin.connect();
    try {
      expect((await signin(app, 'plt017-rw')).status).toBe(200);
      // A standby refuses writes this way; the pool's connections are new ones after the leader moved.
      await admin.query(`ALTER DATABASE "${ctx.dbName}" SET default_transaction_read_only = on`);
      await pool.end();
      const readOnlyPool = createPool(ctx.connectionString, quiet);
      const readOnlyApp = createApp({ db: createDb(readOnlyPool), reportError: () => undefined });
      try {
        const res = await signin(readOnlyApp, 'plt017-ro');
        expect(res.status).toBe(503);
        expect(await res.json()).toEqual({ code: 'DB_UNAVAILABLE' });
      } finally {
        await readOnlyPool.end();
      }
    } finally {
      await admin.query(`ALTER DATABASE "${ctx.dbName}" RESET default_transaction_read_only`);
      await admin.end();
      await pool.end().catch(() => undefined);
    }
  });

  it('PLT-017 AC2: a backend terminated by the administrator (57P01) answers 503 DB_UNAVAILABLE through the Drizzle error', async () => {
    const pool = createPool(ctx.connectionString, quiet);
    const db = createDb(pool);
    const app = registerErrorHandlers(
      new Hono().post('/write', async (c) => {
        await db.execute(sql`SELECT pg_sleep(3) /* plt017-terminate */`);
        return c.json({ ok: true });
      }),
      { report: () => undefined },
    );
    const admin = new pg.Client({ connectionString: ctx.connectionString });
    await admin.connect();
    try {
      const pending = app.request('/write', { method: 'POST' });
      let terminated = 0;
      for (let i = 0; i < 100 && terminated === 0; i += 1) {
        await new Promise((r) => setTimeout(r, 20));
        const { rowCount } = await admin.query(
          `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
           WHERE datname = current_database() AND pid <> pg_backend_pid() AND query LIKE '%plt017-terminate%'
             AND query NOT LIKE '%pg_stat_activity%'`,
        );
        terminated = rowCount ?? 0;
      }
      expect(terminated).toBe(1);
      const res = await pending;
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ code: 'DB_UNAVAILABLE' });
    } finally {
      await admin.end();
      await pool.end();
    }
  });

  it('PLT-017 AC1: a full pool gives up waiting after the same 2 s and answers 503 SERVER_BUSY, not DB_UNAVAILABLE', async () => {
    const pool = createPool(ctx.connectionString, quiet);
    const app = createApp({ db: createDb(pool), reportError: () => undefined });
    const held: pg.PoolClient[] = [];
    try {
      // pg's default pool size is 10; every client is checked out and kept busy
      for (let i = 0; i < 10; i += 1) held.push(await pool.connect());
      const started = Date.now();
      const res = await signin(app, 'plt017-full');
      expect(Date.now() - started).toBeLessThan(3500);
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ code: ERROR_CODES.SERVER_BUSY });
    } finally {
      for (const client of held) client.release();
      await pool.end();
    }
  });

  it('PLT-017 AC1 (Default): a public read whose statement is cancelled (57014) answers 503 SERVER_BUSY and is reported as the outage', async () => {
    const reported: unknown[] = [];
    const outages: unknown[] = [];
    const db = createDb(ctx.pool);
    const app = registerErrorHandlers(
      new Hono().get('/slow', publicRoute(z.strictObject({}), async () => {
        await db.transaction(async (tx) => {
          await tx.execute(sql`set local statement_timeout = 50`);
          await tx.execute(sql`select pg_sleep(5)`);
        });
        return {};
      })),
      { report: (err) => reported.push(err), reportOutage: (err) => outages.push(err), logger: quiet },
    );
    const res = await app.request('/slow');
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ code: 'SERVER_BUSY' });
    expect(reported).toEqual([]);
    expect(outages).toHaveLength(1);
  });

  it('PLT-017 AC1: connections cut while transactions start are given back, and the server works again as soon as the database is back (#1553)', async () => {
    const hop = await startHop(new URL(ctx.connectionString));
    const pool = createPool(hop.url, quiet);
    const db = createDb(pool);
    const counts = () => ({ total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount });
    try {
      // Every connection of the pool is open and idle, as on a busy evening.
      await Promise.all(Array.from({ length: 10 }, () => db.execute(sql`select pg_sleep(0.1)`)));
      expect(counts()).toEqual({ total: 10, idle: 10, waiting: 0 });

      hop.set('down');
      const cut = await Promise.allSettled(Array.from({ length: 10 }, () => db.transaction((tx) => tx.execute(sql`select 1`))));
      expect(cut.map((result) => result.status)).toEqual(Array.from({ length: 10 }, () => 'rejected'));
      for (const result of cut) expect(isDbUnavailableError((result as PromiseRejectedResult).reason)).toBe(true);
      expect(counts()).toEqual({ total: 0, idle: 0, waiting: 0 });

      hop.set('up');
      const back = await elapsed(db.execute(sql`select 1`));
      expect(back.error).toBeUndefined();
      expect(back.ms).toBeLessThan(1000);
      const ten = await Promise.all(Array.from({ length: 10 }, () => db.transaction((tx) => tx.execute<{ n: number }>(sql`select 1 as n`))));
      expect(ten.map((result) => result.rows)).toEqual(Array.from({ length: 10 }, () => [{ n: 1 }]));
    } finally {
      await pool.end();
      await hop.close();
    }
  });

  it('PLT-017 AC1: a connection cut inside a transaction is closed, and a transaction that commits or is refused keeps its connection (#1553)', async () => {
    const pool = createPool(ctx.connectionString, quiet);
    const db = createDb(pool);
    const pid = async (tx: { execute: typeof db.execute }) => (await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`)).rows[0]!.pid;
    try {
      await db.execute(sql`create table if not exists tx_check (n int primary key deferrable initially deferred)`);
      const first = await db.transaction(async (tx) => {
        await tx.execute(sql`insert into tx_check values (1)`);
        return pid(tx);
      });

      // Refused by the work itself: rolled back, the same error, the same connection.
      const refusal = new Error('refused');
      await expect(
        db.transaction(async (tx) => {
          await tx.execute(sql`insert into tx_check values (2)`);
          throw refusal;
        }),
      ).rejects.toBe(refusal);
      expect((await db.execute(sql`select n from tx_check`)).rows).toEqual([{ n: 1 }]);
      expect(await db.transaction(pid, { isolationLevel: 'serializable' })).toBe(first);
      expect(
        await db.transaction(async (tx) => (await tx.execute(sql`show transaction_isolation`)).rows[0], { isolationLevel: 'serializable' }),
      ).toEqual({ transaction_isolation: 'serializable' });

      // Refused by `commit`: rolled back too, and nothing is kept.
      await expect(db.transaction((tx) => tx.execute(sql`insert into tx_check values (1)`))).rejects.toThrow();
      expect((await db.execute(sql`select n from tx_check`)).rows).toEqual([{ n: 1 }]);

      // `begin` itself fails while the connection is alive: its state is unknown, so it is closed, not given back.
      await expect(db.transaction(async () => 1, { isolationLevel: 'bogus' as never })).rejects.toThrow();
      expect(pool.totalCount).toBe(0);

      // Cut in the middle: the connection does not go back to the pool.
      await expect(
        db.transaction(async (tx) => {
          const cut = await pid(tx);
          await ctx.db.execute(sql`select pg_terminate_backend(${cut})`);
          await tx.execute(sql`select 1`);
        }),
      ).rejects.toThrow();
      expect(pool.idleCount).toBe(pool.totalCount);
      expect(await db.transaction(async (tx) => (await tx.execute(sql`select 1 as n`)).rows)).toEqual([{ n: 1 }]);
    } finally {
      await pool.end();
    }
  });

  it('PLT-017 AC2: SQLSTATE class 08, 57P01, 57P02, 57P03, 53300 and 25006 are DB_UNAVAILABLE; other database errors are not', () => {
    for (const code of ['08000', '08001', '08003', '08006', '08P01', '57P01', '57P02', '57P03', '53300', '25006', 'ECONNREFUSED']) {
      expect(isDbUnavailableError(Object.assign(new Error('x'), { code })), code).toBe(true);
      expect(isDbUnavailableError(new Error('wrapped', { cause: Object.assign(new Error('x'), { code }) })), code).toBe(true);
    }
    for (const code of ['23505', '40001', '55P03', '57014', '42601', '25P02']) {
      expect(isDbUnavailableError(Object.assign(new Error('x'), { code })), code).toBe(false);
    }
    // a statement that ran past statement_timeout is retryable, but the database did not move
    expect(classifyDbError(Object.assign(new Error('x'), { code: '57014' }))).toEqual({ kind: 'busy', code: '57014' });
    expect(classifyDbError(Object.assign(new Error('x'), { code: '23505' }))).toBeUndefined();
    expect(isDbUnavailableError(new Error('Connection terminated unexpectedly'))).toBe(true);
    expect(isDbUnavailableError(new Error('Connection terminated due to connection timeout'))).toBe(true);
    expect(isDbUnavailableError(new Error('something else'))).toBe(false);
    expect(isDbUnavailableError(null)).toBe(false);
  });

  it('PLT-017 AC2: a mutation that hits 57P02 or 53300 answers 503 DB_UNAVAILABLE with Retry-After 1, never 500', async () => {
    for (const code of ['57P02', '53300']) {
      const failing = registerErrorHandlers(
        new Hono().post('/write', () => {
          throw new Error('Failed query', { cause: Object.assign(new Error('db'), { code }) });
        }),
        { report: () => undefined },
      );
      const res = await failing.request('/write', { method: 'POST' });
      expect(res.status, code).toBe(503);
      expect(res.headers.get('retry-after'), code).toBe('1');
      expect(await res.json(), code).toEqual({ code: 'DB_UNAVAILABLE' });
    }
    expect(ERROR_CODES.DB_UNAVAILABLE).toBe('DB_UNAVAILABLE');
  });

  it('PLT-017 AC3: the live listener reconnects within 2 s of the database taking connections again, and screens resync (LIV-003)', async () => {
    expect(LISTENER_MAX_DELAY_MS).toBe(2000);
    const hop = await startHop(new URL(ctx.connectionString));
    // the server's defaults: no delay options passed, as in index.ts
    const listener = createLiveListener({ connectionString: hop.url, logger: quiet });
    let resyncs = 0;
    listener.onReconnect(() => {
      resyncs += 1;
    });
    try {
      await listener.start();
      await listener.whenConnected();

      // Down long enough that an uncapped (or the old 10 s) backoff would wait far longer than 2 s.
      hop.set('down');
      await new Promise((r) => setTimeout(r, 9000));
      expect(listener.getState().status).toBe('reconnecting');
      expect(listener.getState().attempts).toBeGreaterThanOrEqual(5);

      const back = Date.now();
      hop.set('up');
      await listener.whenConnected();
      expect(Date.now() - back).toBeLessThan(LISTENER_MAX_DELAY_MS + 1000);
      expect(resyncs).toBe(1);
    } finally {
      await listener.stop();
      await hop.close();
    }
  });
});
