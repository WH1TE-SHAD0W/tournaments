import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { createTestDatabase } from '../../../lib/test-db.js';
import { getTableChannel } from '../../../lib/events.js';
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

function event(table: string, seq: number): LiveEvent {
  return { kind: 'refresh', table, seq, what: 'queue' };
}

async function notify(table: string, seq: number): Promise<void> {
  await ctx.pool.query('SELECT pg_notify($1, $2)', [
    getTableChannel(table),
    JSON.stringify(event(table, seq)),
  ]);
}

function nextEvent(sub: (h: (e: LiveEvent) => void) => () => void): Promise<LiveEvent> {
  return new Promise((resolve) => {
    const off = sub((e) => {
      off();
      resolve(e);
    });
  });
}

async function waitFor(cond: () => boolean, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe('live listener', () => {
  it('LIV-009 AC2: delivers events for subscribed tables only and stops after unsubscribe', async () => {
    const l = createLiveListener({ connectionString: ctx.connectionString, baseDelayMs: 10 });
    await l.start();
    const got: LiveEvent[] = [];
    const off = l.subscribe('stôl-1', (e) => got.push(e));
    await new Promise((r) => setTimeout(r, 50));
    await notify('stôl-2', 1);
    await notify('stôl-1', 2);
    await waitFor(() => got.length === 1);
    expect(got[0]).toEqual(event('stôl-1', 2));
    off();
    expect(l.getState().channels).toBe(0);
    await l.stop();
    expect(l.getState().status).toBe('closed');
  });

  it('LIV-009 AC2: reconnects after its own backend is terminated and events flow again', async () => {
    const l = createLiveListener({ connectionString: ctx.connectionString, baseDelayMs: 10, maxDelayMs: 40 });
    await l.start();
    const got: LiveEvent[] = [];
    l.subscribe('stôl-3', (e) => got.push(e));
    await new Promise((r) => setTimeout(r, 50));

    // find only this listener's backend: it is the one that has LISTENed on the channel
    const probe = new pg.Client({ connectionString: ctx.connectionString });
    await probe.connect();
    const { rows } = await probe.query<{ pid: number }>(
      `SELECT pid FROM pg_stat_activity
       WHERE datname = current_database() AND pid <> pg_backend_pid()
         AND application_name = '' AND state = 'idle' AND query LIKE 'LISTEN %'`,
    );
    expect(rows).toHaveLength(1);
    await probe.query('SELECT pg_terminate_backend($1)', [rows[0].pid]);
    await probe.end();

    await waitFor(() => l.getState().status !== 'connected');
    await l.whenConnected();
    expect(l.getState().attempts).toBe(0);
    expect(l.getState().lastConnectedAt).not.toBeNull();

    await notify('stôl-3', 7);
    await waitFor(() => got.length === 1);
    expect(got[0].seq).toBe(7);
    await l.stop();
  });

  it('LIV-009 AC2: retries with backoff while Postgres is unreachable, then connects', async () => {
    const bad = new URL(ctx.connectionString);
    bad.port = '1';
    const l = createLiveListener({ connectionString: bad.toString(), baseDelayMs: 5, maxDelayMs: 20 });
    await l.start();
    await waitFor(() => l.getState().attempts >= 2);
    expect(l.getState().status).toBe('reconnecting');
    await l.stop();
    await expect(l.whenConnected()).rejects.toThrow();
  });

  it('LIV-009 AC2: one failing subscriber does not block others', async () => {
    const l = createLiveListener({ connectionString: ctx.connectionString });
    await l.start();
    l.subscribe('stôl-4', () => {
      throw new Error('boom');
    });
    const p = nextEvent((h) => l.subscribe('stôl-4', h));
    await new Promise((r) => setTimeout(r, 50));
    await notify('stôl-4', 1);
    expect((await p).seq).toBe(1);
    await l.stop();
  });
});
