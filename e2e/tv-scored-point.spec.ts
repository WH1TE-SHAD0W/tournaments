import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer as createNetServer } from 'node:net';
import { resolve } from 'node:path';
import { expect, test, type APIRequestContext } from '@playwright/test';

// #366: a point tapped through the referee API reaches the TV card within 2 seconds (DSH-007 AC1, AC2; LIV-001 AC1).
// TV project only (1920x1080, WebKit). Nothing is faked: the spec starts the real server (Hono, the live hub on /ws)
// against a fresh, migrated Postgres database of its own (`createTestDatabase`, PLT-009), and a Vite dev server whose
// /api and /ws proxy points at that server (factory lesson #733). The seed is synthetic (docs/05-slovak.md); the PIN,
// the admin password and the signing secrets are made here for this run only and never printed.

const ROOT = resolve(__dirname, '..');
const PIN = String(100000 + (randomBytes(3).readUIntBE(0, 3) % 900000));
const ADMIN_EMAIL = 'spravca-e2e@example.test';
const ADMIN_PASSWORD = randomBytes(18).toString('hex');
const REFEREE = 'Dušan Hudák';
const DEVICE = 'e2e-tv-referee';
const DIVISION = 'e2e-muzi';
const TABLE = 'e2e-tbl-1';
const NAMES = ['Jozef Horváth', 'Peter Novák', 'Martin Tóth', 'Ján Varga'];

/** The part of Vite's API this spec uses (Vite is a dependency of apps/web, not of e2e/). */
interface ViteModule {
  createServer: (config: Record<string, unknown>) => Promise<{ listen: () => Promise<unknown>; close: () => Promise<void> }>;
}

interface Stack {
  web: string;
  api: string;
  stop: () => Promise<void>;
}

async function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const probe = createNetServer();
    probe.once('error', fail);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      probe.close(() => (typeof address === 'object' && address ? done(address.port) : fail(new Error('no port'))));
    });
  });
}

async function waitFor(url: string, child: ChildProcess, what: string): Promise<void> {
  const until = Date.now() + 90_000;
  while (Date.now() < until) {
    if (child.exitCode !== null) throw new Error(`${what} stopped (exit ${child.exitCode})`);
    try {
      const res = await fetch(url);
      if (res.status < 500) return;
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`${what} did not answer in time`);
}

function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return Promise.resolve();
  return new Promise((done) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      done();
    }, 5000);
    child.once('exit', () => {
      clearTimeout(timer);
      done();
    });
    child.kill('SIGTERM');
  });
}

/**
 * The database runs in a child process under tsx, because the server's sources are ES modules and this file is not: it
 * makes a fresh migrated database with the repository's own `createTestDatabase` (PLT-009), inserts the seed, prints
 * the connection string on one line and, when its stdin closes, removes that database with the same helper.
 */
const DATABASE_SCRIPT = `
import { createTestDatabase } from './src/lib/test-db.js';
import { hashPin } from './src/modules/tournament/service.js';
import { tournaments } from './src/modules/tournament/schema.js';
import { divisions } from './src/modules/divisions/schema.js';
import { players } from './src/modules/registration/schema.js';
import { tables } from './src/modules/tables/schema.js';
const seed = JSON.parse(process.env.E2E_SEED);
const t = await createTestDatabase();
const done = new Promise((resolve) => { process.stdin.on('end', resolve); process.stdin.resume(); });
try {
  await t.db.insert(tournaments).values({ ...seed.tournament, refereePinHash: await hashPin(process.env.E2E_PIN) });
  await t.db.insert(divisions).values(seed.divisions);
  await t.db.insert(players).values(seed.players.map((p) => ({ ...p, arrivedAt: new Date() }))); // present (ADM-021): only they start
  await t.db.insert(tables).values(seed.tables);
  process.stdout.write(JSON.stringify({ url: t.connectionString }) + '\\n');
  await done;
} finally {
  await t.cleanup();
}
process.exit(0);
`;

/** One tournament (PIN hash only), one division in the pool with four players, and one table. */
function seedRows() {
  return {
    tournament: {
      id: 'current', // a fixture id; ids are generated since #1024, so the seed names it
      name: 'Rally — Slovenský pohár',
      date: '2026-12-29',
      venue: 'Športová hala',
      status: 'Running',
      registrationKeyHash: 'e2e-registration-key-hash-not-real',
      pinVersion: 1,
    },
    divisions: [{ id: DIVISION, tournamentId: 'current', name: 'Muži 18–35', groupSize: 4, qualifiersCount: 2 }],
    players: NAMES.map((name, i) => ({
      tournamentId: 'current',
      name,
      age: 25 + i,
      sex: 'M',
      personalTokenHash: `e2e-token-hash-not-real-${i}`,
      divisionId: DIVISION,
      status: 'active',
      source: 'admin',
    })),
    tables: [{ id: TABLE, tournamentId: 'current', label: '1' }],
  };
}

/** Starts the database child and resolves with its connection string once the seed is in. */
async function startDatabase(): Promise<{ url: string; child: ChildProcess }> {
  const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', DATABASE_SCRIPT], {
    cwd: resolve(ROOT, 'apps/server'),
    env: { ...process.env, E2E_SEED: JSON.stringify(seedRows()), E2E_PIN: PIN },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const url = await new Promise<string>((done, fail) => {
    let buffer = '';
    child.stdout!.on('data', (chunk: Buffer) => {
      buffer += chunk.toString();
      const line = buffer.split('\n').find((l) => l.startsWith('{'));
      if (line) done((JSON.parse(line) as { url: string }).url);
    });
    child.once('exit', (code) => fail(new Error(`the database setup stopped (exit ${code})`)));
  });
  return { url, child };
}

/** A fresh migrated database, the real server on a free port and a Vite dev server that proxies /api and /ws to it. */
async function startStack(): Promise<Stack> {
  const stops: Array<() => Promise<void>> = [];
  const stop = async () => {
    for (const s of stops.reverse()) await s().catch(() => undefined);
  };
  try {
    const database = await startDatabase();
    stops.push(
      () =>
        new Promise<void>((done) => {
          if (database.child.exitCode !== null) return done();
          database.child.once('exit', () => done());
          database.child.stdin!.end();
        }),
    );
    const [apiPort, webPort] = [await freePort(), await freePort()];
    const api = `http://127.0.0.1:${apiPort}`;
    const web = `http://127.0.0.1:${webPort}`;
    const server = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
      cwd: resolve(ROOT, 'apps/server'),
      env: {
        ...process.env,
        NODE_ENV: 'test',
        PORT: String(apiPort),
        DATABASE_URL: database.url,
        APP_ORIGIN: web,
        BETTER_AUTH_SECRET: randomBytes(32).toString('hex'),
        REFEREE_COOKIE_SECRET: randomBytes(32).toString('hex'),
        ADMIN_1_EMAIL: ADMIN_EMAIL,
        ADMIN_1_PASSWORD: ADMIN_PASSWORD,
        ADMIN_1_NAME: 'Správca Test',
        ADMIN_2_EMAIL: '',
        ADMIN_2_PASSWORD: '',
      },
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    stops.push(() => stopChild(server));
    await waitFor(`${api}/health`, server, 'the server');

    const vitePath = require.resolve('vite', { paths: [resolve(ROOT, 'apps/web')] });
    const vite = (await import(vitePath)) as ViteModule;
    const dev = await vite.createServer({
      configFile: resolve(ROOT, 'apps/web/vite.config.ts'),
      root: resolve(ROOT, 'apps/web'),
      logLevel: 'error',
      clearScreen: false,
      server: {
        host: '127.0.0.1',
        port: webPort,
        strictPort: true,
        proxy: {
          '/api': { target: api, changeOrigin: false },
          '/ws': { target: api, ws: true, changeOrigin: false },
        },
      },
    });
    stops.push(() => dev.close());
    await dev.listen();
    return { web, api, stop };
  } catch (err) {
    await stop();
    throw err;
  }
}

/** One admin call with the session cookie of `request` and a request id on every mutation. */
async function admin(request: APIRequestContext, stack: Stack, method: 'POST', path: string, data: unknown = {}) {
  const res = await request.fetch(`${stack.web}/api/admin${path}`, {
    method,
    headers: { 'x-request-id': randomUUID(), origin: stack.web },
    data,
  });
  expect(res.status(), `${method} ${path}`).toBeLessThan(300);
  return res.json();
}

async function signInAdmin(request: APIRequestContext, stack: Stack) {
  const res = await request.post(`${stack.web}/api/auth/sign-in/email`, {
    headers: { origin: stack.web },
    data: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
  });
  expect(res.status(), 'admin sign-in').toBe(200);
}

interface RefereeMatch {
  id: string;
  version: number;
  status: string;
  playerA: { name: string };
  playerB: { name: string };
}

/** A referee posts to one match route with the device id and a fresh request id. */
async function referee(request: APIRequestContext, stack: Stack, matchId: string, action: string, body: Record<string, unknown>) {
  const res = await request.post(`${stack.web}/api/referee/matches/${matchId}/${action}`, {
    headers: { 'x-request-id': randomUUID(), 'x-device-id': DEVICE, origin: stack.web },
    data: { ...body, deviceId: DEVICE },
  });
  expect(res.status(), `${action}`).toBe(200);
  return res.json();
}

test.describe('DSH-007 and LIV-001: a scored point on the TV card', () => {
  test.describe.configure({ mode: 'serial' });
  let stack: Stack | null = null;

  test.beforeAll(async () => {
    if (test.info().project.name !== 'tv-webkit') return;
    test.setTimeout(180_000);
    stack = await startStack();
  });

  test.afterAll(async () => {
    await stack?.stop();
    stack = null;
  });

  test('DSH-007 AC1, AC2, LIV-001 AC1: a point tapped through the referee API shows on the TV card at 1920x1080 within 2 seconds', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'tv-webkit', 'TV size only');
    test.setTimeout(120_000);
    const s = stack!;
    const request = page.context().request;

    // The admin starts the division and locks its group: the fixtures are made and dealt into the table's queue.
    await signInAdmin(request, s);
    await admin(request, s, 'POST', `/divisions/${DIVISION}/start`, {});
    await admin(request, s, 'POST', `/divisions/${DIVISION}/lock`, {});

    // A referee signs in with the shared PIN and starts the head of the table's queue (SCO-001, SCO-003).
    const signin = await request.post(`${s.web}/api/referee/signin`, { headers: { 'x-device-id': DEVICE, origin: s.web }, data: { pin: PIN } });
    expect(signin.status(), 'referee sign-in').toBe(200);
    const list = (await (await request.get(`${s.web}/api/referee/matches`, { headers: { 'x-device-id': DEVICE } })).json()) as {
      tables: { id: string; matches: (RefereeMatch & { queuePosition: number | null })[] }[];
    };
    const queue = list.tables.find((tb) => tb.id === TABLE)?.matches ?? [];
    const head = [...queue].sort((a, b) => (a.queuePosition ?? 99) - (b.queuePosition ?? 99))[0];
    expect(head, 'a match is dealt to the table').toBeTruthy();
    const started = (await referee(request, s, head!.id, 'start', { version: head!.version, refereeName: REFEREE, firstServer: 'A' })) as {
      match: { version: number; live: { lastTapSeq: number } | null };
    };

    // The TV at 1920x1080 shows the table's card with the match in play at 0:0.
    // The TV follows the live socket (LIV-004), not the 3 s polling of a dropped socket: one is open to /ws.
    const socket = page.waitForEvent('websocket', { predicate: (ws) => new URL(ws.url()).pathname === '/ws', timeout: 30_000 });
    await page.goto(`${s.web}/t/current/tv`);
    const ws = await socket;
    let socketClosed = false;
    ws.on('close', () => (socketClosed = true));
    const card = page.locator(`article.tv-court-card[data-table-id="${TABLE}"]`);
    await expect(card).toBeVisible({ timeout: 30_000 });
    await expect(card).toHaveAttribute('data-state', 'in_play', { timeout: 30_000 });
    const rows = card.locator('.tv-player-row');
    await expect(rows.nth(0)).toContainText(head!.playerA.name);
    await expect(rows.nth(1)).toContainText(head!.playerB.name);
    await expect(rows.nth(0).locator('.tv-row-points')).toHaveText('0');
    await expect(rows.nth(1).locator('.tv-row-points')).toHaveText('0');
    // DSH-007 item 2 (#1102): the card's stage line names the group of the match in play, and each queued game's too.
    await expect(card.locator('.tv-court-footer .tv-court-stage')).toHaveText(/^Skupina \S+$/);
    await expect(card.locator('.tv-card-upnext .tv-queue-row .tv-queue-meta').first()).toHaveText(/^Skupina \S+$/);
    // Full names in large type; the one button on the TV is the fullscreen toggle, where the browser supports it
    // (DSH-007 AC1, AC5, #1310).
    const fullscreen = await page.evaluate(() => Boolean(document.fullscreenEnabled));
    await expect(page.locator('main.tv-mode button:not(.tv-controls button, .tv-header-toggles button)')).toHaveCount(fullscreen ? 1 : 0);
    const size = page.viewportSize();
    expect(size).toEqual({ width: 1920, height: 1080 });

    // Taps through the API: each point is one transaction that sends the table's event (LIV-001 AC1); the card follows
    // within 2 seconds of the server's answer, without a reload.
    let version = started.match.version;
    let seq = started.match.live?.lastTapSeq ?? 0;
    const taps: Array<['A' | 'B', string, string]> = [
      ['A', '1', '0'],
      ['B', '1', '1'],
      ['A', '2', '1'],
    ];
    for (const [player, wantA, wantB] of taps) {
      seq += 1;
      const tap = (await referee(request, s, head!.id, 'tap', { version, seq, player })) as { tap: { version: number; seq: number } };
      version = tap.tap.version;
      seq = tap.tap.seq;
      await expect(rows.nth(0).locator('.tv-row-points')).toHaveText(wantA, { timeout: 2_000 });
      await expect(rows.nth(1).locator('.tv-row-points')).toHaveText(wantB, { timeout: 2_000 });
    }
    expect(socketClosed, 'the live socket stayed open').toBe(false);

    // DSH-007 item 2 (#1308): the tennis-style scoreboard during play and after the match. The rows follow the ends
    // (SCO-015), so each player's row is found by its side.
    const rowA = card.locator('.tv-player-row[data-side="A"]');
    const rowB = card.locator('.tv-player-row[data-side="B"]');
    const cells = (row: typeof rowA) => row.locator('.tv-row-set');
    const tapTo = async (player: 'A' | 'B', times: number) => {
      for (let i = 0; i < times; i += 1) {
        seq += 1;
        const tap = (await referee(request, s, head!.id, 'tap', { version, seq, player })) as { tap: { version: number; seq: number } };
        version = tap.tap.version;
        seq = tap.tap.seq;
      }
    };
    const confirmSet = async () => {
      seq += 1;
      const done = (await referee(request, s, head!.id, 'confirm-set', { version, seq })) as {
        confirm: { version: number; seq: number; matchWon: boolean };
      };
      version = done.confirm.version;
      seq = done.confirm.seq;
      return done.confirm.matchWon;
    };
    // Set 1 to 11–1 for A, confirmed: a finished column with A's points in the accent, then set 2 in play, last.
    await tapTo('A', 9);
    let matchWon = await confirmSet();
    await expect(cells(rowA)).toHaveText(['11', '0'], { timeout: 5_000 });
    await expect(cells(rowB)).toHaveText(['1', '0']);
    await expect(cells(rowA).nth(0)).toHaveClass(/tv-row-set-won/);
    await expect(cells(rowB).nth(0)).not.toHaveClass(/tv-row-set-won/);
    await expect(card.locator('.tv-row-set-live')).toHaveCount(2);
    await expect(cells(rowA).nth(1)).toHaveClass(/tv-row-set-live/);
    await expect(card.locator('.tv-score-head')).toHaveText('SETY12');
    await expect(card.locator('.tv-serve-dot')).toHaveCount(1);
    await expect(rowA.locator('.tv-row-label')).toHaveText(/^Sety 1, 1\. set 11, 2\. set 0(, podáva)?$/);
    // No BODY column and no set-chip strip; the footer keeps the set and match times (DSH-007 AC5).
    await expect(card).not.toContainText('BODY');
    await expect(card.locator('.tv-set-history')).toHaveCount(0);
    await expect(card.locator('.tv-set-time')).toBeVisible();
    await expect(card.locator('.tv-match-time')).toBeVisible();
    await testInfo.attach('tv-scoreboard-in-play', { body: await page.screenshot(), contentType: 'image/png' });

    // A wins every next set 11–0 until the match is won: once over, only the sets played stay, no dot, none highlighted.
    let played = 1;
    while (!matchWon) {
      await tapTo('A', 11);
      matchWon = await confirmSet();
      played += 1;
    }
    await expect(card).toHaveAttribute('data-state', 'finished', { timeout: 5_000 });
    await expect(card.locator('.tv-card-status small')).toHaveText('ZÁPAS UKONČENÝ');
    await expect(cells(rowA)).toHaveText(['11', ...Array<string>(played - 1).fill('11')]);
    await expect(cells(rowB)).toHaveText(['1', ...Array<string>(played - 1).fill('0')]);
    await expect(card.locator('.tv-serve-dot')).toHaveCount(0);
    await expect(card.locator('.tv-row-set-live')).toHaveCount(0);
    await expect(card.locator('.tv-head-live')).toHaveCount(0);
    await testInfo.attach('tv-scoreboard-finished', { body: await page.screenshot(), contentType: 'image/png' });

    // The one control: the footer's exit link leads back to the dashboard's Tables tab (DSH-007 AC1, #1000).
    const exit = page.locator('footer.tv-footer').getByRole('link', { name: 'Späť na turnaj' });
    await expect(exit).toBeVisible();
    await exit.click();
    await expect(page).toHaveURL(`${s.web}/t/current/tables`);
  });
});
