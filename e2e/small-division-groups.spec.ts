import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer as createNetServer } from 'node:net';
import { resolve } from 'node:path';
import { expect as baseExpect, test, type APIRequestContext, type Page } from '@playwright/test';

// #1321: the groups page (DIV-013) and a small division that plays one group and skips the bracket (DIV-005 items 3
// and 4, BRK-001 item 4, BRK-006 item 4). Phone project (390x844, WebKit); the groups page is also opened at desktop
// size (1920x1080) in a second browser context. Nothing is faked: the spec starts the real server against a fresh,
// migrated Postgres database of its own (`createTestDatabase`, PLT-009) and a Vite dev server whose /api and /ws proxy
// points at that server (factory lesson #733). The division of four players has a stored "straight to the bracket"
// choice, which the start ignores: it makes one group. The admin turns two divisions on, watches the standings change
// live while group matches are recorded, and completes the small division from its group standings. Names are
// synthetic (docs/05-slovak.md); the PIN, the admin password and the signing secrets are made here for this run only
// and never printed.

// The first visit to a route makes the dev server compile it; allow for that on a loaded machine.
const expect = baseExpect.configure({ timeout: 30_000 });

const ROOT = resolve(__dirname, '..');
const PIN = String(100000 + (randomBytes(3).readUIntBE(0, 3) % 900000));
const ADMIN_EMAIL = 'spravca-e2e@example.test';
const ADMIN_PASSWORD = randomBytes(18).toString('hex');
const DIVISION = 'e2e-zeny';
const DIVISION_NAME = 'Ženy';
const OTHER = 'e2e-muzi';
const OTHER_NAME = 'Muži 50+';
const TABLES = ['e2e-tbl-1', 'e2e-tbl-2'];
const NAMES = ['Mária Kováčová', 'Lucia Szabová', 'Zuzana Balážová', 'Katarína Molnárová'];
const OTHER_NAMES = ['Jozef Horváth', 'Peter Novák', 'Martin Tóth', 'Ján Varga', 'Dušan Hudák', 'Ján Mrkvička'];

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
  await t.db.insert(players).values(seed.players);
  await t.db.insert(tables).values(seed.tables);
  process.stdout.write(JSON.stringify({ url: t.connectionString }) + '\\n');
  await done;
} finally {
  await t.cleanup();
}
process.exit(0);
`;

/** One tournament (PIN hash only), one division in the pool with four players and a stored straight_to_bracket (ignored since #1321), two tables. */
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
    divisions: [
      { id: DIVISION, tournamentId: 'current', name: DIVISION_NAME, smallDivisionChoice: 'straight_to_bracket' },
      // A second division with groups, to stack under the first (DIV-013 item 2).
      { id: OTHER, tournamentId: 'current', name: OTHER_NAME, minAge: 50, maxAge: 99 },
    ],
    players: [
      ...NAMES.map((name, i) => ({
        tournamentId: 'current',
        name,
        age: 30 + i,
        sex: 'F',
        personalTokenHash: `e2e-token-hash-not-real-${i}`,
        divisionId: DIVISION,
        status: 'active',
        source: 'admin',
      })),
      ...OTHER_NAMES.map((name, i) => ({
        tournamentId: 'current',
        name,
        age: 60 + i,
        sex: 'M',
        personalTokenHash: `e2e-token-hash-not-real-other-${i}`,
        divisionId: OTHER,
        status: 'active',
        source: 'admin',
      })),
    ],
    tables: TABLES.map((id, i) => ({ id, tournamentId: 'current', label: String(i + 1) })),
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

async function signInAdmin(request: APIRequestContext, stack: Stack) {
  const res = await request.post(`${stack.web}/api/auth/sign-in/email`, {
    headers: { origin: stack.web },
    data: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
  });
  expect(res.status(), 'admin sign-in').toBe(200);
}

/** One admin mutation with the session cookie of `request` and a fresh request id; the response as it came. */
async function adminPost(request: APIRequestContext, stack: Stack, path: string, data: unknown = {}) {
  return request.post(`${stack.web}/api/admin${path}`, {
    headers: { 'x-request-id': randomUUID(), origin: stack.web },
    data,
  });
}

async function getJson<T>(request: APIRequestContext, stack: Stack, path: string): Promise<T> {
  const res = await request.get(`${stack.web}${path}`);
  expect(res.status(), path).toBe(200);
  return (await res.json()) as T;
}

interface Unplayed {
  matches: { id: string; version: number; forceable: boolean; playerA: { name: string }; playerB: { name: string } }[];
}

interface Placings {
  status: string;
  version: string | null;
  placings: { place: number; name: string }[];
}

const GROUPS_PAGE = (ids: string) => `/admin/t/current/groups?divisions=${ids}`;

async function startAndLock(request: APIRequestContext, stack: Stack, division: string) {
  const start = await adminPost(request, stack, `/divisions/${division}/start`, {});
  expect(start.status(), `start ${division}`).toBe(200);
  const lock = await adminPost(request, stack, `/divisions/${division}/lock`, {});
  expect(lock.status(), `lock ${division}`).toBe(200);
}

/** Records the next unplayed group match of the division as a walkover for side A (BRK-001 item 2). */
async function recordNext(request: APIRequestContext, stack: Stack): Promise<boolean> {
  const list = await getJson<Unplayed>(request, stack, `/api/admin/playoffs/${DIVISION}/unplayed-matches`);
  const next = list.matches.find((m) => m.forceable);
  if (!next) return false;
  const res = await adminPost(request, stack, `/playoffs/${DIVISION}/unplayed-matches/${next.id}/walkover`, { version: next.version, winner: 'A' });
  expect(res.status(), 'walkover').toBe(200);
  return true;
}

/** The played column of every row of a group's standings table on the page. */
function playedColumn(page: Page, group: string) {
  return page.getByRole('table', { name: `Tabuľka skupiny ${group}` }).getByTestId('standing-row').locator('td:nth-of-type(2)');
}

test.describe('DIV-013, DIV-005, BRK-006: the groups page and a small division that completes from its group', () => {
  test.describe.configure({ mode: 'serial' });
  let stack: Stack | null = null;

  test.beforeAll(async () => {
    if (test.info().project.name !== 'phone-webkit') return;
    test.setTimeout(180_000);
    stack = await startStack();
  });

  test.afterAll(async () => {
    await stack?.stop();
    stack = null;
  });

  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone-webkit', 'phone size only; the desktop size is checked in a second context from the phone project');
    await signInAdmin(page.context().request, stack!);
  });

  test('DIV-005 AC3: a division of four players with a stored straight_to_bracket starts into one group', async ({ page }) => {
    const s = stack!;
    const request = page.context().request;
    await startAndLock(request, s, DIVISION);
    await startAndLock(request, s, OTHER);
    const groups = await getJson<{ members: unknown[] }[]>(request, s, `/api/admin/divisions/${DIVISION}/groups`);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.members).toHaveLength(4);
  });

  test('DIV-013 AC1, AC2, AC3: the toggles turn divisions on and off; their groups stack under their names; the removed controls are gone', async ({ page }) => {
    const s = stack!;
    await page.goto(`${s.web}${GROUPS_PAGE(DIVISION)}`);
    const picker = page.getByRole('list', { name: 'Kategórie' });
    await expect(picker.getByRole('button', { name: DIVISION_NAME })).toHaveAttribute('aria-pressed', 'true');
    await expect(picker.getByRole('button', { name: OTHER_NAME })).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByRole('region', { name: DIVISION_NAME, exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: OTHER_NAME, exact: true })).toHaveCount(0);

    await picker.getByRole('button', { name: OTHER_NAME }).click();
    await expect(page).toHaveURL(new RegExp(`divisions=${DIVISION}(%2C|,)${OTHER}`));
    const stacked = page.getByTestId('groups-division');
    await expect(stacked).toHaveCount(2);
    await expect(page.getByRole('region', { name: OTHER_NAME, exact: true }).getByRole('region', { name: /Skupina/ }).first()).toBeVisible();

    // A reload keeps the choice (the URL query).
    await page.reload();
    await expect(page.getByTestId('groups-division')).toHaveCount(2);

    for (const gone of ['Obnoviť', 'Automaticky rozdeliť do skupín']) await expect(page.getByRole('button', { name: gone })).toHaveCount(0);
    await expect(page.getByText('Malá kategória')).toHaveCount(0);
    await expect(page.getByText('VOPRED PRIRADENÍ HRÁČI')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Pripnúť/ })).toHaveCount(0);

    // Phone layout: no horizontal scroll.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

    await picker.getByRole('button', { name: DIVISION_NAME }).click();
    await expect(page.getByTestId('groups-division')).toHaveCount(1);
    await expect(page.getByRole('region', { name: OTHER_NAME, exact: true })).toBeVisible();
  });

  test('DIV-013 AC4: during group_stage the group card shows its standings and they update live, without a reload', async ({ page }) => {
    const s = stack!;
    const request = page.context().request;
    await page.goto(`${s.web}${GROUPS_PAGE(DIVISION)}`);
    const played = playedColumn(page, 'Skupina A');
    await expect(played).toHaveCount(4);
    await expect(page.getByRole('table', { name: 'Tabuľka skupiny Skupina A' }).getByRole('columnheader')).toHaveText(['Por.', 'Hráč', 'Z', 'P', 'V', 'Sety', 'Body']);
    await expect(played).toHaveText(['0', '0', '0', '0']);

    // A result recorded elsewhere reaches the page through the live system (or its 3 s fallback).
    expect(await recordNext(request, s)).toBe(true);
    await expect.poll(async () => (await played.allTextContents()).filter((v) => v === '1').length).toBe(2);

    // DSH-004 AC5: at 320 px no column of the console's table is cut off and the page does not scroll sideways.
    await page.setViewportSize({ width: 320, height: 844 });
    const cut = await page.getByRole('table', { name: 'Tabuľka skupiny Skupina A' }).evaluate((table) => {
      const edge = table.closest('section')!.getBoundingClientRect().right;
      return [...table.querySelectorAll('th, td')].filter((c) => c.getBoundingClientRect().right > edge + 0.5 || c.scrollWidth > c.clientWidth + 1).length;
    });
    expect(cut).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  });

  test('DIV-013: the groups page at desktop size (1920x1080) shows the toggles and the standings', async ({ browser }) => {
    const s = stack!;
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    try {
      await signInAdmin(context.request, s);
      const page = await context.newPage();
      await page.goto(`${s.web}${GROUPS_PAGE(`${DIVISION},${OTHER}`)}`);
      await expect(page.getByTestId('division-toggle')).toHaveCount(2);
      await expect(page.getByTestId('groups-division')).toHaveCount(2);
      await expect(page.getByRole('table', { name: 'Tabuľka skupiny Skupina A' }).first()).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    } finally {
      await context.close();
    }
  });

  test('BRK-001 AC4, BRK-006 AC4: no bracket; once the group is done its standings are the placings and the division completes', async ({ page }) => {
    const s = stack!;
    const request = page.context().request;
    const preview = await getJson<{ blocker: string | null; canConfirm: boolean }>(request, s, `/api/admin/playoffs/${DIVISION}/bracket-preview`);
    expect(preview).toMatchObject({ blocker: 'small_division', canConfirm: false });
    // The stage route never moves it to its playoffs.
    const toPlayoffs = await request.patch(`${s.web}/api/admin/divisions/${DIVISION}/stage`, {
      headers: { 'x-request-id': randomUUID(), origin: s.web },
      data: { stage: 'playoffs' },
    });
    expect(toPlayoffs.status()).toBe(409);

    while (await recordNext(request, s)) {
      // every remaining group match, one at a time
    }
    const placings = await getJson<Placings>(request, s, `/api/admin/playoffs/${DIVISION}/placings`);
    expect(placings.status).toBe('fixed');
    expect(placings.placings.map((p) => p.place)).toEqual([1, 2, 3, 4]);

    await page.goto(`${s.web}/admin/t/current/bracket?division=${DIVISION}`);
    await expect(page.getByTestId('small-division-notice')).toBeVisible();
    const panel = page.getByRole('region', { name: 'Konečné umiestnenia' });
    await expect(panel.getByRole('list', { name: 'Umiestnenia kategórie' }).locator('li')).toHaveCount(4);
    await panel.getByRole('button', { name: 'Dokončiť kategóriu' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Dokončiť' }).click();
    await expect(panel.getByText('Kategória je dokončená')).toBeVisible();
    const done = await getJson<Placings>(request, s, `/api/admin/playoffs/${DIVISION}/placings`);
    expect(done.status).toBe('completed');
  });
});
