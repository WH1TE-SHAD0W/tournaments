import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createServer, type Server } from 'node:http';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../app.js';
import { createDb, createPool, type Db } from '../../../lib/db.js';
import { createLogger } from '../../../lib/logger.js';
import { createTestDatabase } from '../../../lib/test-db.js';
import { confirmRefreshment, undoRefreshment } from '../../buffet/service.js';
import { players } from '../../registration/schema.js';
import { hashPersonalToken } from '../../registration/service.js';
import { tournaments } from '../../tournament/schema.js';
import { hashPin } from '../../tournament/service.js';
import { attachLiveHub, createLiveHub } from '../hub.js';
import { createLiveListener } from '../listener.js';
import { findLivePlayer, listTableIds } from '../service.js';

// LIV-011 (#1457): the player's own page learns of its servings over the socket, with a real Postgres, LISTEN
// connection and hub. Synthetic names only (docs/05-slovak.md); every token is an obvious placeholder.

type Ctx = Awaited<ReturnType<typeof createTestDatabase>>;
const BUFFET_PIN = '48203917';
let ctx: Ctx;
let db: Db;
let url: string;
let listener: ReturnType<typeof createLiveListener>;
const logged: string[] = [];
const stops: Array<() => Promise<void>> = [];
const sockets: WebSocket[] = [];

beforeAll(async () => {
  ctx = await createTestDatabase();
  const pool = createPool(ctx.connectionString);
  db = createDb(pool);
  for (const id of ['current', 'other']) {
    await db.insert(tournaments).values({ id, name: 'Vianočný turnaj', date: '2026-12-29', venue: 'Bratislava', refereePinHash: 'hash' });
  }
  await db.update(tournaments).set({ buffetPinHash: await hashPin(BUFFET_PIN) });
  ({ url, listener } = await startInstance());
  stops.push(() => pool.end());
});

/** One server instance: its own LISTEN connection, hub and http server (LIV-009). */
async function startInstance(): Promise<{ url: string; listener: ReturnType<typeof createLiveListener> }> {
  const logger = createLogger((entry) => void logged.push(JSON.stringify(entry)));
  const listener = createLiveListener({ connectionString: ctx.connectionString, baseDelayMs: 10, maxDelayMs: 40, logger });
  await listener.start();
  const hub = createLiveHub({
    listener,
    logger,
    tableIds: () => listTableIds(db),
    findPlayer: (token, tournamentId) => findLivePlayer(db, token, tournamentId),
  });
  const server = createServer() as Server;
  attachLiveHub(server, hub);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  stops.push(async () => {
    await hub.close();
    await listener.stop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return { url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}/ws`, listener };
}

afterEach(() => {
  for (const ws of sockets.splice(0)) ws.close();
});

afterAll(async () => {
  for (const stop of stops.splice(0).reverse()) await stop();
  await ctx.cleanup();
});

type Frame = { type?: string; code?: string; tournament?: string; latestServingAt?: string | null; player?: unknown };

class Page {
  frames: Frame[] = [];
  raw: string[] = [];
  constructor(readonly ws: WebSocket) {
    ws.addEventListener('message', (m) => {
      this.raw.push(String(m.data));
      this.frames.push(JSON.parse(String(m.data)) as Frame);
    });
  }
  static async open(query = '?tournament=current', base = url): Promise<Page> {
    const ws = new WebSocket(`${base}${query}`);
    sockets.push(ws);
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener('open', () => resolve());
      ws.addEventListener('error', () => reject(new Error('open failed')));
    });
    return new Page(ws);
  }
  send(message: unknown): void {
    this.ws.send(JSON.stringify(message));
  }
  async follow(token: string): Promise<Frame> {
    const before = this.frames.length;
    this.send({ type: 'subscribe-player', token });
    await waitFor(() => this.frames.length > before);
    return this.frames[before]!;
  }
  servings(): Frame[] {
    return this.frames.filter((f) => f.type === 'serving');
  }
}

async function waitFor(cond: () => boolean, ms = 8000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 5));
  }
}

/** Waits long enough for an event that should not come to have arrived if it were sent. */
const quietly = () => new Promise((r) => setTimeout(r, 300));

async function addPlayer(name: string, tournamentId = 'current', status: 'active' | 'withdrawn' = 'active') {
  const token = `example-not-a-secret-${randomUUID()}`;
  const [row] = await db
    .insert(players)
    .values({ tournamentId, name, age: 31, sex: 'F', personalTokenHash: hashPersonalToken(token), status })
    .returning({ id: players.id });
  return { id: row!.id, token };
}

describe('LIV-011: the player page learns of its own servings at once', () => {
  it('LIV-011 AC2: a valid token is answered subscribed-player; the frame carries no token and no player id', async () => {
    const player = await addPlayer('Mária Kováčová');
    const page = await Page.open();
    expect(await page.follow(player.token)).toEqual({ type: 'subscribed-player' });
    expect(page.raw.join('')).not.toContain(player.token);
    expect(page.raw.join('')).not.toContain(player.id);
  });

  it('LIV-011 AC2: an unknown token, another tournament’s, a withdrawn player’s, and a socket without a tournament get INVALID_PLAYER with no detail', async () => {
    const elsewhere = await addPlayer('Lucia Sokolová', 'other');
    const withdrawn = await addPlayer('Zuzana Bieliková', 'current', 'withdrawn');
    for (const [query, token] of [
      ['?tournament=current', 'example-not-a-secret-unknown'],
      ['?tournament=current', elsewhere.token],
      ['?tournament=current', withdrawn.token],
      ['', (await addPlayer('Jozef Hruška')).token],
    ] as const) {
      const page = await Page.open(query);
      expect(await page.follow(token)).toEqual({ type: 'error', code: 'INVALID_PLAYER' });
    }
  });

  it('LIV-011 AC2: INVALID_PLAYER counts as a bad message: five close the socket with 1008', async () => {
    const page = await Page.open();
    const closed = new Promise<number>((resolve) => page.ws.addEventListener('close', (e) => resolve(e.code)));
    for (let i = 0; i < 5; i += 1) page.send({ type: 'subscribe-player', token: `example-not-a-secret-wrong-${i}` });
    expect(await closed).toBe(1008);
  });

  it('LIV-011 AC1, AC3: a confirm sends one serving event, only to the socket of that player; another player’s socket and a table socket get nothing', async () => {
    const served = await addPlayer('Peter Novák');
    const other = await addPlayer('Katarína Mlynárová');
    const mine = await Page.open();
    const theirs = await Page.open();
    const tables = await Page.open();
    await mine.follow(served.token);
    await theirs.follow(other.token);

    const player = await db.transaction((tx) => confirmRefreshment(tx as unknown as Db, 'current', served.id, 'buffet: Zuzana Bieliková'));
    await waitFor(() => mine.servings().length === 1);
    expect(mine.servings()).toEqual([{ type: 'serving', tournament: 'current', latestServingAt: player.receivedAt }]);
    await quietly();
    expect(mine.servings()).toHaveLength(1);
    expect(theirs.servings()).toEqual([]);
    expect(tables.frames).toEqual([]);
    expect(mine.raw.join('')).not.toContain(served.id);
  });

  it('LIV-011 AC1: a confirm that rolls back sends nothing', async () => {
    const served = await addPlayer('Martin Tomčík');
    const page = await Page.open();
    await page.follow(served.token);
    await expect(
      db.transaction(async (tx) => {
        await confirmRefreshment(tx as unknown as Db, 'current', served.id, 'buffet: Zuzana Bieliková');
        throw new Error('rolled back on purpose');
      }),
    ).rejects.toThrow('rolled back on purpose');
    await quietly();
    expect(page.servings()).toEqual([]);
  });

  it('LIV-011 AC1, AC3: an undo sends the latest serving that remains, then null', async () => {
    const served = await addPlayer('Ján Vlček');
    const page = await Page.open();
    await page.follow(served.token);
    const first = await db.transaction((tx) => confirmRefreshment(tx as unknown as Db, 'current', served.id, 'buffet: Zuzana Bieliková'));
    await new Promise((r) => setTimeout(r, 5));
    await db.transaction((tx) => confirmRefreshment(tx as unknown as Db, 'current', served.id, 'buffet: Zuzana Bieliková'));
    await waitFor(() => page.servings().length === 2);
    await db.transaction((tx) => undoRefreshment(tx as unknown as Db, 'current', served.id, 'buffet: Zuzana Bieliková'));
    await waitFor(() => page.servings().length === 3);
    expect(page.servings()[2]!.latestServingAt).toBe(first.receivedAt);
    await db.transaction((tx) => undoRefreshment(tx as unknown as Db, 'current', served.id, 'buffet: Zuzana Bieliková'));
    await waitFor(() => page.servings().length === 4);
    expect(page.servings()[3]!.latestServingAt).toBeNull();
  });

  it('LIV-011 AC2: a second subscribe-player replaces the first: only the new player’s servings arrive', async () => {
    const first = await addPlayer('Jozef Hruška');
    const second = await addPlayer('Lucia Sokolová');
    const page = await Page.open();
    await page.follow(first.token);
    await page.follow(second.token);
    await db.transaction((tx) => confirmRefreshment(tx as unknown as Db, 'current', first.id, 'buffet: Zuzana Bieliková'));
    await quietly();
    expect(page.servings()).toEqual([]);
    await db.transaction((tx) => confirmRefreshment(tx as unknown as Db, 'current', second.id, 'buffet: Zuzana Bieliková'));
    await waitFor(() => page.servings().length === 1);
  });

  it('LIV-011 AC5: the event arrives well within 1 s of the confirm', async () => {
    const served = await addPlayer('Peter Novák');
    const page = await Page.open();
    await page.follow(served.token);
    const start = Date.now();
    await db.transaction((tx) => confirmRefreshment(tx as unknown as Db, 'current', served.id, 'buffet: Zuzana Bieliková'));
    await waitFor(() => page.servings().length === 1, 1000);
    expect(Date.now() - start).toBeLessThan(1000);
  });

  it('LIV-011 AC2: the logs hold no token, no player id and no name', async () => {
    const served = await addPlayer('Katarína Mlynárová');
    const page = await Page.open();
    await page.follow(served.token);
    page.send({ type: 'subscribe-player', token: 'example-not-a-secret-logged' });
    await db.transaction((tx) => confirmRefreshment(tx as unknown as Db, 'current', served.id, 'buffet: Zuzana Bieliková'));
    await quietly();
    const all = logged.join('\n');
    for (const secret of [served.token, served.id, 'Mlynárová', 'example-not-a-secret-logged']) expect(all).not.toContain(secret);
  });

  it('LIV-011 AC1: a repeat of a confirm\u2019s or an undo\u2019s request id answers the first result and sends no second event', async () => {
    const app = createApp({ db, staticDir: '/nonexistent-static-dir', logger: createLogger(() => undefined) });
    const device = { 'x-device-id': 'e2e-buffet-device-01' };
    const signin = await app.request('/api/buffet/t/current/signin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '192.168.61.12', ...device },
      body: JSON.stringify({ pin: BUFFET_PIN, name: 'Zuzana Bieliková' }),
    });
    expect(signin.status).toBe(200);
    const cookie = signin.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    const p = await addPlayer('Ján Vlček');
    const page = await Page.open();
    await page.follow(p.token);
    const call = (method: 'POST' | 'DELETE', requestId: string) =>
      app.request(`/api/buffet/t/current/players/${p.id}`, { method, headers: { Cookie: cookie, 'x-request-id': requestId, ...device } });

    const confirmId = randomUUID();
    expect((await call('POST', confirmId)).status).toBe(200);
    await waitFor(() => page.servings().length === 1);
    expect((await call('POST', confirmId)).status).toBe(200);
    const undoId = randomUUID();
    expect((await call('DELETE', undoId)).status).toBe(200);
    await waitFor(() => page.servings().length === 2);
    expect((await call('DELETE', undoId)).status).toBe(200);
    await quietly();
    expect(page.servings().map((f) => f.latestServingAt === null)).toEqual([false, true]);
  });

  it('LIV-011 AC6: the buffet channel is listened on only while a socket follows a player of that tournament', async () => {
    const channels = () => listener.getState().channels;
    // the earlier tests' sockets close after them; with no table followed, nothing is listened on then
    await waitFor(() => channels() === 0);
    const quiet = 0;
    const a = await addPlayer('Katarína Mlynárová');
    const b = await addPlayer('Peter Novák');
    const first = await Page.open();
    const second = await Page.open();
    expect(channels()).toBe(quiet);
    expect((await first.follow(a.token)).type).toBe('subscribed-player');
    expect((await second.follow(b.token)).type).toBe('subscribed-player');
    expect(channels()).toBe(quiet + 1);
    // a refused token drops the player the socket followed; the channel stays for the other socket
    expect((await first.follow('example-not-a-secret-unknown')).code).toBe('INVALID_PLAYER');
    expect(channels()).toBe(quiet + 1);
    second.ws.close();
    await waitFor(() => channels() === quiet);
    // and it comes back for the next follower
    expect((await first.follow(a.token)).type).toBe('subscribed-player');
    expect(channels()).toBe(quiet + 1);
    await db.transaction((tx) => confirmRefreshment(tx as unknown as Db, 'current', a.id, 'buffet: Zuzana Bieliková'));
    await waitFor(() => first.servings().length === 1);
  });

  it('LIV-011 AC6: two server instances both deliver the serving to their own player sockets (LIV-009)', async () => {
    const other = await startInstance();
    const p = await addPlayer('Martin Tomčík');
    const here = await Page.open();
    const there = await Page.open('?tournament=current', other.url);
    expect((await here.follow(p.token)).type).toBe('subscribed-player');
    expect((await there.follow(p.token)).type).toBe('subscribed-player');
    await db.transaction((tx) => confirmRefreshment(tx as unknown as Db, 'current', p.id, 'buffet: Zuzana Bieliková'));
    await waitFor(() => here.servings().length === 1 && there.servings().length === 1);
  });
});
