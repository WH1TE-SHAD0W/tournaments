import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer as createNetServer } from 'node:net';
import { resolve } from 'node:path';
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';

// #1235: SCO-016 item 1 at phone size (390x844). A card not given is grey with diagonal stripes of its own colour
// (yellow, red), in the dark and the light theme; a given card is solid in its colour; a disabled control keeps its
// reduced opacity and its stripes. Nothing is faked: the run starts the real server against a fresh, migrated Postgres
// database of its own (`createTestDatabase`, PLT-009) and a Vite dev server whose /api and /ws proxy points at it
// (factory lesson #733), as referee-timeout-view.spec.ts does. The seed is synthetic (docs/05-slovak.md); the PIN, the
// admin password and the signing secrets are made here for this run only and never printed.

const ROOT = resolve(__dirname, '..');
const PIN = String(100000 + (randomBytes(3).readUIntBE(0, 3) % 900000));
const ADMIN_EMAIL = 'spravca-e2e-karty@example.test';
const ADMIN_PASSWORD = randomBytes(18).toString('hex');
const REFEREE = 'Dušan Hudák';
const DEVICE = `e2e-cards-${randomUUID()}`;
const DIVISION = 'e2e-zeny-karty';
const TABLE = 'e2e-karty-tbl-1';
const NAMES = ['Mária Kováčová', 'Lucia Szabová', 'Zuzana Balážová', 'Katarína Molnárová'];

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
    divisions: [{ id: DIVISION, tournamentId: 'current', name: 'Ženy', groupSize: 4, qualifiersCount: 2 }],
    players: NAMES.map((name, i) => ({
      tournamentId: 'current',
      name,
      age: 25 + i,
      sex: 'F',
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

async function signInAdmin(request: APIRequestContext, stack: Stack) {
  const res = await request.post(`${stack.web}/api/auth/sign-in/email`, {
    headers: { origin: stack.web },
    data: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
  });
  expect(res.status(), 'admin sign-in').toBe(200);
}

async function admin(request: APIRequestContext, stack: Stack, path: string, data: unknown = {}) {
  const res = await request.fetch(`${stack.web}/api/admin${path}`, {
    method: 'POST',
    headers: { 'x-request-id': randomUUID(), origin: stack.web },
    data,
  });
  expect(res.status(), `POST ${path}`).toBeLessThan(300);
  return res.json();
}

interface RefereeMatch {
  id: string;
  version: number;
  queuePosition: number | null;
  playerA: { name: string };
  playerB: { name: string };
}

/** A referee posts to one match route of the tournament with the device id and a fresh request id. */
async function referee(request: APIRequestContext, stack: Stack, matchId: string, action: string, body: Record<string, unknown>) {
  const res = await request.post(`${stack.web}/api/referee/t/current/matches/${matchId}/${action}`, {
    headers: { 'x-request-id': randomUUID(), 'x-device-id': DEVICE, origin: stack.web },
    data: { ...body, deviceId: DEVICE },
  });
  expect(res.status(), action).toBe(200);
  return res.json();
}

/**
 * The admin starts the division and locks its group (the fixtures are dealt into the table's queue); the referee, whose
 * PIN session cookie is already in `request`, starts the head of the table's queue with player A serving.
 */
async function startHeadMatch(request: APIRequestContext, stack: Stack) {
  await signInAdmin(request, stack);
  await admin(request, stack, `/divisions/${DIVISION}/start`);
  await admin(request, stack, `/divisions/${DIVISION}/lock`);
  const listRes = await request.get(`${stack.web}/api/referee/t/current/matches`, { headers: { 'x-device-id': DEVICE } });
  expect(listRes.status(), 'referee list').toBe(200);
  const list = (await listRes.json()) as { tables: { id: string; matches: RefereeMatch[] }[] };
  const queue = list.tables.find((tb) => tb.id === TABLE)?.matches ?? [];
  const head = [...queue].sort((a, b) => (a.queuePosition ?? 99) - (b.queuePosition ?? 99))[0];
  expect(head, 'a match is dealt to the table').toBeTruthy();
  const started = (await referee(request, stack, head!.id, 'start', { version: head!.version, refereeName: REFEREE, firstServer: 'A' })) as {
    match: { version: number; live: { lastTapSeq: number } | null };
  };
  return { match: head!, version: started.match.version, seq: started.match.live?.lastTapSeq ?? 0 };
}

/**
 * The phone's referee session. The referee cookie is always `Secure` (PLT-003 item 2), and WebKit keeps no Secure
 * cookie on this plain-http test origin (as two-tournaments.spec.ts notes), so the PIN screen cannot hand it to the
 * page here. The real sign-in answers the real signed cookie; it is given to the browser for this http origin, as a
 * phone on https would hold it. Nothing is faked: every later call reaches the real server with it. The PIN screen
 * itself is covered by the referee specs.
 */
async function signInPhone(page: Page, stack: Stack) {
  const res = await page
    .context()
    .request.post(`${stack.web}/api/referee/t/current/signin`, { headers: { 'x-device-id': DEVICE, origin: stack.web }, data: { pin: PIN } });
  expect(res.status(), 'referee sign-in').toBe(200);
  const raw = res
    .headersArray()
    .filter((h) => h.name.toLowerCase() === 'set-cookie')
    .map((h) => h.value)
    .find((v) => v.startsWith('referee_session='));
  expect(raw, 'the sign-in sets the referee cookie').toBeTruthy();
  const value = raw!.split(';')[0]!.slice('referee_session='.length);
  await page.context().addCookies([{ name: 'referee_session', value, url: stack.web, httpOnly: true, sameSite: 'Lax' }]);
}

/** The colour a CSS variable resolves to in the current theme, as the browser writes it in computed styles. */
async function resolved(page: Page, variable: string): Promise<string> {
  return page.evaluate((name) => {
    const probe = document.createElement('div');
    probe.style.backgroundColor = `var(${name})`;
    document.body.append(probe);
    const colour = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return colour;
  }, variable);
}

async function shapeStyle(button: Locator) {
  return button.locator('.ref-card-shape').evaluate((shape) => {
    const style = getComputedStyle(shape);
    return { image: style.backgroundImage, colour: style.backgroundColor, opacity: style.opacity };
  });
}

/** The light theme is the `light` class on <html> (PLT-012, `features/dashboard/theme.ts`); the referee screen follows it. */
async function setTheme(page: Page, theme: 'dark' | 'light') {
  await page.evaluate((next) => {
    document.documentElement.classList.toggle('light', next === 'light');
    document.documentElement.classList.toggle('dark', next === 'dark');
  }, theme);
}

async function expectStriped(page: Page, row: Locator) {
  const warning = await resolved(page, '--warning');
  const danger = await resolved(page, '--danger');
  expect(warning).not.toBe(danger);
  // The aria-labels stay as they were (#1235 AC3).
  const yellow = await shapeStyle(row.getByRole('button', { name: 'Žltá karta', exact: true }));
  const red = await shapeStyle(row.getByRole('button', { name: 'Červená karta', exact: true }));
  expect(yellow.image).toContain('repeating-linear-gradient');
  expect(yellow.image).toContain(warning);
  expect(yellow.image).not.toContain(danger);
  expect(red.image).toContain('repeating-linear-gradient');
  expect(red.image).toContain(danger);
  expect(red.image).not.toContain(warning);
}

test.describe('SCO-016 item 1: ungiven cards are striped in their colour on the referee phone', () => {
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

  test('SCO-016 AC1: ungiven cards are grey with stripes of their colour in both themes, a given card is solid, and a disabled control keeps its reduced opacity', async ({ page }, testInfo) => {
    test.skip(!testInfo.project.name.startsWith('phone'), 'phone size only');
    test.setTimeout(120_000);
    const s = stack!;
    const request = page.context().request;

    await page.addInitScript((id) => localStorage.setItem('tournaments:device_id', id), DEVICE);
    await signInPhone(page, s);
    await page.goto(`${s.web}/t/current/referee`);
    await expect(page).toHaveURL(/\/referee\/?$/);
    const { match } = await startHeadMatch(request, s);
    const nameA = match.playerA.name;
    const nameB = match.playerB.name;

    await page.goto(`${s.web}/t/current/referee/match/${match.id}`);
    const rowA = page.getByRole('group', { name: `Oddychový čas a karty: ${nameA}`, exact: true });
    const rowB = page.getByRole('group', { name: `Oddychový čas a karty: ${nameB}`, exact: true });
    await expect(rowA.getByRole('button', { name: 'Žltá karta', exact: true })).toBeEnabled({ timeout: 30_000 });

    // Ungiven: grey with stripes of each card's own colour, in the dark (default) and the light theme.
    for (const theme of ['dark', 'light'] as const) {
      await setTheme(page, theme);
      await expectStriped(page, rowA);
      await expectStriped(page, rowB);
    }
    await setTheme(page, 'dark');

    // A given yellow card is solid yellow, without stripes; the other player's cards stay striped.
    await rowA.getByRole('button', { name: 'Žltá karta', exact: true }).click();
    const confirm = page.getByRole('dialog', { name: 'Žltá karta', exact: true });
    await confirm.getByRole('button', { name: 'Udeliť žltú kartu', exact: true }).click();
    await expect(confirm).toBeHidden();
    const givenYellow = rowA.getByRole('button', { name: 'Žltá karta udelená, ťuknutím ju vrátiš', exact: true });
    await expect(givenYellow).toBeVisible();
    expect(await shapeStyle(givenYellow)).toEqual({ image: 'none', colour: await resolved(page, '--warning'), opacity: '1' });
    await expectStriped(page, rowB);

    // A given red card ends the match and the screen leaves it at once (SCO-016 item 3), so neither a given red card nor
    // a row of disabled cards stays on the real screen long enough to look at. Both states are checked on the real
    // buttons by setting what the screen sets for them (the `card-given` class, the `disabled` attribute) and reading
    // the stylesheet's result.
    const redA = rowA.getByRole('button', { name: 'Červená karta', exact: true });
    await redA.evaluate((el) => el.classList.add('card-given'));
    expect(await shapeStyle(redA)).toEqual({ image: 'none', colour: await resolved(page, '--danger'), opacity: '1' });
    await redA.evaluate((el) => el.classList.remove('card-given'));

    const yellowB = rowB.getByRole('button', { name: 'Žltá karta', exact: true });
    const redB = rowB.getByRole('button', { name: 'Červená karta', exact: true });
    for (const button of [yellowB, redB]) await button.evaluate((el) => el.setAttribute('disabled', ''));
    for (const button of [yellowB, redB]) {
      await expect(button).toBeDisabled();
      expect(Number(await button.evaluate((el) => getComputedStyle(el).opacity))).toBeLessThan(1);
    }
    expect((await shapeStyle(yellowB)).image).toContain(await resolved(page, '--warning'));
    expect((await shapeStyle(yellowB)).image).not.toContain(await resolved(page, '--danger'));
    expect((await shapeStyle(redB)).image).toContain(await resolved(page, '--danger'));
    expect((await shapeStyle(redB)).image).not.toContain(await resolved(page, '--warning'));
  });
});
