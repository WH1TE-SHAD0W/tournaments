import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer as createNetServer } from 'node:net';
import { resolve } from 'node:path';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

// #1189: the timeout view (SCO-009 items 1, 2 and 8, and the greyed button of item 4; delivered by #1152). The referee starts a player's timeout on the
// phone (390x844) and the full-screen countdown shows; the public Tables card (phone) and the TV card (1920x1080)
// switch to the timeout view naming that player; cancelling it returns both to the normal view, and the public table
// snapshot carries `current.timeoutPlayer` ("A"/"B", then null). Nothing is faked: each project's run starts the real
// server (Hono, the live hub on /ws) against a fresh, migrated Postgres database of its own (`createTestDatabase`,
// PLT-009), and a Vite dev server whose /api and /ws proxy points at that server (factory lesson #733), as
// tv-scored-point.spec.ts does. The seed is synthetic (docs/05-slovak.md); the PIN, the admin password and the signing
// secrets are made here for this run only and never printed.

const ROOT = resolve(__dirname, '..');
const PIN = String(100000 + (randomBytes(3).readUIntBE(0, 3) % 900000));
const ADMIN_EMAIL = 'spravca-e2e-oddych@example.test';
const ADMIN_PASSWORD = randomBytes(18).toString('hex');
const REFEREE = 'Dušan Hudák';
const DEVICE = `e2e-timeout-${randomUUID()}`;
const DIVISION = 'e2e-zeny-oddych';
const TABLE = 'e2e-oddych-tbl-1';
const NAMES = ['Mária Kováčová', 'Lucia Szabová', 'Zuzana Balážová', 'Katarína Molnárová'];
/** A timeout sends the table's refresh; the public screens follow within about 2 seconds (LIV-008), with slack. */
const LIVE_MS = 5_000;
/** The countdown shows minutes and seconds of the one-minute timeout (SCO-009 item 1). */
const ONE_MINUTE_OR_LESS = /^0(0:[0-5]\d|1:00)$/;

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

async function refereeSignInByApi(request: APIRequestContext, stack: Stack) {
  const res = await request.post(`${stack.web}/api/referee/t/current/signin`, { headers: { 'x-device-id': DEVICE, origin: stack.web }, data: { pin: PIN } });
  expect(res.status(), 'referee sign-in').toBe(200);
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

/**
 * SCO-009 item 8: `current.timeoutPlayer` on both public table reads. `/tables/:id` shares one read per table for up
 * to a second (LIV-005 Default, `SNAPSHOT_KEEP_MS`), so both are polled until they agree, well within that bound.
 */
async function expectTimeoutPlayer(request: APIRequestContext, stack: Stack, want: 'A' | 'B' | null) {
  const read = async (path: string, pick: (body: unknown) => unknown) => {
    const res = await request.get(`${stack.web}/api/public/t/current${path}`);
    expect(res.status(), `GET ${path}`).toBe(200);
    return pick(await res.json());
  };
  type Current = { current: { timeoutPlayer?: unknown } | null };
  await expect
    .poll(() => read('/tables', (b) => (b as { tables: (Current & { id: string })[] }).tables.find((tb) => tb.id === TABLE)?.current?.timeoutPlayer), {
      message: 'GET /tables current.timeoutPlayer',
      timeout: 3_000,
    })
    .toBe(want);
  await expect
    .poll(() => read(`/tables/${TABLE}`, (b) => (b as Current).current?.timeoutPlayer), { message: 'GET /tables/:id current.timeoutPlayer', timeout: 3_000 })
    .toBe(want);
}

/** The public Tables card of the table: its timeout view and its normal match block. */
function publicCard(page: Page) {
  const card = page.locator(`article.table-card[data-table-id="${TABLE}"]`);
  return { card, timeoutView: card.locator('.table-timeout-view'), current: card.locator('.table-current') };
}

test.describe('SCO-009: the timeout view on the referee phone, the public table and the TV', () => {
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

  test('SCO-009 AC1, AC2, AC4, AC8: a timeout started on the phone shows the full-screen countdown and turns the public table card into the timeout view; cancelling it returns both to the normal view', async ({
    page,
    browser,
  }, testInfo) => {
    test.skip(!testInfo.project.name.startsWith('phone'), 'phone size only');
    test.setTimeout(120_000);
    const s = stack!;
    const request = page.context().request;

    // The referee phone keeps one device id, so the match started for it is locked to this page (SCO-003).
    await page.addInitScript((id) => localStorage.setItem('tournaments:device_id', id), DEVICE);
    await signInPhone(page, s);
    await page.goto(`${s.web}/t/current/referee`);
    await expect(page).toHaveURL(/\/referee\/?$/);
    const { match } = await startHeadMatch(request, s);
    const nameA = match.playerA.name;
    const nameB = match.playerB.name;

    // A spectator's phone on the public Tables tab: the normal view of the match in play, no timeout.
    const { use } = testInfo.project;
    const spectator = await browser.newContext({ viewport: use.viewport, userAgent: use.userAgent, isMobile: use.isMobile, hasTouch: use.hasTouch, deviceScaleFactor: use.deviceScaleFactor });
    try {
      const pub = await spectator.newPage();
      await pub.goto(`${s.web}/t/current/tables`);
      const card = publicCard(pub);
      await expect(card.card).toHaveAttribute('data-status', 'in_play', { timeout: 30_000 });
      await expect(card.current).toContainText(nameA);
      await expect(card.current).toContainText(nameB);
      await expect(card.timeoutView).toHaveCount(0);
      await expect(card.current).not.toHaveClass(/table-current-timeout/);
      await expectTimeoutPlayer(request, s, null);

      // The referee opens the match and taps player A's timeout; the confirmation names the player (SCO-009 item 1).
      await page.goto(`${s.web}/t/current/referee/match/${match.id}`);
      const rowA = page.getByRole('group', { name: `Oddychový čas a karty: ${nameA}`, exact: true });
      const timeoutA = rowA.getByRole('button', { name: `Oddychový čas: ${nameA}`, exact: true });
      await expect(timeoutA).toBeEnabled({ timeout: 30_000 });
      await timeoutA.click();
      const confirm = page.getByRole('dialog').filter({ hasText: `pre hráča ${nameA}?` });
      await expect(confirm).toBeVisible();
      await confirm.getByRole('button', { name: 'Spustiť oddychový čas', exact: true }).click();

      // The full-screen countdown of one minute shows on the phone and ticks down from the server's end time.
      // #1236: the countdown names the player whose timeout it is (SCO-009 item 1).
      const countdown = page.getByRole('dialog', { name: `Oddychový čas: ${nameA}`, exact: true });
      await expect(countdown).toBeVisible();
      await expect(countdown).toContainText(`Zápas je pozastavený, oddychový čas má ${nameA}.`);
      const clock = countdown.getByTestId('timeout-clock');
      await expect(clock).toHaveText(ONE_MINUTE_OR_LESS);
      const first = (await clock.textContent()) ?? '';
      await expect(clock).not.toHaveText(first, { timeout: 5_000 });
      await expect(clock).toHaveText(ONE_MINUTE_OR_LESS);
      const box = await countdown.boundingBox();
      expect(box, 'the countdown fills the phone screen').not.toBeNull();
      expect(box!.width).toBeGreaterThanOrEqual(390 - 1);
      expect(box!.height).toBeGreaterThanOrEqual(844 - 1);

      // The public table card switches to the timeout view naming player A; the snapshot says "A" (SCO-009 item 8).
      await expect(card.timeoutView).toBeVisible({ timeout: LIVE_MS });
      await expect(card.timeoutView.locator('.table-timeout-who')).toHaveText(nameA);
      await expect(card.timeoutView.locator('.table-timeout-left')).toHaveText(ONE_MINUTE_OR_LESS);
      await expect(card.timeoutView).toHaveAttribute('aria-label', new RegExp(`^Oddychový čas: ${nameA}, zostáva 0[01]:\\d\\d$`));
      await expect(card.current).toHaveClass(/table-current-timeout/);
      await expectTimeoutPlayer(request, s, 'A');

      // #1236 AC2: after a reload the countdown comes back from the server's list and still names player A.
      await page.reload();
      await expect(countdown).toBeVisible({ timeout: 30_000 });
      await expect(countdown.getByTestId('timeout-clock')).toHaveText(ONE_MINUTE_OR_LESS);
      await expect(countdown).toContainText(`oddychový čas má ${nameA}`);

      // Cancelled early (SCO-009 item 2): the phone is back on the scoring screen and the public card on its normal view.
      await countdown.getByRole('button', { name: `Ukončiť oddychový čas: ${nameA}`, exact: true }).click();
      await expect(countdown).toBeHidden();
      await expect(page.getByRole('button', { name: new RegExp(`^${nameA}, sety`) })).toBeVisible();
      await expect(card.timeoutView).toHaveCount(0, { timeout: LIVE_MS });
      await expect(card.current).not.toHaveClass(/table-current-timeout/);
      await expect(card.current).toContainText(nameA);
      await expectTimeoutPlayer(request, s, null);

      // A timeout cancelled early is still used (SCO-009 item 4): A's button is greyed, B's is not.
      await expect(rowA.getByRole('button', { name: `Oddychový čas využitý: ${nameA}, ťuknutím ho vrátiš`, exact: true })).toHaveAttribute('aria-pressed', 'true');
      const rowB = page.getByRole('group', { name: `Oddychový čas a karty: ${nameB}`, exact: true });
      await expect(rowB.getByRole('button', { name: `Oddychový čas: ${nameB}`, exact: true })).toHaveAttribute('aria-pressed', 'false');
    } finally {
      await spectator.close();
    }
  });

  test('SCO-009 AC1, AC2, AC8: at 1920x1080 the TV card switches to the timeout view of the named player and back to the match when the timeout is cancelled', async ({
    page,
  }, testInfo) => {
    test.skip(!testInfo.project.name.startsWith('tv'), 'TV size only');
    test.setTimeout(120_000);
    const s = stack!;
    const request = page.context().request;
    expect(page.viewportSize()).toEqual({ width: 1920, height: 1080 });

    // The referee is driven through the real API here; the phone countdown is checked in the phone test.
    await refereeSignInByApi(request, s);
    const started = await startHeadMatch(request, s);
    const nameB = started.match.playerB.name;

    await page.goto(`${s.web}/t/current/tv`);
    const card = page.locator(`article.tv-court-card[data-table-id="${TABLE}"]`);
    await expect(card).toHaveAttribute('data-state', 'in_play', { timeout: 30_000 });
    await expect(card.locator('.tv-timeout-view')).toHaveCount(0);

    // Player B's timeout starts: the card becomes the timeout view naming B, with the one-minute countdown.
    let seq = started.seq + 1;
    const start = (await referee(request, s, started.match.id, 'timeout/start', { version: started.version, seq, player: 'B' })) as Record<string, unknown>;
    expect(start).toBeTruthy();
    await expect(card).toHaveAttribute('data-state', 'timeout', { timeout: LIVE_MS });
    const view = card.locator('.tv-timeout-view');
    await expect(view).toBeVisible();
    await expect(view.locator('.tv-timeout-who')).toHaveText(nameB);
    await expect(view).toHaveAttribute('aria-label', new RegExp(`^Oddychový čas: ${nameB}, zostáva 0[01]:\\d\\d$`));
    await expect(view).toContainText('ODDYCHOVÝ ČAS');
    await expectTimeoutPlayer(request, s, 'B');

    // Cancelled early: the card is the match in play again, and the snapshot's timeoutPlayer is null.
    seq += 1;
    await referee(request, s, started.match.id, 'timeout/cancel', { version: started.version, seq });
    await expect(card).toHaveAttribute('data-state', 'in_play', { timeout: LIVE_MS });
    await expect(card.locator('.tv-timeout-view')).toHaveCount(0);
    await expect(card.locator('.tv-player-row').filter({ hasText: nameB })).toBeVisible();
    await expectTimeoutPlayer(request, s, null);
  });
});
