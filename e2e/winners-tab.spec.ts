import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer as createNetServer } from 'node:net';
import { resolve } from 'node:path';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

// #1505: the public Winners tab (DSH-017). Phone (390x844 and 320 px), WebKit, dark and light. Nothing is faked
// (factory lesson #733): the real server against a fresh, migrated Postgres database of its own (PLT-009) and a Vite
// dev server that proxies /api and /ws to it. One category is already completed; the other has one group with every
// match played, which the admin completes while the page is open (BRK-006 item 4). The support page is on, so the tab
// bar has one tab more than usual. The seed is synthetic (docs/05-slovak.md); secrets are made here and never printed.

const ROOT = resolve(__dirname, '..');
const DONE = 'e2e-vitazi-muzi';
const LATER = 'e2e-vitazi-zeny';
const ADMIN_EMAIL = 'spravca-e2e-vitazi@example.test';
const ADMIN_PASSWORD = randomBytes(18).toString('hex');
// Places 1 to 4 of the completed category: the first two share nothing, both third places are one step.
const MEN = ['Maximilián Šimkovič-Balážovský', 'Kristián Kováčik-Horváth', 'Ján Vlček', 'Martin Tomčík'];
const MEN_PLACES = [1, 2, 3, 3];
const WOMEN = ['Zuzana Kováčová', 'Anna Horváthová', 'Mária Nováková', 'Eva Tóthová'];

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
import { tables } from './src/modules/tables/schema.js';
import { groups, groupMemberships } from './src/modules/divisions/group-schema.js';
import { players } from './src/modules/registration/schema.js';
import { matches, games } from './src/modules/scoring/schema.js';
const seed = JSON.parse(process.env.E2E_SEED);
const t = await createTestDatabase();
const done = new Promise((resolve) => { process.stdin.on('end', resolve); process.stdin.resume(); });
try {
  await t.db.insert(tournaments).values({ ...seed.tournament, refereePinHash: await hashPin(process.env.E2E_PIN) });
  await t.db.insert(divisions).values(seed.divisions);
  await t.db.insert(tables).values(seed.tables);
  await t.db.insert(players).values(seed.players);
  await t.db.insert(groups).values(seed.groups);
  await t.db.insert(groupMemberships).values(seed.memberships);
  await t.db.insert(matches).values(seed.matches);
  await t.db.insert(games).values(seed.games.map((g) => ({ ...g, endedAt: new Date(g.endedAt) })));
  process.stdout.write(JSON.stringify({ url: t.connectionString }) + '\\n');
  await done;
} finally {
  await t.cleanup();
}
process.exit(0);
`;

/** A completed category with its places, and one in its group stage with one group, fully played. */
function seedRows() {
  const menIds = MEN.map(() => randomUUID());
  const womenIds = WOMEN.map(() => randomUUID());
  // Every pair once; the earlier player of the list always wins 2-0, so the places follow the list.
  const pairs = womenIds.flatMap((a, i) => womenIds.slice(i + 1).map((b) => [a, b] as const));
  const matchRows = pairs.map(([a, b], i) => ({
    id: `e2e-vitazi-m${i + 1}`, divisionId: LATER, groupId: `${LATER}-a`, stage: 'group', round: i + 1,
    playerAId: a, playerBId: b, status: 'completed', winnerId: a, bestOf: 3,
  }));
  const player = (id: string, name: string, i: number, sex: string, divisionId: string, finalPlacing: number | null) => ({
    id, tournamentId: 'current', name, age: 25 + i, sex, personalTokenHash: `e2e-vitazi-token-not-real-${id}`,
    divisionId, status: 'active', source: 'admin', finalPlacing,
  });
  return {
    tournament: {
      id: 'current',
      name: 'Choppa',
      date: '2026-12-29',
      venue: 'Športová hala',
      status: 'Running',
      registrationKeyHash: 'e2e-registration-key-hash-not-real',
      pinVersion: 1,
      settings: JSON.stringify({ support: { enabled: true, iban: 'SK3112000000198742637541', recipient: 'Stolnotenisový klub', text: '' } }),
    },
    divisions: [
      { id: DONE, tournamentId: 'current', name: 'Muži 18–35', groupSize: 4, qualifiersCount: 2, stage: 'completed' },
      { id: LATER, tournamentId: 'current', name: 'Ženy', groupSize: 4, qualifiersCount: 2, stage: 'group_stage' },
    ],
    players: [
      ...MEN.map((name, i) => player(menIds[i]!, name, i, 'M', DONE, MEN_PLACES[i]!)),
      ...WOMEN.map((name, i) => player(womenIds[i]!, name, i, 'F', LATER, null)),
    ],
    // A table, so the open page has a live channel to hear of the change on (LIV-002).
    tables: [{ id: 'e2e-vitazi-stol-1', tournamentId: 'current', label: '1' }],
    groups: [{ id: `${LATER}-a`, divisionId: LATER, name: 'Skupina A', locked: true }],
    memberships: womenIds.map((playerId, i) => ({ id: `${LATER}-g${i}`, groupId: `${LATER}-a`, playerId, position: i + 1 })),
    matches: matchRows,
    games: matchRows.flatMap((m) => [1, 2].map((index) => ({
      id: `${m.id}-s${index}`, matchId: m.id, index, pointsA: 11, pointsB: 5, endedAt: '2026-12-29T10:00:00Z',
    }))),
  };
}

/** Starts the database child and resolves with its connection string once the seed is in. */
async function startDatabase(): Promise<{ url: string; child: ChildProcess }> {
  const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', DATABASE_SCRIPT], {
    cwd: resolve(ROOT, 'apps/server'),
    env: { ...process.env, E2E_SEED: JSON.stringify(seedRows()), E2E_PIN: randomBytes(8).toString('hex') },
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

async function completeLater(request: APIRequestContext, stack: Stack) {
  const origin = stack.web;
  const signIn = await request.post(`${origin}/api/auth/sign-in/email`, { headers: { origin }, data: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } });
  expect(signIn.status(), 'admin sign-in').toBe(200);
  const view = await request.get(`${origin}/api/admin/playoffs/${LATER}/placings`);
  expect(view.status(), 'placings').toBe(200);
  const { version } = (await view.json()) as { version: string };
  const done = await request.post(`${origin}/api/admin/playoffs/${LATER}/complete`, {
    headers: { origin, 'x-request-id': randomUUID() },
    data: { version },
  });
  expect(done.status(), 'complete').toBe(200);
}

const pageOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** The three steps of one podium: side by side, second left, winner middle and highest, third right. */
async function expectPodium(page: Page, category: string) {
  const card = page.locator('.winners-card', { hasText: category });
  const boxes = [];
  for (const place of [1, 2, 3]) {
    const box = await card.locator(`.winners-step[data-place="${place}"] .winners-block`).boundingBox();
    expect(box, `step ${place}`).not.toBeNull();
    boxes.push(box!);
  }
  const [first, second, third] = boxes as [(typeof boxes)[0], (typeof boxes)[0], (typeof boxes)[0]];
  expect(second.x + second.width).toBeLessThanOrEqual(first.x + 0.5);
  expect(first.x + first.width).toBeLessThanOrEqual(third.x + 0.5);
  expect(first.height).toBeGreaterThan(second.height);
  expect(second.height).toBeGreaterThan(third.height);
  for (const box of [second, third]) expect(Math.abs(box.y + box.height - (first.y + first.height))).toBeLessThanOrEqual(1);
}

test.describe('DSH-017: the Winners tab', () => {
  test.describe.configure({ mode: 'serial' });
  let stack: Stack | null = null;

  test.beforeAll(async () => {
    test.setTimeout(180_000);
    stack = await startStack();
  });

  test.afterAll(async () => {
    await stack?.stop();
    stack = null;
  });

  test('DSH-017 AC1, AC2, AC4: the second category gets its podium when the admin completes it, without a reload', async ({ page, request }) => {
    test.setTimeout(120_000);
    await page.goto(`${stack!.web}/t/current/winners`);
    await expect(page.locator('.winners-card')).toHaveCount(1, { timeout: 30_000 });
    await expect(page.locator('.winners-card .winners-title')).toHaveText('Muži 18–35');
    await page.evaluate(() => ((window as unknown as { stayed: boolean }).stayed = true));

    await completeLater(request, stack!);

    await expect(page.locator('.winners-card')).toHaveCount(2, { timeout: 15_000 });
    await expect(page.locator('.winners-title')).toHaveText(['Muži 18–35', 'Ženy']);
    const women = page.locator('.winners-card', { hasText: 'Ženy' });
    for (const [i, name] of WOMEN.slice(0, 3).entries()) {
      await expect(women.locator(`.winners-step[data-place="${i + 1}"] .winners-names`)).toHaveText(name);
    }
    await expect(women).not.toContainText(WOMEN[3]!);
    expect(await page.evaluate(() => (window as unknown as { stayed?: boolean }).stayed)).toBe(true);
  });

  test('DSH-017 AC2: at 390 px and 320 px, dark and light, the steps stay side by side, long names wrap and nothing scrolls sideways', async ({ page }) => {
    test.setTimeout(120_000);
    for (const theme of ['dark', 'light']) {
      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 844 });
        // Set before the page loads: a reload right after the first load was often refused by WebKit ("Frame load interrupted").
        await page.addInitScript((t) => localStorage.setItem('rally-theme', t), theme);
        await page.goto(`${stack!.web}/t/current/winners`);
        await expect(page.locator('.winners-card')).toHaveCount(2, { timeout: 30_000 });
        await expect(page.locator('html')).toHaveClass(new RegExp(theme));
        await expectPodium(page, 'Muži 18–35');
        await expectPodium(page, 'Ženy');
        // Two share third place: one step, both names.
        const third = page.locator('.winners-card', { hasText: 'Muži 18–35' }).locator('.winners-step[data-place="3"]');
        for (const name of [MEN[2]!, MEN[3]!]) await expect(third).toContainText(name);
        const cut = await page.locator('.winners-names').evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1).length);
        expect(cut, `names cut at ${width}px`).toBe(0);
        expect(await pageOverflow(page), `sideways scroll at ${width}px (${theme})`).toBeLessThanOrEqual(0);
        await expect(page.locator('main')).not.toContainText(/\bvek\b|pohlavie/i);
      }
    }
  });

  test('DSH-017 AC1: with the Podpora tab too, every tab can be reached at 320 px and the page does not scroll sideways', async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 320, height: 844 });
    await page.goto(`${stack!.web}/t/current/winners`);
    await expect(page.locator('.winners-card')).toHaveCount(2, { timeout: 30_000 });
    const nav = page.getByRole('navigation').filter({ has: page.getByRole('link', { name: 'Víťazi' }) });
    // The tab of the open page is brought into view.
    await expect(nav.getByRole('link', { name: 'Víťazi' })).toBeInViewport({ ratio: 1 });
    const links = nav.getByRole('link');
    const count = await links.count();
    expect(count).toBeGreaterThanOrEqual(7);
    for (let i = 0; i < count; i++) {
      await links.nth(i).scrollIntoViewIfNeeded();
      await expect(links.nth(i)).toBeInViewport({ ratio: 0.99 });
    }
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
    await nav.getByRole('link', { name: 'Podpora' }).click();
    await expect(page).toHaveURL(/\/support$/);
    await expect(nav.getByRole('link', { name: 'Podpora' })).toBeInViewport({ ratio: 0.99 });
  });
});
