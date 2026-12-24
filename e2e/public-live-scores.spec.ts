import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer as createNetServer } from 'node:net';
import { resolve } from 'node:path';
import { expect, test, type APIRequestContext, type BrowserContext, type Page } from '@playwright/test';

// #399: a spectator's phone follows live scores on the public Tables, Matches and Groups tabs (DSH-001 AC2, AC3;
// DSH-002 AC1; DSH-004 AC1). Phone project only (390x844, WebKit). Nothing is faked: each test starts the real server
// (Hono, the live hub on /ws) against a fresh, migrated Postgres database of its own (`createTestDatabase`, PLT-009),
// and a Vite dev server whose /api and /ws proxy points at that server (factory lesson #733). Points, a finished set
// and a finished match go through the referee API. The second test blocks the WebSocket inside the page, so the tabs
// fall back to reading their data again every 3 s (LIV-006). The seed is synthetic (docs/05-slovak.md); the PIN, the
// admin password and the signing secrets are made here for this run only and never printed.

const ROOT = resolve(__dirname, '..');
const PIN = String(100000 + (randomBytes(3).readUIntBE(0, 3) % 900000));
const ADMIN_EMAIL = 'spravca-e2e-verejne@example.test';
const ADMIN_PASSWORD = randomBytes(18).toString('hex');
const REFEREE = 'Dušan Hudák';
const DEVICE = 'e2e-public-referee';
const DIVISION = 'e2e-zeny';
const TABLE = 'e2e-pub-tbl-1';
const NAMES = ['Mária Kováčová', 'Lucia Szabová', 'Zuzana Balážová', 'Katarína Molnárová'];
/** Live scores reach a subscribed screen within about 2 seconds (LIV-008, docs/specs/live.md). */
const LIVE_MS = 2_000;
/** Socket down: the tab reads again every 3 s (LIV-006 AC1); one period plus the read itself. */
const POLL_MS = 3_000 + 2_000;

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

/** One tournament (PIN hash only), one women's division in the pool with four players, and one table. */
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
      age: 31 + i,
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

/** The referee's side of one match: keeps the version and the tap sequence the server hands back. */
class Scorer {
  constructor(
    private readonly request: APIRequestContext,
    private readonly stack: Stack,
    readonly match: RefereeMatch,
    private version: number,
    private seq: number,
  ) {}

  /** One point for a side (SCO-004); resolves with whether the set is over. */
  async tap(player: 'A' | 'B'): Promise<{ setFinished: boolean; points: [number, number] }> {
    const reply = (await referee(this.request, this.stack, this.match.id, 'tap', { version: this.version, seq: this.seq + 1, player })) as {
      tap: { version: number; seq: number; setFinished: boolean; points: [number, number] };
    };
    this.version = reply.tap.version;
    this.seq = reply.tap.seq;
    return reply.tap;
  }

  /** Confirms the finished set (SCO-006 AC2); resolves with whether it won the match. */
  async confirmSet(): Promise<boolean> {
    const reply = (await referee(this.request, this.stack, this.match.id, 'confirm-set', { version: this.version, seq: this.seq + 1 })) as {
      confirm: { version: number; seq: number; matchWon: boolean };
    };
    this.version = reply.confirm.version;
    this.seq = reply.confirm.seq;
    return reply.confirm.matchWon;
  }

  /** Finishes a won match (SCO-007 AC2). */
  async finish(): Promise<{ winner: 'A' | 'B'; sets: [number, number] }> {
    const reply = (await referee(this.request, this.stack, this.match.id, 'finish', { version: this.version, seq: this.seq + 1 })) as {
      finish: { winner: 'A' | 'B'; sets: [number, number] };
    };
    return reply.finish;
  }

  /** Taps one side up to 11 with the other at 0 (an 11:0 set). */
  async winSetToNil(player: 'A' | 'B'): Promise<void> {
    for (let i = 0; i < 11; i += 1) {
      const tap = await this.tap(player);
      expect(tap.setFinished, `point ${i + 1} of the set`).toBe(i === 10);
    }
  }
}

/** Starts and locks the division, signs a referee in with the PIN and starts the head of the table's queue. */
async function startFirstMatch(request: APIRequestContext, s: Stack): Promise<Scorer> {
  await signInAdmin(request, s);
  await admin(request, s, 'POST', `/divisions/${DIVISION}/start`, {});
  await admin(request, s, 'POST', `/divisions/${DIVISION}/lock`, {});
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
  return new Scorer(request, s, head!, started.match.version, started.match.live?.lastTapSeq ?? 0);
}

/** Field names that must never reach a public screen (PRV-001: no age or sex; no contact details or secrets). */
const PRIVATE_KEY = /^(age|sex|gender|birth.*|dateOfBirth|phone|email|.*token.*|.*hash.*)$/i;

function privateKeys(value: unknown, path = '$'): string[] {
  if (Array.isArray(value)) return value.flatMap((v, i) => privateKeys(v, `${path}[${i}]`));
  if (value && typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) =>
      PRIVATE_KEY.test(k) ? [`${path}.${k}`] : privateKeys(v, `${path}.${k}`),
    );
  }
  return [];
}

/** Collects every public JSON answer the pages of `context` receive, to check none carries age or sex. */
function watchPublicAnswers(context: BrowserContext): { leaks: string[]; count: () => number } {
  const leaks: string[] = [];
  let count = 0;
  context.on('response', (res) => {
    const url = new URL(res.url());
    if (!url.pathname.startsWith('/api/public/') || !(res.headers()['content-type'] ?? '').includes('json')) return;
    count += 1;
    void res
      .json()
      .then((body: unknown) => leaks.push(...privateKeys(body, url.pathname)))
      .catch(() => undefined);
  });
  return { leaks, count: () => count };
}

/** The visible words of an age or a sex in Slovak (the admin's labels), as whole words. */
const AGE_OR_SEX_WORDS = /(?<!\p{L})(vek|veku|rokov|roky|pohlavie|muž|žena)(?!\p{L})/iu;

/** Full names shown, and no age or sex on the page (DSH-001 AC3, PRV-001). */
async function expectNamesWithoutAgeOrSex(page: Page, names: string[]) {
  for (const name of names) await expect(page.getByText(name, { exact: true }).first()).toBeVisible();
  const text = await page.locator('body').innerText();
  expect(text).not.toMatch(AGE_OR_SEX_WORDS);
}

/** The three public tabs on three phones of one context, each waiting for its first data. */
async function openTabs(context: BrowserContext, web: string, expectSocket: boolean) {
  const open = async (path: string) => {
    const page = await context.newPage();
    const socket = expectSocket
      ? page.waitForEvent('websocket', { predicate: (ws) => new URL(ws.url()).pathname === '/ws', timeout: 30_000 })
      : null;
    await page.goto(`${web}${path}`);
    if (socket) {
      const ws = await socket;
      const state = { closed: false };
      ws.on('close', () => (state.closed = true));
      return { page, state };
    }
    return { page, state: { closed: false } };
  };
  const [tables, matches, groups] = [await open('/t/current/tables'), await open('/t/current/matches'), await open('/t/current/groups')];
  return { tables, matches, groups };
}

/**
 * The whole run on the three tabs: points on Tables, a finished set on Matches, the finished
 * match in the Groups standings. `within` is the time each change may take after the server answered.
 */
async function followOneMatch(tabs: Awaited<ReturnType<typeof openTabs>>, scorer: Scorer, within: number) {
  const { match } = scorer;
  const tablesPage = tabs.tables.page;
  const card = tablesPage.locator('article.table-card').filter({ has: tablesPage.getByRole('heading', { name: 'STÔL 1' }) });
  const row = tabs.matches.page.locator(`.match-row[data-match-id="${match.id}"]`);
  const scoresA = row.locator('.match-players').nth(0).locator('.match-game-scores b');
  const scoresB = row.locator('.match-players').nth(1).locator('.match-game-scores b');
  const standing = (name: string) => tabs.groups.page.locator('.standings-row').filter({ hasText: name });
  const cells = (name: string) => standing(name).getByRole('cell');

  // Before any point: the match in play at 0:0 on Tables, in play on Matches, nobody has won on Groups.
  await expect(card).toContainText('NAŽIVO', { timeout: 30_000 });
  await expect(card).toContainText(match.playerA.name);
  await expect(card).toContainText(match.playerB.name);
  await expect(card.locator('.table-points')).toHaveText(['0', '0']);
  await expect(row).toHaveAttribute('data-status', 'in_play', { timeout: 30_000 });
  await expect(tabs.groups.page.locator('.standings-row')).toHaveCount(NAMES.length, { timeout: 30_000 });
  // The cells are the player, then Z, P, V, sets and points (DSH-004 item 5).
  for (const name of NAMES) await expect(cells(name).nth(3)).toHaveText('0');

  // Points: each tap shows on the Tables card without a reload. (The match's row on Matches has its own case below.)
  const points: Array<['A' | 'B', number, number]> = [
    ['A', 1, 0],
    ['B', 1, 1],
    ['A', 2, 1],
  ];
  for (const [player, a, b] of points) {
    await scorer.tap(player);
    await expect(card.locator('.table-points')).toHaveText([String(a), String(b)], { timeout: within });
  }

  // Player A takes the set 11:1; once it is confirmed, Matches lists it as a finished set and Tables opens set 2.
  for (let a = 3; a <= 11; a += 1) {
    const tap = await scorer.tap('A');
    expect(tap.setFinished).toBe(a === 11);
  }
  expect(await scorer.confirmSet(), 'one set does not win the match').toBe(false);
  await expect(card.locator('.table-sets')).toHaveText(['1', '0'], { timeout: within });
  await expect(card.locator('.table-points')).toHaveText(['0', '0'], { timeout: within });
  await expect(scoresA.first()).toHaveText('11', { timeout: within });
  await expect(scoresB.first()).toHaveText('1', { timeout: within });
  await scorer.tap('B');
  await expect(card.locator('.table-points')).toHaveText(['0', '1'], { timeout: within });

  // Player A wins every set needed (best of 3, 5 or 7: the server says when the match is won) and the match is
  // finished; the Groups standings then count it.
  await scorer.tap('B'); // 0:2
  // Set 2 is at 0:2: A takes it 11:2 (eleven points in a row).
  for (let a = 1; a <= 11; a += 1) await scorer.tap('A');
  let won = await scorer.confirmSet();
  let setsPlayed = 2;
  while (!won) {
    await scorer.winSetToNil('A');
    won = await scorer.confirmSet();
    setsPlayed += 1;
  }
  const result = await scorer.finish();
  expect(result.winner).toBe('A');
  expect(result.sets).toEqual([setsPlayed, 0]);

  await expect(row).toHaveAttribute('data-status', 'completed', { timeout: within });
  await expect(scoresA).toHaveText(['11', '11', ...Array(setsPlayed - 2).fill('11')], { timeout: within });
  await expect(scoresB).toHaveText(['1', '2', ...Array(setsPlayed - 2).fill('0')], { timeout: within });
  await expect(cells(match.playerA.name).nth(3)).toHaveText('1', { timeout: within });
  await expect(cells(match.playerA.name).nth(4)).toHaveText(`${setsPlayed}–0`, { timeout: within });
  await expect(cells(match.playerB.name).nth(3)).toHaveText('0');
  await expect(cells(match.playerB.name).nth(4)).toHaveText(`0–${setsPlayed}`, { timeout: within });
  await expect(standing(match.playerA.name).locator('b').first()).toHaveText('1', { timeout: within });
  // The Tables card no longer shows the finished match in play.
  await expect(card).not.toContainText('NAŽIVO', { timeout: within });
}

test.describe('DSH-001, DSH-002 and DSH-004: live scores on the public tabs at phone size', () => {
  test('DSH-001 AC2, AC3, DSH-002 AC1, DSH-004 AC1: points on Tables, the finished set on Matches and the finished match in the Groups standings arrive live over the socket within 2 seconds, with full names and never age or sex', async ({
    context,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone-webkit', 'phone size only');
    test.setTimeout(240_000);
    const s = await startStack();
    try {
      expect(testInfo.project.use.viewport).toEqual({ width: 390, height: 844 });
      const answers = watchPublicAnswers(context);
      const scorer = await startFirstMatch(context.request, s);
      const tabs = await openTabs(context, s.web, true);

      await followOneMatch(tabs, scorer, LIVE_MS);

      // The tabs stayed on the live socket the whole time (not the 3 s polling of a dropped one).
      expect(tabs.tables.state.closed || tabs.matches.state.closed || tabs.groups.state.closed, 'the live sockets stayed open').toBe(false);
      await expectNamesWithoutAgeOrSex(tabs.groups.page, NAMES);
      await expectNamesWithoutAgeOrSex(tabs.matches.page, NAMES);
      await expectNamesWithoutAgeOrSex(tabs.tables.page, []);
      expect(answers.count(), 'the tabs read the public API').toBeGreaterThan(0);
      expect(answers.leaks, 'no age, sex, contact detail or secret in a public answer').toEqual([]);
    } finally {
      await s.stop();
    }
  });

  test('DSH-016 AC1, AC5, AC6: the progress card above the tabs is at most 160 px tall, nothing scrolls sideways, and it follows the match that ends', async ({
    context,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone-webkit', 'phone size only');
    test.setTimeout(240_000);
    const s = await startStack();
    try {
      const page = await context.newPage();
      await page.goto(`${s.web}/t/current/matches`);
      const card = page.getByRole('region', { name: 'PRIEBEH TURNAJA' });
      await expect(card).toContainText('Zápasy ešte nezačali', { timeout: 30_000 });
      const scorer = await startFirstMatch(context.request, s);
      const number = (label: string) => card.locator('dt', { hasText: label }).locator('+ dd');
      const played = number('Odohrané zápasy');
      // All four were present at the start (DIV-004 item 6); one mark is taken back, so three stay present (ADM-021).
      const roster = (await (await context.request.get(`${s.web}/api/admin/players`)).json()) as { players: { id: string }[] };
      for (const { id } of roster.players.slice(3)) {
        const res = await context.request.put(`${s.web}/api/admin/players/${id}/arrived`, {
          headers: { 'x-request-id': randomUUID(), origin: s.web },
          data: { arrived: false },
        });
        expect(res.status(), 'take the mark back').toBe(200);
      }
      await page.reload();
      await expect(card.getByRole('progressbar', { name: 'Priebeh turnaja' })).toHaveAttribute('aria-valuenow', '0', { timeout: 30_000 });
      await expect(played).toHaveText('0');
      await expect(number('Prítomní')).toHaveText('3');
      await expect(number('Hrajú')).toHaveText('4');
      await expect(number('Zápasy spolu')).toHaveText('6');

      let won = false;
      while (!won) {
        await scorer.winSetToNil('A');
        won = await scorer.confirmSet();
      }
      await scorer.finish();
      // No reload of the page: the live event of the ended match reads the numbers again.
      await expect(played).toHaveText('1', { timeout: LIVE_MS * 2 });

      // The tallest card: three-digit numbers and the play-off note, which this small division does not cause.
      await card.evaluate((el) => {
        el.querySelectorAll('dd').forEach((dd) => (dd.textContent = '128'));
        const note = document.createElement('p');
        note.className = 'progress-note';
        note.textContent = 'Play-off zápasy pribudnú po skupinách';
        el.append(note);
      });
      expect((await card.boundingBox())!.height).toBeLessThanOrEqual(160);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
    } finally {
      await s.stop();
    }
  });

  test('DSH-001 AC2, LIV-006 AC1: with the WebSocket blocked in the page, Tables, Matches and Groups still follow the score by reading again every 3 seconds', async ({
    context,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone-webkit', 'phone size only');
    test.setTimeout(240_000);
    const s = await startStack();
    try {
      // The browser refuses every socket to /ws: the server is real, only the page cannot reach its live feed.
      let socketsTried = 0;
      await context.routeWebSocket(/\/ws(\?|$)/, (ws) => {
        socketsTried += 1;
        void ws.close();
      });
      const answers = watchPublicAnswers(context);
      const scorer = await startFirstMatch(context.request, s);
      const tabs = await openTabs(context, s.web, false);

      await followOneMatch(tabs, scorer, POLL_MS);

      expect(socketsTried, 'the tabs tried the socket and fell back to polling').toBeGreaterThan(0);
      await expectNamesWithoutAgeOrSex(tabs.groups.page, NAMES);
      expect(answers.leaks, 'no age, sex, contact detail or secret in a public answer').toEqual([]);
    } finally {
      await s.stop();
    }
  });

  // #999: the public fixture lists only finished sets, so the row of the match in play merges the live points of the
  // set in play (it was marked `test.fail()` until that fix).
  test('DSH-001 AC2, DSH-003 AC1: the row of the match in play on Matches follows the points of the set in play within 2 seconds', async ({
    context,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone-webkit', 'phone size only');
    test.setTimeout(180_000);
    const s = await startStack();
    try {
      const scorer = await startFirstMatch(context.request, s);
      const page = await context.newPage();
      await page.goto(`${s.web}/t/current/matches`);
      const row = page.locator(`.match-row[data-match-id="${scorer.match.id}"]`);
      await expect(row).toHaveAttribute('data-status', 'in_play', { timeout: 30_000 });
      const scores = (side: 0 | 1) => row.locator('.match-players').nth(side).locator('.match-game-scores b');
      await scorer.tap('A');
      await expect(scores(0)).toHaveText(['1'], { timeout: LIVE_MS });
      await expect(scores(1)).toHaveText(['0'], { timeout: LIVE_MS });
      await expect(scores(0).first()).toHaveClass(/current-game/);
    } finally {
      await s.stop();
    }
  });
});
