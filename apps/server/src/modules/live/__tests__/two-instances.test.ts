import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { eq } from 'drizzle-orm';
import { serve } from '@hono/node-server';
import { createApp } from '../../../app.js';
import { createDb, createPool, type Db } from '../../../lib/db.js';
import { emit } from '../../../lib/events.js';
import { createLogger } from '../../../lib/logger.js';
import { createTestDatabase } from '../../../lib/test-db.js';
import { tables } from '../../tables/schema.js';
import { tournaments } from '../../tournament/schema.js';
import { listTableIds } from '../service.js';
import { attachLiveHub, createLiveHub, type LiveHub } from '../hub.js';
import { createLiveListener, type LiveListener } from '../listener.js';

type Ctx = Awaited<ReturnType<typeof createTestDatabase>>;
let ctx: Ctx;
beforeAll(async () => {
  ctx = await createTestDatabase();
});
afterAll(async () => {
  await ctx.cleanup();
});

/** One complete app instance: its own database pool, LISTEN connection, hub and HTTP server. */
interface Instance {
  db: Db;
  server: Server;
  hub: LiveHub;
  listener: LiveListener;
  url: string;
  stopped: boolean;
  stop(): Promise<void>;
}
const instances: Instance[] = [];
const clients: WebSocket[] = [];
const quiet = createLogger(() => undefined);

async function startInstance(opts: { startListener?: boolean } = {}): Promise<Instance> {
  const pool = createPool(ctx.connectionString);
  const db = createDb(pool);
  const listener = createLiveListener({ connectionString: ctx.connectionString, baseDelayMs: 10, maxDelayMs: 40, logger: quiet });
  if (opts.startListener !== false) await listener.start();
  const hub = createLiveHub({ listener, logger: quiet, limits: { unknownRefreshMinMs: 0 }, tableIds: () => listTableIds(db) });
  const app = createApp({ db, logger: quiet });
  const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' }) as Server;
  attachLiveHub(server, hub);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const { port } = server.address() as AddressInfo;
  const inst: Instance = {
    db,
    server,
    hub,
    listener,
    url: `ws://127.0.0.1:${port}/ws`,
    stopped: false,
    async stop() {
      if (inst.stopped) return;
      inst.stopped = true;
      // the order index.ts uses at shutdown
      await hub.close();
      await listener.stop();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
      await pool.end();
    },
  };
  instances.push(inst);
  return inst;
}

afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  for (const i of instances.splice(0)) await i.stop();
});

interface Msg {
  type?: string;
  event?: { seq: number; table: string };
}
class Screen {
  messages: Msg[] = [];
  closeCode: number | null = null;
  constructor(readonly ws: WebSocket) {
    ws.addEventListener('message', (m) => this.messages.push(JSON.parse(String(m.data))));
    ws.addEventListener('close', (e) => {
      this.closeCode = e.code;
    });
    clients.push(ws);
  }
  static async connect(inst: Instance, table: string): Promise<Screen> {
    const ws = new WebSocket(inst.url);
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener('open', () => resolve());
      ws.addEventListener('error', () => reject(new Error('open failed')));
    });
    const s = new Screen(ws);
    ws.send(JSON.stringify({ action: 'subscribe', table }));
    await waitFor(() => s.messages.some((m) => m.type === 'subscribed'));
    return s;
  }
  seqs(): number[] {
    return this.messages.filter((m) => m.type === 'event').map((m) => m.event!.seq);
  }
}

async function waitFor(cond: () => boolean, ms = 8000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 5));
  }
}

async function makeTable(db: Db): Promise<string> {
  // one tournament per database (singleton row); every test adds its own table to it
  await db
    .insert(tournaments)
    .values({ id: 'current', name: 'Vianočný turnaj', date: '2026-12-29', venue: 'Bratislava', refereePinHash: 'hash' })
    .onConflictDoNothing();
  const [t] = await db.select({ id: tournaments.id }).from(tournaments);
  const id = `two_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  await db.insert(tables).values({ id, tournamentId: t!.id, label: '1', eventSeq: 0 });
  return id;
}

/** A write through one instance's own pool: bumps the table's seq and NOTIFYs in one transaction. */
async function write(inst: Instance, table: string): Promise<number> {
  const ev = await inst.db.transaction((tx) => emit(tx, table, { kind: 'refresh', what: 'queue' }));
  return ev.seq;
}

async function loadSeq(inst: Instance, table: string): Promise<number> {
  const [row] = await inst.db.select({ seq: tables.eventSeq }).from(tables).where(eq(tables.id, table));
  return row!.seq;
}

describe('LIV-009 AC1: two instances deliver every event to the screens of either', () => {
  it('LIV-009 AC1: a screen on each instance gets every event, also for a write made through the other one, in the same order', async () => {
    const a = await startInstance();
    const b = await startInstance();
    const table = await makeTable(a.db);
    const onA = await Screen.connect(a, table);
    const onB = await Screen.connect(b, table);

    const written: number[] = [];
    for (let i = 0; i < 10; i++) written.push(await write(i % 2 === 0 ? a : b, table));
    await waitFor(() => onA.seqs().length === 10 && onB.seqs().length === 10);

    expect(written).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(onA.seqs()).toEqual(written);
    expect(onB.seqs()).toEqual(written);
  });

  it('LIV-009 AC1: each instance holds its own sockets only and listens once per table', async () => {
    const a = await startInstance();
    const b = await startInstance();
    const table = await makeTable(a.db);
    await Screen.connect(a, table);
    await Screen.connect(a, table);
    await Screen.connect(b, table);
    expect(a.hub.stats()).toMatchObject({ connections: 2, tables: 1 });
    expect(b.hub.stats()).toMatchObject({ connections: 1, tables: 1 });
  });
});

describe('LIV-009 AC2: stopping one instance loses only its own connections', () => {
  it('LIV-009 AC2: the other instance keeps its sockets and keeps delivering', async () => {
    const a = await startInstance();
    const b = await startInstance();
    const table = await makeTable(a.db);
    const onA = await Screen.connect(a, table);
    const onB = await Screen.connect(b, table);
    await write(a, table);
    await waitFor(() => onA.seqs().length === 1 && onB.seqs().length === 1);

    await a.stop();
    await waitFor(() => onA.closeCode !== null);
    expect(onA.closeCode).toBe(1012);
    expect(onB.closeCode).toBeNull();
    expect(b.hub.stats().connections).toBe(1);

    await write(b, table);
    await waitFor(() => onB.seqs().length === 2);
    expect(onB.seqs()).toEqual([1, 2]);
  });

  it('LIV-009 AC2: the screen of a stopped instance reconnects to the other, subscribes first, then loads, and continues without a gap or a repeat', async () => {
    const a = await startInstance();
    const b = await startInstance();
    const table = await makeTable(a.db);
    const first = await Screen.connect(a, table);
    await write(a, table);
    await write(b, table);
    await waitFor(() => first.seqs().length === 2);
    expect(first.seqs().at(-1)).toBe(2); // what the screen shows

    await a.stop();
    await waitFor(() => first.closeCode === 1012);
    // events happen while the screen has no connection
    await write(b, table); // 3
    await write(b, table); // 4

    // reconnect to the other instance: subscribe first, then load the current state (LIV-005)
    const again = await Screen.connect(b, table);
    await write(b, table); // 5, after subscribing and before loading: covered by the load, and also an event
    const loaded = await loadSeq(b, table);
    await write(b, table); // 6, after the load: must arrive as an event
    await waitFor(() => again.seqs().includes(6));

    expect(loaded).toBeGreaterThanOrEqual(5);
    let state = loaded;
    for (const seq of again.seqs()) {
      if (seq <= state) continue; // already in the loaded state
      expect(seq).toBe(state + 1);
      state = seq;
    }
    expect(state).toBe(6);
  });

  it('LIV-009 AC2: a restarted instance takes new sockets and the stopped one left nothing behind', async () => {
    const a = await startInstance();
    const table = await makeTable(a.db);
    const old = await Screen.connect(a, table);
    await a.stop();
    await waitFor(() => old.closeCode === 1012);
    expect(a.hub.stats()).toMatchObject({ connections: 0, tables: 0 });

    const a2 = await startInstance();
    const fresh = await Screen.connect(a2, table);
    await write(a2, table);
    await waitFor(() => fresh.seqs().length === 1);
    expect(fresh.seqs()).toEqual([1]);
  });
});

describe('LIV-009 AC2: a screen that joins while an instance has no database connection yet', () => {
  it('LIV-009 AC2: it waits for subscribed, gets resync once the instance is connected, and then gets events written through the other instance', async () => {
    const a = await startInstance();
    const b = await startInstance({ startListener: false }); // just restarted: HTTP and sockets are up, the database connection is not
    const table = await makeTable(a.db);
    const ws = new WebSocket(b.url);
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener('open', () => resolve());
      ws.addEventListener('error', () => reject(new Error('open failed')));
    });
    const screen = new Screen(ws);
    ws.send(JSON.stringify({ action: 'subscribe', table }));
    await new Promise((r) => setTimeout(r, 150));
    expect(screen.messages).toEqual([]); // not subscribed, so it must not load yet

    await write(a, table); // happens while b is not listening: lost for b, covered by the screen's load
    await b.listener.start();
    await waitFor(() => screen.messages.some((m) => m.type === 'subscribed'));
    expect(screen.messages.some((m) => m.type === 'resync')).toBe(true);
    const loaded = await loadSeq(b, table);
    expect(loaded).toBe(1);

    await write(a, table);
    await waitFor(() => screen.seqs().includes(2));
    expect(screen.seqs()).toEqual([2]);
  });
});
