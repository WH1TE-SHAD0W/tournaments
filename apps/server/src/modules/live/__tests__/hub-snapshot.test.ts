import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { serve } from '@hono/node-server';
import { createApp } from '../../../app.js';
import { createDb, createPool, type Db } from '../../../lib/db.js';
import { createLogger } from '../../../lib/logger.js';
import { createTestDatabase } from '../../../lib/test-db.js';
import { tables } from '../../tables/schema.js';
import { tournaments } from '../../tournament/schema.js';
import { divisions } from '../../divisions/schema.js';
import { players } from '../../registration/schema.js';
import { matches } from '../../scoring/schema.js';
import { liveMatchStates } from '../../scoring/live-schema.js';
import { applyTap } from '../../scoring/tap.js';
import { listTableIds } from '../service.js';
import { attachLiveHub, createLiveHub, type LiveHub } from '../hub.js';
import { createLiveListener, type LiveListener } from '../listener.js';
import type { PublicTableSnapshot } from '../snapshot-schema.js';

// The hub and the snapshot route together (LIV-005 with LIV-004): a screen that connects while points
// are scored, loads the snapshot and then applies the events it receives must end with the right state.

type Ctx = Awaited<ReturnType<typeof createTestDatabase>>;
let ctx: Ctx;
beforeAll(async () => {
  ctx = await createTestDatabase();
});
afterAll(async () => {
  await ctx.cleanup();
});

const quiet = createLogger(() => undefined);
const clients: WebSocket[] = [];
const stops: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  for (const stop of stops.splice(0).reverse()) await stop();
});

interface Instance {
  db: Db;
  url: string;
  port: number;
  hub: LiveHub;
}

/** One complete app instance: pool, LISTEN connection, hub and the app's own routes on one HTTP server. */
async function startInstance(): Promise<Instance> {
  const pool = createPool(ctx.connectionString);
  const db = createDb(pool);
  const listener: LiveListener = createLiveListener({ connectionString: ctx.connectionString, baseDelayMs: 10, maxDelayMs: 40, logger: quiet });
  await listener.start();
  const hub = createLiveHub({ listener, logger: quiet, limits: { unknownRefreshMinMs: 0 }, tableIds: () => listTableIds(db) });
  const app = createApp({ db, logger: quiet, listener, staticDir: '__no_static__' });
  const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' }) as Server;
  attachLiveHub(server, hub);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const { port } = server.address() as AddressInfo;
  stops.push(async () => {
    await hub.close();
    await listener.stop();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
    await pool.end();
  });
  return { db, url: `ws://127.0.0.1:${port}/ws`, port, hub };
}

interface Msg {
  type?: string;
  table?: string;
  event?: { seq: number; table: string; points?: [number, number]; setIndex?: number; server?: 'A' | 'B' };
}

class Screen {
  messages: Msg[] = [];
  constructor(readonly ws: WebSocket) {
    ws.addEventListener('message', (m) => this.messages.push(JSON.parse(String(m.data))));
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
    await waitFor(() => s.messages.some((m) => m.type === 'subscribed' && m.table === table));
    return s;
  }
  events(): Array<NonNullable<Msg['event']>> {
    return this.messages.filter((m) => m.type === 'event').map((m) => m.event!);
  }
}

async function waitFor(cond: () => boolean, ms = 8000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 5));
  }
}

/** A table with one match in play; the tournament row is created once per database (a singleton). */
async function makeLiveTable(db: Db): Promise<{ table: string; match: string }> {
  await db
    .insert(tournaments)
    .values({ id: 'current', name: 'Vianočný turnaj', date: '2026-12-29', venue: 'Bratislava', refereePinHash: 'hash' })
    .onConflictDoNothing();
  const [t] = await db.select({ id: tournaments.id }).from(tournaments);
  const suffix = randomUUID().slice(0, 8);
  const table = `snap_${suffix}`;
  const division = randomUUID();
  const playerA = randomUUID();
  const playerB = randomUUID();
  const match = randomUUID();
  await db.insert(tables).values({ id: table, tournamentId: t!.id, label: '1', eventSeq: 0 });
  await db.insert(divisions).values({ id: division, tournamentId: t!.id, name: 'Muži' });
  await db.insert(players).values([
    { tournamentId: 'current', id: playerA, name: 'Jozef Horváth', age: 37, sex: 'M', phone: '+421900000001', email: 'a@example.test', personalTokenHash: 'token-hash-a' },
    { tournamentId: 'current', id: playerB, name: 'Mária Nováková', age: 41, sex: 'F', phone: '+421900000002', email: 'b@example.test', personalTokenHash: 'token-hash-b' },
  ]);
  await db.insert(matches).values({
    id: match, divisionId: division, round: 1, playerAId: playerA, playerBId: playerB, tableId: table,
    queuePosition: 1, status: 'in_play', bestOf: 3, lockDeviceId: DEVICE, lockExpiry: new Date(Date.now() + 60_000),
  });
  await db.insert(liveMatchStates).values({ matchId: match, currentSet: 1, pointsA: 0, pointsB: 0, firstServer: 'A' });
  return { table, match };
}

const DEVICE = 'device-test-1';

/** A point for player A through the real tap path (`applyTap`): live state, sequence and score event in one transaction. */
async function point(db: Db, match: string, seq: number): Promise<void> {
  await applyTap(db, match, { version: 1, seq, player: 'A', deviceId: DEVICE });
}

async function tableSeq(db: Db, table: string): Promise<number> {
  const [row] = await db.select({ seq: tables.eventSeq }).from(tables).where(eq(tables.id, table));
  return row!.seq;
}

describe('LIV-005 AC1: a screen that connects while points are scored ends with the right state', () => {
  it('LIV-005 AC1: the snapshot and the events it applies agree with the database, with no gap and no repeat', async () => {
    const inst = await startInstance();
    const { table, match } = await makeLiveTable(inst.db);
    // three points before the screen comes, then more while it connects, subscribes and loads
    for (let i = 1; i <= 3; i++) await point(inst.db, match, i);

    const scoring = (async () => {
      for (let i = 4; i <= 9; i++) {
        await point(inst.db, match, i);
        await new Promise((r) => setTimeout(r, 2));
      }
    })();
    const screen = await Screen.connect(inst, table);
    const response = await fetch(`http://127.0.0.1:${inst.port}/api/public/tables/${table}`);
    expect(response.status).toBe(200);
    const snapshot = (await response.json()) as PublicTableSnapshot;
    await scoring;

    const finalSeq = await tableSeq(inst.db, table);
    await waitFor(() => screen.events().some((e) => e.seq === finalSeq));

    // the snapshot is never older than the points before the screen came, and never newer than the table
    expect(snapshot.seq).toBeGreaterThanOrEqual(3);
    expect(snapshot.seq).toBeLessThanOrEqual(finalSeq);
    expect(snapshot.current?.points).toEqual([snapshot.seq, 0]);

    // the event that carries the snapshot's sequence number (when the screen had it) shows the same state as the snapshot
    const atSnapshot = screen.events().find((e) => e.seq === snapshot.seq);
    if (atSnapshot) {
      expect(atSnapshot.points).toEqual(snapshot.current?.points);
      expect(atSnapshot.setIndex).toBe(snapshot.current?.setIndex);
      expect(atSnapshot.server).toBe(snapshot.current?.server);
    }
    expect(snapshot.current?.setIndex).toBe(0); // set 1 is index 0, as the tap path stores it

    // the screen applies only what is newer than its snapshot, in order, and nothing is missing
    let seq = snapshot.seq;
    let points: number[] = snapshot.current?.points ?? [];
    for (const e of screen.events()) {
      if (e.seq <= seq) continue;
      expect(e.seq).toBe(seq + 1);
      seq = e.seq;
      points = e.points ?? points;
    }
    expect(seq).toBe(finalSeq);
    expect(points).toEqual([9, 0]);
  });
});
