import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer as createNetServer } from 'node:net';
import { resolve } from 'node:path';
import { expect, test, type APIRequestContext, type Page, type TestInfo } from '@playwright/test';

// #1310, #1318: every TV page fits 1920×1080 (DSH-007 AC1, AC3), the group standings split per division into pages of
// whole groups, all shown in the same round with a STRANA x / y pill, and two divisions' brackets show in turn, scaled
// to fit (DSH-007 AC4). TV project only
// (1920x1080, WebKit). Nothing is faked: the spec starts the real server against a fresh, migrated Postgres database of
// its own (`createTestDatabase`, PLT-009) and a Vite dev server whose /api and /ws proxy points at that server (factory
// lesson #733). Two divisions are seeded, 12 tables: a men's division of 44 in 11 groups of 4 (best of 5), which gives
// 22 qualifiers and a large bracket, and a women's division of 6 in one group (best of 7). The admin starts and locks
// both, a referee starts a match on all 12 tables and leaves each in its deciding set, the screen is checked, then every
// group match is played through the referee API, the group pages are walked and both brackets are confirmed, after
// which no group tables are shown. The rotation is stepped with
// Playwright's clock. Names are synthetic (docs/05-slovak.md); the PIN, the admin password and the signing secrets are
// made here for this run only and never printed.

const ROOT = resolve(__dirname, '..');
const PIN = String(100000 + (randomBytes(3).readUIntBE(0, 3) % 900000));
const ADMIN_EMAIL = 'spravca-e2e@example.test';
const ADMIN_PASSWORD = randomBytes(18).toString('hex');
const REFEREE = 'Dušan Hudák';
const DEVICE = 'e2e-tv-fit-referee';
const MEN = 'e2e-muzi';
const WOMEN = 'e2e-zeny';
const TABLES = Array.from({ length: 12 }, (_, i) => `e2e-tbl-${i + 1}`);
const FIRST = ['Jozef', 'Peter', 'Martin', 'Ján', 'Tomáš', 'Dušan', 'Lukáš'];
const LAST = ['Hruška', 'Novák', 'Tomčík', 'Vlček', 'Horváth', 'Varga', 'Kováč'];
/** Strongest first: the earlier name wins every match it plays. */
const MEN_NAMES = FIRST.flatMap((f) => LAST.map((l) => `${f} ${l}`)).slice(0, 44);
// Six, in one group of 6: a division of one group under 6 players has no bracket since #1321 (DIV-005 item 4).
const WOMEN_NAMES = ['Mária Kováčová', 'Lucia Sokolová', 'Zuzana Bieliková', 'Katarína Mlynárová', 'Eva Hudáková', 'Zuzana Kráľová'];
/** #1726: long names for the projector mode's type sizes, the men of the wall tests' own stacks. */
const LONG_NAMES = [
  'Bartolomej Šimončič-Kováčik', 'Adela Jancovicova', 'Maximilián Hruškovič', 'Alexandra Konštantínová-Vlčková', 'Ján Varga',
  'Svetozár Nedorostek', 'Dobromila Podhradská', 'Matej Straca', 'Žofia Čerešňová', 'Gregor Horák', 'Kristína Vlašičová', 'Ľubomír Ďurčanský',
  'Radoslav Trnovec', 'Eva Tóth', 'Miloslava Hudáková', 'Benjamín Kráľ', 'Vladimíra Mlynárová', 'Jozef Hruška', 'Stanislav Bielik', 'Oľga Balážová',
];
const NAMES = [...MEN_NAMES, ...WOMEN_NAMES, ...LONG_NAMES];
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

/**
 * One tournament (PIN hash only), the two divisions in the pool with their players, and 12 tables. The divisions carry
 * their sex rules: since #1317 a start takes every fitting player of other pool divisions (DIV-004 item 3).
 */
function seedRows(tableIds: readonly string[] = TABLES, men: readonly string[] = MEN_NAMES) {
  const player = (divisionId: string, sex: 'M' | 'F') => (name: string, i: number) => ({
    tournamentId: 'current',
    name,
    age: 20 + (i % 30),
    sex,
    personalTokenHash: `e2e-token-hash-not-real-${divisionId}-${i}`,
    divisionId,
    status: 'active',
    source: 'admin',
  });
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
      { id: MEN, tournamentId: 'current', name: 'Muži 18–35', sexRule: 'male', groupSize: 4, qualifiersCount: 2, qualifiersMode: 'per_group', bestOfOverrides: JSON.stringify({ group: 5 }) },
      { id: WOMEN, tournamentId: 'current', name: 'Ženy', sexRule: 'female', groupSize: 6, qualifiersCount: 2, qualifiersMode: 'per_group', bestOfOverrides: JSON.stringify({ group: 7 }) },
    ],
    players: [...men.map(player(MEN, 'M')), ...WOMEN_NAMES.map(player(WOMEN, 'F'))],
    tables: tableIds.map((id, i) => ({ id, tournamentId: 'current', label: String(i + 1) })),
  };
}

/** Starts the database child and resolves with its connection string once the seed is in. */
async function startDatabase(tableIds?: readonly string[], men?: readonly string[]): Promise<{ url: string; child: ChildProcess }> {
  const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', DATABASE_SCRIPT], {
    cwd: resolve(ROOT, 'apps/server'),
    env: { ...process.env, E2E_SEED: JSON.stringify(seedRows(tableIds, men)), E2E_PIN: PIN },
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
async function startStack(tableIds?: readonly string[], men?: readonly string[]): Promise<Stack> {
  const stops: Array<() => Promise<void>> = [];
  const stop = async () => {
    for (const s of stops.reverse()) await s().catch(() => undefined);
  };
  try {
    const database = await startDatabase(tableIds, men);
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

/** A referee posts to one match route with the device id and a fresh request id. */
async function referee(request: APIRequestContext, stack: Stack, matchId: string, action: string, body: Record<string, unknown>) {
  const res = await request.post(`${stack.web}/api/referee/matches/${matchId}/${action}`, {
    headers: { 'x-request-id': randomUUID(), 'x-device-id': DEVICE, origin: stack.web },
    data: { ...body, deviceId: DEVICE },
  });
  expect(res.status(), `${action}`).toBe(200);
  return res.json();
}

interface ListMatch {
  id: string;
  version: number;
  status: 'scheduled' | 'called' | 'in_play';
  stage: string;
  bestOf: number;
  queuePosition: number | null;
  playerA: { id: string; name: string } | null;
  playerB: { id: string; name: string } | null;
}

interface MatchList {
  tables: { id: string; status: string; matches: ListMatch[] }[];
  rest: ListMatch[];
}

const strength = (name: string) => {
  const i = NAMES.indexOf(name);
  expect(i, 'a seeded player').toBeGreaterThanOrEqual(0);
  return i;
};

async function matchList(request: APIRequestContext, stack: Stack): Promise<MatchList> {
  const res = await request.get(`${stack.web}/api/referee/matches`, { headers: { 'x-device-id': DEVICE } });
  expect(res.status(), 'referee match list').toBe(200);
  return (await res.json()) as MatchList;
}

/** A match the referee is scoring: its ids, version, sequence number and the stronger player's side. */
interface Scoring {
  id: string;
  version: number;
  seq: number;
  winner: 'A' | 'B';
  bestOf: number;
}

async function start(request: APIRequestContext, stack: Stack, match: ListMatch): Promise<Scoring> {
  const started = (await referee(request, stack, match.id, 'start', { version: match.version, refereeName: REFEREE, firstServer: 'A' })) as {
    match: { version: number; live: { lastTapSeq: number } | null };
  };
  const winner: 'A' | 'B' = strength(match.playerA!.name) < strength(match.playerB!.name) ? 'A' : 'B';
  return { id: match.id, version: started.match.version, seq: started.match.live?.lastTapSeq ?? 0, winner, bestOf: match.bestOf };
}

async function tap(request: APIRequestContext, stack: Stack, m: Scoring, player: 'A' | 'B', times = 1) {
  for (let i = 0; i < times; i += 1) {
    const res = (await referee(request, stack, m.id, 'tap', { version: m.version, seq: m.seq + 1, player })) as { tap: { version: number; seq: number } };
    ({ version: m.version, seq: m.seq } = res.tap);
  }
}

async function confirmSet(request: APIRequestContext, stack: Stack, m: Scoring) {
  const res = (await referee(request, stack, m.id, 'confirm-set', { version: m.version, seq: m.seq + 1 })) as { confirm: { version: number; seq: number } };
  ({ version: m.version, seq: m.seq } = res.confirm);
}

async function finish(request: APIRequestContext, stack: Stack, m: Scoring) {
  const res = (await referee(request, stack, m.id, 'finish', { version: m.version, seq: m.seq + 1 })) as { finish: { status: string; winner: string } };
  expect(res.finish.status).toBe('completed');
}

const other = (side: 'A' | 'B'): 'A' | 'B' => (side === 'A' ? 'B' : 'A');

/** The largest board: the sets won in turn up to the deciding set, which is left in play at 10:10 (every set column). */
async function playToDecider(request: APIRequestContext, stack: Stack, m: Scoring) {
  for (let set = 1; set < m.bestOf; set += 1) {
    await tap(request, stack, m, set % 2 === 1 ? m.winner : other(m.winner), 11);
    await confirmSet(request, stack, m);
  }
  await tap(request, stack, m, m.winner, 10);
  await tap(request, stack, m, other(m.winner), 10);
}

/** The stronger player takes the deciding set 12:10 and the match is finished. */
async function finishDecider(request: APIRequestContext, stack: Stack, m: Scoring) {
  await tap(request, stack, m, m.winner, 2);
  await confirmSet(request, stack, m);
  await finish(request, stack, m);
}

/** Plays every group match a free table offers, the stronger player winning every set 11:0. */
async function playAllGroups(request: APIRequestContext, stack: Stack): Promise<number> {
  let played = 0;
  for (let round = 0; round < 200; round += 1) {
    const list = await matchList(request, stack);
    const picks: ListMatch[] = [];
    for (const table of list.tables) {
      if (table.status !== 'free') continue;
      const waiting = table.matches
        .filter((m) => (m.status === 'called' || m.status === 'scheduled') && m.playerA && m.playerB && m.stage === 'group')
        .sort((a, b) => (a.queuePosition ?? 99) - (b.queuePosition ?? 99));
      const pick = waiting.find((m) => m.status === 'called') ?? waiting[0];
      if (pick) picks.push(pick);
    }
    if (picks.length === 0) return played;
    for (const pick of picks) {
      // A match finished on one table can move the other queues (RUL-013): read the pick again, and leave it to the
      // next round when it is no longer waiting.
      const now = await matchList(request, stack);
      const fresh = [...now.tables.flatMap((table) => table.matches), ...now.rest].find((m) => m.id === pick.id);
      if (!fresh || (fresh.status !== 'called' && fresh.status !== 'scheduled')) continue;
      const m = await start(request, stack, fresh);
      for (let set = 0; set < Math.ceil(m.bestOf / 2); set += 1) {
        await tap(request, stack, m, m.winner, 11);
        await confirmSet(request, stack, m);
      }
      await finish(request, stack, m);
      played += 1;
    }
  }
  throw new Error('too many matches');
}

/**
 * What a viewer would see cut off at 1920×1080: a page that scrolls, the footer below the screen, a card, a standings
 * card or any part of the bracket outside the room between the title and the footer, or a name wider than its box.
 */
async function overflows(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const root = document.scrollingElement ?? document.documentElement;
    if (root.scrollHeight > vh + 1 || root.scrollWidth > vw + 1) out.push(`the page scrolls (${root.scrollWidth}×${root.scrollHeight})`);
    const footer = document.querySelector('.tv-footer')!.getBoundingClientRect();
    if (footer.bottom > vh + 1 || footer.right > vw + 1) out.push('the footer is off the screen');
    const room = document.querySelector('.tv-fit')!.getBoundingClientRect();
    if (room.bottom > footer.top + 1) out.push('the room runs under the footer');
    const parts = document.querySelectorAll('.tv-fit-inner .tv-court-card, .tv-fit-inner .tv-group-card, .tv-fit-inner .tv-bracket *');
    parts.forEach((el, i) => {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return;
      if (r.left < room.left - 1 || r.right > room.right + 1 || r.top < room.top - 1 || r.bottom > room.bottom + 1) {
        out.push(`${el.className || el.tagName} #${i} is cut off (${Math.round(r.left)},${Math.round(r.top)}–${Math.round(r.right)},${Math.round(r.bottom)})`);
      }
    });
    document.querySelectorAll('.tv-player-name, .tv-standings-player, .tv-queue-players').forEach((el) => {
      if (el.scrollWidth > el.clientWidth + 1) out.push(`text overflows: ${el.className}`);
    });
    return out.slice(0, 10);
  });
}

/**
 * DSH-007 AC7: what is wrong with the progress block of the view on screen: it must show inside the screen, meet
 * neither the title's text nor the pill, and take no room: the cards, and the room the standings pages are split
 * for, have the same size and place with the block taken away.
 */
async function progressProblems(page: Page): Promise<string[]> {
  await expect(page.locator('.tv-progress')).toBeVisible();
  return page.evaluate(() => {
    const out: string[] = [];
    const block = document.querySelector<HTMLElement>('.tv-progress')!;
    const meets = (a: DOMRect, b: DOMRect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    const own = block.getBoundingClientRect();
    if (own.right > window.innerWidth + 1 || own.bottom > window.innerHeight + 1) out.push('the block is off the screen');
    if (block.scrollWidth > block.clientWidth + 1) out.push('the block clips its text');
    const range = document.createRange();
    range.selectNodeContents(document.querySelector('.tv-title h1')!);
    if ([...range.getClientRects()].some((r) => meets(r, own))) out.push('the block meets the title');
    const pill = document.querySelector('.tv-page-pill');
    if (pill && meets(pill.getBoundingClientRect(), own)) out.push('the block meets the page pill');
    const sub = document.createRange();
    sub.selectNodeContents(document.querySelector('.tv-title p')!);
    if (meets(sub.getBoundingClientRect(), own)) out.push('the block meets the subtitle');
    const places = () =>
      [...document.querySelectorAll('.tv-fit, .tv-fit-inner .tv-court-card')].map((el) => {
        const r = el.getBoundingClientRect();
        return [r.x, r.y, r.width, r.height].map(Math.round).join(',');
      });
    const withBlock = places();
    block.style.display = 'none';
    const without = places();
    block.style.display = '';
    if (withBlock.join(';') !== without.join(';')) out.push('the block moves or shrinks the cards');
    return out;
  });
}

/** Moves the mouse over the page's title, so the rotation controls show and no dot is pointed at. */
let nudge = 0;
async function wakeControls(page: Page) {
  nudge = (nudge + 1) % 50;
  await page.mouse.move(300 + nudge, 150);
  await expect(page.locator('.tv-controls')).toHaveAttribute('data-awake', 'true');
}

/**
 * DSH-007 AC14, AC16: what is wrong with the rotation controls on the view on screen: shown, they must stand inside the
 * footer without meeting its other controls or cutting off their own, every control large enough, and the page's room
 * and cards must be exactly where they are without them.
 */
async function controlsProblems(page: Page): Promise<string[]> {
  await wakeControls(page);
  return page.evaluate(() => {
    const out: string[] = [];
    const bar = document.querySelector<HTMLElement>('.tv-controls')!;
    const own = bar.getBoundingClientRect();
    const footer = document.querySelector('.tv-footer')!.getBoundingClientRect();
    if (own.top < footer.top - 1 || own.bottom > footer.bottom + 1) out.push('the controls leave the footer');
    if (Math.abs((own.left + own.right) / 2 - window.innerWidth / 2) > 1) out.push('the controls are not centred');
    document.querySelectorAll('.tv-footer > .tv-exit').forEach((el) => {
      if (el.getBoundingClientRect().left < own.right) out.push(`the controls meet "${el.textContent}"`);
    });
    // The widest the row can get, with many steps, beside the longer label the toggle has in fullscreen.
    const toggle = document.querySelector('.tv-fullscreen');
    if (toggle) {
      const label = [...toggle.childNodes].find((n) => n.nodeType === Node.TEXT_NODE)!;
      const was = label.nodeValue;
      label.nodeValue = 'Zrušiť celú obrazovku';
      bar.style.width = '100%';
      if (toggle.getBoundingClientRect().left < bar.getBoundingClientRect().right) out.push('the widest row meets the fullscreen toggle');
      bar.style.width = '';
      label.nodeValue = was;
    }
    bar.querySelectorAll('button').forEach((el) => {
      const b = el.getBoundingClientRect();
      // The dots get narrower than 44 px only when there are too many for the footer.
      const width = el.matches('.tv-dot') && bar.querySelectorAll('.tv-dot').length > 8 ? 24 : 44;
      if (b.width < width - 0.5 || b.height < 43.5) out.push(`${el.getAttribute('aria-label')} is ${b.width}×${b.height}`);
      if (b.left < own.left - 1 || b.right > own.right + 1) out.push(`${el.getAttribute('aria-label')} is outside the row`);
    });
    const places = () =>
      [...document.querySelectorAll('.tv-fit, .tv-fit-inner .tv-court-card, .tv-fit-inner .tv-bracket')].map((el) => {
        const b = el.getBoundingClientRect();
        return [b.x, b.y, b.width, b.height].map(Math.round).join(',');
      });
    const shown = places();
    bar.style.display = 'none';
    const without = places();
    bar.style.display = '';
    if (shown.join(';') !== without.join(';')) out.push('the controls move or shrink the page');
    return out;
  });
}

/** DSH-007 AC18: what a viewer would see cut off in the projector mode at 1920×1080, on the page on screen. */
async function projectorProblems(page: Page): Promise<string[]> {
  await wakeControls(page);
  return page.evaluate(() => {
    const out: string[] = [];
    const root = document.scrollingElement ?? document.documentElement;
    if (root.scrollHeight > window.innerHeight + 1 || root.scrollWidth > window.innerWidth + 1) out.push('the page scrolls');
    const inside = (el: Element, box: DOMRect) => {
      const r = el.getBoundingClientRect();
      return r.width === 0 || r.height === 0 || (r.left >= box.left - 1 && r.right <= box.right + 1 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1);
    };
    const boxOf = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
    const [header, room, footer] = [boxOf('.tv-header'), boxOf('.tv-fit'), boxOf('.tv-footer')];
    if (header.bottom > room.top + 1 || room.bottom > footer.top + 1 || footer.bottom > window.innerHeight + 1) out.push('the header, the room and the footer meet');
    const within = (selector: string, box: DOMRect) =>
      document.querySelectorAll(selector).forEach((el) => {
        if (!inside(el, box)) out.push(`cut off: ${el.getAttribute('class')} "${el.textContent?.slice(0, 30)}"`);
      });
    within('.tv-fit-inner > *, .tv-wall-card, .tv-group-card, .tv-playoff-match, .tv-playoff-map, .tv-playoff-podium li', room);
    within('.tv-header *', header);
    document.querySelectorAll('.tv-fit-inner :is(.tv-wall-card, .tv-group-card, .tv-playoff-match, .tv-playoff-podium li)').forEach((card) => {
      const box = card.getBoundingClientRect();
      card.querySelectorAll('*:not(.sr-only)').forEach((el) => {
        if (!inside(el, box) || (el instanceof HTMLElement && getComputedStyle(el).display !== 'inline' && el.scrollWidth > el.clientWidth + 1)) out.push(`overflows its card: ${el.getAttribute('class')} "${el.textContent?.slice(0, 30)}"`);
      });
    });
    // The parts of the header stand beside each other, never over each other.
    const parts = [...document.querySelectorAll('.tv-header > *')].map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0);
    parts.slice(1).forEach((r, i) => {
      if (r.left < parts[i]!.right - 1) out.push(`header parts ${i} and ${i + 1} meet`);
    });
    const b = boxOf('.tv-look-toggle');
    if (b.width < 44 || b.height < 44) out.push(`the toggle is ${b.width}×${b.height}`);
    return out.slice(0, 10);
  });
}

/** Opens the TV in the projector mode in both themes and checks every page of the round from its dot; today's look after. */
async function checkProjector(page: Page, web: string, testInfo: TestInfo, label: string) {
  for (const theme of ['dark', 'light']) {
    await page.evaluate((t) => {
      localStorage.setItem('rally-theme', t);
      localStorage.setItem('tv-look:current', 'projector');
    }, theme);
    await page.goto(`${web}/t/current/tv`);
    await expect(page.locator('.tv-wall-card')).toHaveCount(6, { timeout: 30_000 });
    await expect(page.locator('html')).toHaveClass(new RegExp(theme));
    const dots = page.locator('.tv-dot');
    for (let i = 0; i < (await dots.count()); i += 1) {
      await wakeControls(page);
      await dots.nth(i).click();
      await expect(dots.nth(i)).toHaveAttribute('aria-current', 'true');
      await expect.poll(() => projectorProblems(page), { message: `projector ${theme}, ${label}, page ${i + 1}` }).toEqual([]);
      await testInfo.attach(`tv-projector-${theme}-${label}-${i + 1}`, { body: await page.screenshot(), contentType: 'image/png' });
    }
  }
  await page.evaluate(() => {
    localStorage.removeItem('rally-theme');
    localStorage.removeItem('tv-look:current');
  });
}

test.describe('DSH-007: every TV page fits 1920×1080 (#1310, #1318)', () => {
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

  test('DSH-007 AC1, AC3, AC4, AC18: 12 tables in deciding sets, every per-division standings page in one round and two brackets in turn, all within the screen', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'tv-webkit', 'TV size only');
    test.setTimeout(480_000);
    const s = stack!;
    const request = page.context().request;
    expect(page.viewportSize()).toEqual({ width: 1920, height: 1080 });

    await signInAdmin(request, s);
    for (const division of [MEN, WOMEN]) {
      await admin(request, s, 'POST', `/divisions/${division}/start`, {});
      await admin(request, s, 'POST', `/divisions/${division}/lock`, {});
    }
    const signin = await request.post(`${s.web}/api/referee/signin`, { headers: { 'x-device-id': DEVICE, origin: s.web }, data: { pin: PIN } });
    expect(signin.status(), 'referee sign-in').toBe(200);

    // A match in its deciding set on every table: the most set columns each card can have (best of 5 and best of 7).
    const list = await matchList(request, s);
    const heads = list.tables
      .map((table) => table.matches.filter((m) => m.playerA && m.playerB).sort((a, b) => (a.queuePosition ?? 99) - (b.queuePosition ?? 99))[0])
      .filter((m): m is ListMatch => Boolean(m));
    expect(heads, 'a match dealt to every table').toHaveLength(12);
    const scoring: Scoring[] = [];
    for (const first of heads) {
      // Each start can move the other queues (RUL-013) and so their versions: read the match again just before it.
      const now = await matchList(request, s);
      const fresh = [...now.tables.flatMap((table) => table.matches), ...now.rest].find((m) => m.id === first.id) ?? first;
      const m = await start(request, s, fresh);
      await playToDecider(request, s, m);
      scoring.push(m);
    }

    // The tables: 12 tables are two pages of 6 (DSH-007 AC3); each fits the screen (AC1).
    await page.clock.install();
    await page.goto(`${s.web}/t/current/tv`);
    await expect(page.locator('article.tv-court-card[data-state="in_play"]')).toHaveCount(6, { timeout: 30_000 });
    await expect(page.locator('.tv-row-set-live').first()).toBeVisible();
    await expect(page.locator('.tv-page-pill')).toHaveText('STRANA 1 / 2');
    expect(await overflows(page), 'table page 1').toEqual([]);
    expect(await progressProblems(page), 'progress on table page 1').toEqual([]);
    expect(await controlsProblems(page), 'controls on table page 1').toEqual([]);
    await testInfo.attach('tv-tables-page-1', { body: await page.screenshot(), contentType: 'image/png' });
    await page.clock.fastForward(15_000);
    await expect(page.locator('.tv-page-pill')).toHaveText('STRANA 2 / 2');
    await expect(page.locator('article.tv-court-card[data-state="in_play"]')).toHaveCount(6);
    expect(await overflows(page), 'table page 2').toEqual([]);
    expect(await progressProblems(page), 'progress on table page 2').toEqual([]);
    expect(await controlsProblems(page), 'controls on table page 2').toEqual([]);
    await testInfo.attach('tv-tables-page-2', { body: await page.screenshot(), contentType: 'image/png' });

    // DSH-007 AC1 (#1310): the footer's own two controls; the fullscreen toggle only where the browser supports it.
    const footer = page.locator('footer.tv-footer');
    await expect(footer.getByRole('link', { name: 'Späť na turnaj' })).toBeVisible();
    const supported = await page.evaluate(() => Boolean(document.fullscreenEnabled));
    await expect(page.locator('main.tv-mode button:not(.tv-controls button, .tv-header-toggles button)')).toHaveCount(supported ? 1 : 0);
    if (supported) await expect(footer.getByRole('button', { name: 'Na celú obrazovku' })).toBeVisible();

    // DSH-007 AC18: the same in the projector mode, both themes: the fullest cards.
    await checkProjector(page, s.web, testInfo, 'deciding-sets');

    // Every group match is played; the brackets are confirmed after the group pages have been walked.
    for (const m of scoring) await finishDecider(request, s, m);
    // 11 groups of 4 (66 matches) and one group of 6 (15), less the 12 already finished.
    expect(await playAllGroups(request, s)).toBe(66 + 15 - 12);
    // A fresh screen: tables 2 min, then every standings page for 20 s each (#1318). Walk them page by page and note
    // what each standings slot shows; no bracket is confirmed yet, so the tables follow the last page.
    await page.goto(`${s.web}/t/current/tv`);
    await expect(page.locator('article.tv-court-card').first()).toBeVisible({ timeout: 30_000 });
    const main = page.locator('main.tv-mode');
    const pill = page.locator('.tv-page-pill');
    const title = page.getByRole('heading', { level: 1 });
    const shown: Array<{ division: string; groups: string[]; title: string; pill: string }> = [];
    let roomHeight = 0;
    await page.clock.fastForward(125_000);
    for (let i = 0; i < 20; i += 1) {
      await expect(main).toHaveAttribute('data-view', i === 0 ? 'standings' : /standings|tables/);
      if ((await main.getAttribute('data-view')) !== 'standings') break;
      const standings = page.locator('.tv-fit-inner .tv-standings');
      await expect(standings).toHaveCount(1);
      if (i === 0) roomHeight = await page.locator('.tv-fit').evaluate((el) => el.getBoundingClientRect().height);
      shown.push({
        division: (await standings.getAttribute('data-division-id')) ?? '',
        groups: await page.locator('.tv-group-card').evaluateAll((cards) => cards.map((c) => c.getAttribute('data-group-id') ?? '')),
        title: (await title.textContent()) ?? '',
        pill: (await pill.textContent()) ?? '',
      });
      expect(await overflows(page), `standings page ${i + 1}`).toEqual([]);
      expect(await progressProblems(page), `progress on standings page ${i + 1}`).toEqual([]);
      expect(await controlsProblems(page), `controls on standings page ${i + 1}`).toEqual([]);
      await testInfo.attach(`tv-standings-page-${i + 1}`, { body: await page.screenshot(), contentType: 'image/png' });
      await page.clock.fastForward(20_000);
    }

    // DSH-007 AC4 (#1318): 12 groups over two divisions need more than one page; every page comes up in this one round,
    // before the bracket, and together they show every group exactly once.
    const n = shown.length;
    expect(n).toBeGreaterThan(2);
    const all = shown.flatMap((p) => p.groups);
    expect(new Set(all).size).toBe(all.length);
    expect(all).toHaveLength(12);
    // Each page holds one division's groups, headed with its name; the divisions come in the screen's order (here
    // both start at age 0 for any sex, so by name: Muži 18–35, then Ženy).
    expect(shown.map((p) => p.division)).toEqual([...Array(n - 1).fill(MEN), WOMEN]);
    expect(shown.slice(0, n - 1).every((p) => p.title === 'Muži 18–35 — skupiny')).toBe(true);
    expect(shown[n - 1]!.title).toBe('Ženy — skupiny');
    expect(shown[n - 1]!.groups).toHaveLength(1);
    // DSH-007 AC3, AC4: the STRANA x / y pill counts the standings pages across the divisions.
    expect(shown.map((p) => p.pill)).toEqual(shown.map((_, i) => `STRANA ${i + 1} / ${n}`));

    // DSH-007 AC18: every standings page in the projector mode.
    await checkProjector(page, s.web, testInfo, 'standings');

    // DSH-007 AC4 (#1503): with both brackets confirmed no group tables are left; each round is the tables, then one
    // division's bracket for 40 s, in turn.
    for (const division of [MEN, WOMEN]) {
      const playoffs = `/api/admin/playoffs/${division}`;
      const get = async () => (await (await request.get(`${s.web}${playoffs}/bracket-preview`)).json()) as { canConfirm: boolean; blocker: string | null; version: string | null; defaultMode: string };
      let preview = await get();
      if (!preview.canConfirm) {
        await admin(request, s, 'POST', `/playoffs/${division}/seed-draw`, {});
        preview = await get();
      }
      expect(preview.canConfirm, `bracket preview blocker: ${preview.blocker}`).toBe(true);
      await admin(request, s, 'POST', `/playoffs/${division}/bracket`, { mode: preview.defaultMode, version: preview.version });
    }

    await page.goto(`${s.web}/t/current/tv`);
    await expect(page.locator('article.tv-court-card').first()).toBeVisible({ timeout: 30_000 });
    await page.clock.fastForward(125_000);
    const round = 120_000 + 40_000;
    const bracketDivisions: string[] = [];
    for (let r = 0; r < 3; r += 1) {
      await expect(main).toHaveAttribute('data-view', 'bracket');
      const bracket = page.locator('.tv-bracket');
      await expect(bracket).toBeVisible();
      await expect(pill).toHaveCount(0);
      await expect(page.locator('.tv-group-card')).toHaveCount(0);
      // #1318: the pill's room is kept without a pill, so the room (and the number of standings pages) never changes.
      // (Sub-pixel differences come from the heading's glyphs, not from the pill.)
      expect(Math.abs((await page.locator('.tv-fit').evaluate((el) => el.getBoundingClientRect().height)) - roomHeight)).toBeLessThan(1);
      bracketDivisions.push((await bracket.getAttribute('data-division-id')) ?? '');
      expect(await overflows(page), `bracket round ${r + 1}`).toEqual([]);
      expect(await progressProblems(page), `progress on bracket round ${r + 1}`).toEqual([]);
      expect(await controlsProblems(page), `controls on bracket round ${r + 1}`).toEqual([]);
      await testInfo.attach(`tv-bracket-round-${r + 1}`, { body: await page.screenshot(), contentType: 'image/png' });
      await page.clock.fastForward(round);
    }
    expect(bracketDivisions.slice(0, 2).sort()).toEqual([MEN, WOMEN].sort());
    expect(bracketDivisions[2]).toBe(bracketDivisions[0]);

    // DSH-007 AC18: the large bracket in the projector mode.
    await checkProjector(page, s.web, testInfo, 'bracket');
    // The other division's bracket has its turn in the next round (a key from the last step), and its parts fit too.
    await page.evaluate(() => localStorage.setItem('tv-look:current', 'projector'));
    await page.goto(`${s.web}/t/current/tv`);
    await expect(page.locator('.tv-wall-card').first()).toBeVisible({ timeout: 30_000 });
    const turns = new Set<string>();
    for (let i = 0; i < 12; i += 1) {
      await page.keyboard.press('ArrowRight');
      const playoff = page.locator('.tv-fit-inner > .tv-playoff');
      if ((await main.getAttribute('data-view')) !== 'bracket') continue;
      await expect(playoff).toBeVisible();
      turns.add((await playoff.getAttribute('data-division-id')) ?? '');
      await expect.poll(() => projectorProblems(page), { message: `projector, bracket step ${i + 1}` }).toEqual([]);
    }
    expect([...turns].sort()).toEqual([MEN, WOMEN].sort());

    // The same on smaller projectors.
    for (const [width, height] of [[1280, 720], [1536, 864]] as const) {
      await page.setViewportSize({ width, height });
      await page.goto(`${s.web}/t/current/tv`);
      await expect(page.locator('.tv-wall-card').first()).toBeVisible({ timeout: 30_000 });
      const dots = page.locator('.tv-dot');
      for (let i = 0; i < (await dots.count()); i += 1) {
        await wakeControls(page);
        await dots.nth(i).click();
        await expect.poll(() => projectorProblems(page), { message: `projector at ${width}×${height}, page ${i + 1}` }).toEqual([]);
      }
    }
  });
});

interface WallSizes {
  figures: Record<'points' | 'sets' | 'number' | 'names' | 'small', number[]>;
  scale: string | undefined;
  problems: string[];
}

/** #1726: the sizes on screen (the TV's scale counted in) of a card's texts, and any that leave their row or pale. */
async function wallSizes(page: Page): Promise<WallSizes> {
  return page.evaluate(() => {
    const problems: string[] = [];
    const scale = Number(document.querySelector<HTMLElement>('.tv-fit')!.dataset.scale);
    const sizes = (selector: string) => [...document.querySelectorAll(selector)].map((el) => parseFloat(getComputedStyle(el).fontSize) * scale);
    document.querySelectorAll('.tv-wall-row, .tv-wall-timeout-band').forEach((row) => {
      const box = row.getBoundingClientRect();
      let left = box.left;
      // The digits are 0.7 of their size tall; their box is stretched to the row, so it says nothing about them.
      row.querySelectorAll('.tv-wall-points').forEach((el) => {
        if (0.72 * parseFloat(getComputedStyle(el).fontSize) > el.clientHeight) problems.push(`the points leave their box: ${el.clientHeight}`);
      });
      const [dot, sets] = [row.querySelector('.tv-wall-serve')?.getBoundingClientRect(), row.querySelector('.tv-wall-sets')];
      if (dot && sets) {
        const digit = sets.getBoundingClientRect();
        if (dot.right > digit.left && dot.bottom > digit.top + 0.06 * parseFloat(getComputedStyle(sets).fontSize) + 1) problems.push('the serve dot meets the sets won');
      }
      row.querySelectorAll('.tv-wall-fit-text, .tv-wall-sets, .tv-wall-points, .tv-wall-countdown').forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.top < box.top - 4 || r.bottom > box.bottom + 4) problems.push(`leaves its row: "${el.textContent}" ${Math.round(r.height)} > ${Math.round(box.height)}`);
        if (r.left < left - 1 || r.right > box.right + 1) problems.push(`meets its neighbour: "${el.textContent}"`);
        left = r.right;
      });
    });
    document.querySelectorAll('.tv-wall-number').forEach((block) => {
      const box = block.getBoundingClientRect();
      [...block.children].forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.top < box.top - 1 || r.bottom > box.bottom + 1) problems.push(`the number's block is too low for "${block.textContent}"`);
      });
    });
    const pale = getComputedStyle(document.querySelector('.tv-wall-body')!).getPropertyValue('--projector-faint').trim();
    if (!pale) problems.push('the faint colour is not known');
    const probe = document.body.appendChild(document.createElement('i'));
    probe.style.color = pale;
    const faint = getComputedStyle(probe).color;
    probe.remove();
    document.querySelectorAll('.tv-wall-line *, .tv-wall-queue *').forEach((el) => {
      if (getComputedStyle(el).color === faint) problems.push(`a small text is pale: "${el.textContent}"`);
    });
    document.querySelectorAll('.tv-wall-body').forEach((body) => {
      let top = body.getBoundingClientRect().top;
      [...body.children].forEach((part) => {
        const r = part.getBoundingClientRect();
        if (r.height === 0) return; // not shown
        if (r.top < top - 1) problems.push(`parts of a card meet: ${part.className}`);
        top = r.bottom;
      });
      body.querySelectorAll('.tv-wall-line, .tv-wall-queue').forEach((line) => {
        if (Number(getComputedStyle(line).fontWeight) < 700) problems.push('a small line is not bold');
        if (getComputedStyle(line).color !== getComputedStyle(document.querySelector('.tv-wall-body')!).color) problems.push('a small line is pale');
      });
    });
    return {
      figures: {
        points: sizes('.tv-wall-points'),
        sets: sizes('.tv-wall-sets'),
        number: sizes('.tv-wall-label'),
        names: sizes('.tv-wall-player'),
        small: sizes('.tv-wall-line, .tv-wall-line > span:not(.sr-only), .tv-wall-queue, .tv-wall-queue *, .tv-wall-word'),
      },
      scale: String(scale),
      problems: problems.slice(0, 10),
    };
  });
}

// #1726: "a poor data projector, 15 m away": what item 18 sets for 6 tables; 2 and 4 tables are at least as large.
test.describe('DSH-007 AC18: the projector mode reads from 15 m (#1726)', () => {
  const LEAST = { points: 110, sets: 90, number: 120, names: 44, small: 28 };
  for (const count of [6, 4, 2]) {
    test(`DSH-007 AC18, AC1: with ${count} tables and long names the figures, the names and the small lines keep their sizes, and nothing is cut off`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== 'tv-webkit', 'TV size only');
      test.setTimeout(180_000);
      const s = await startStack(TABLES.slice(0, count), LONG_NAMES);
      try {
        const request = page.context().request;
        const open = async (theme: string) => {
          await page.evaluate((t) => {
            localStorage.setItem('rally-theme', t);
            localStorage.setItem('tv-look:current', 'projector');
          }, theme);
          await page.goto(`${s.web}/t/current/tv`);
          await expect(page.locator('.tv-wall-card')).toHaveCount(count, { timeout: 30_000 });
          await expect(page.locator('html')).toHaveClass(new RegExp(theme));
          await page.evaluate(() => document.fonts.ready);
        };
        const check = async (shows: string) => {
          await expect.poll(() => projectorProblems(page), { message: shows }).toEqual([]);
          const { figures, problems } = await wallSizes(page);
          expect(problems, shows).toEqual([]);
          for (const key of Object.keys(LEAST) as (keyof typeof LEAST)[]) {
            if (figures[key].length > 0) expect(Math.min(...figures[key]), `${shows}: ${key}`).toBeGreaterThanOrEqual(LEAST[key]);
          }
          await testInfo.attach(`tv-wall-${count}-${shows}`, { body: await page.screenshot(), contentType: 'image/png' });
          return figures;
        };

        // Free tables, before any match.
        await page.goto(`${s.web}/t/current/tv`);
        // Loaded in full first: WebKit gives up a page that is opened while the one before it still loads.
        await expect(page.locator('article.tv-court-card')).toHaveCount(count, { timeout: 30_000 });
        await open('dark');
        await expect(page.locator('.tv-wall-free')).toHaveCount(count);
        await check('free');
        const free = await page.locator('.tv-wall-free').evaluateAll((els) => els.map((el) => parseFloat(getComputedStyle(el).fontSize)));
        expect(Math.min(...free)).toBeGreaterThanOrEqual(56);

        await signInAdmin(request, s);
        for (const division of [MEN, WOMEN]) {
          await admin(request, s, 'POST', `/divisions/${division}/start`, {});
          await admin(request, s, 'POST', `/divisions/${division}/lock`, {});
        }
        const signin = await request.post(`${s.web}/api/referee/signin`, { headers: { 'x-device-id': DEVICE, origin: s.web }, data: { pin: PIN } });
        expect(signin.status(), 'referee sign-in').toBe(200);
        const started: Scoring[] = [];
        for (const id of TABLES.slice(0, count)) {
          const table = (await matchList(request, s)).tables.find((x) => x.id === id)!;
          const first = table.matches.filter((m) => m.playerA && m.playerB).sort((a, b) => (a.queuePosition ?? 99) - (b.queuePosition ?? 99))[0];
          expect(first, `a match dealt to ${id}`).toBeTruthy();
          const m = await start(request, s, first!);
          await playToDecider(request, s, m);
          started.push(m);
        }
        for (const theme of ['dark', 'light']) {
          await open(theme);
          await expect(page.locator('.tv-wall-card[data-state="in_play"]')).toHaveCount(count);
          const figures = await check(`deciding-sets-${theme}`);
          for (const key of ['points', 'sets', 'names'] as const) expect(figures[key], key).toHaveLength(2 * count);
          expect(figures.number).toHaveLength(count);
          expect(figures.small.length).toBeGreaterThan(4 * count);
          // A name that is not long has at least 56 px (none may be on the tables: the draw is random).
          const short = await page.locator('.tv-wall-player').evaluateAll((els) => els.filter((el) => el.textContent!.length <= 12).map((el) => parseFloat(getComputedStyle(el).fontSize)));
          for (const size of short) expect(size).toBeGreaterThanOrEqual(56);
        }

        // A time-out on the first table: its band fits under the names, which keep their size.
        const m = started[0]!;
        await referee(request, s, m.id, 'timeout/start', { version: m.version, seq: m.seq + 1, player: 'A' });
        await open('dark');
        await expect(page.locator('.tv-wall-timeout-band')).toBeVisible();
        await check('time-out');

        // A phone: the card keeps its shape and its content stays inside.
        await page.setViewportSize({ width: 390, height: 844 });
        await expect.poll(async () => (await wallSizes(page)).problems, { message: 'phone' }).toEqual([]);
      } finally {
        await s.stop();
      }
    });
  }
});

test.describe('DSH-007 AC7: the progress block takes no room from the table cards', () => {
  for (const count of [1, 6, 7, 12]) {
    test(`DSH-007 AC7: with ${count} tables every card keeps its size and place, and the longest title does not meet the block`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== 'tv-webkit', 'TV size only');
      test.setTimeout(180_000);
      const s = await startStack(TABLES.slice(0, count));
      const check = async (shows: string) => {
        await page.goto(`${s.web}/t/current/tv`);
        await expect(page.locator('article.tv-court-card').first()).toBeVisible({ timeout: 30_000 });
        await expect(page.locator('.tv-progress')).toContainText(shows);
        expect(await progressProblems(page), shows).toEqual([]);
        expect(await overflows(page), shows).toEqual([]);
        await page.locator('.tv-title h1').evaluate((h1) => {
          h1.textContent = 'Ženy od 65 rokov a staršie, začiatočníčky a mierne pokročilé — skupiny';
        });
        expect(await progressProblems(page), `${shows}, the longest title`).toEqual([]);
      };
      try {
        await check('Zápasy ešte nezačali');
        // With matches the block shows its bar, and the cards their queues.
        const request = page.context().request;
        await signInAdmin(request, s);
        for (const division of [MEN, WOMEN]) {
          await admin(request, s, 'POST', `/divisions/${division}/start`, {});
          await admin(request, s, 'POST', `/divisions/${division}/lock`, {});
        }
        await check('0 / 81 zápasov');
      } finally {
        await s.stop();
      }
    });
  }
});

test.describe('DSH-007: the rotation controls (#1626)', () => {
  test('DSH-007 AC8 to AC16: dots, preview, pause, page time, hiding, keys and a reload on the TV', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'tv-webkit', 'TV size only');
    test.setTimeout(180_000);
    const s = await startStack();
    try {
      const request = page.context().request;
      await signInAdmin(request, s);
      for (const division of [MEN, WOMEN]) {
        await admin(request, s, 'POST', `/divisions/${division}/start`, {});
        await admin(request, s, 'POST', `/divisions/${division}/lock`, {});
      }
      const saves: string[] = [];
      page.on('request', (r) => {
        if (r.method() !== 'GET') saves.push(`${r.method()} ${r.url()}`);
      });
      await page.clock.install();
      await page.goto(`${s.web}/t/current/tv`);
      const bar = page.locator('.tv-controls');
      const title = page.getByRole('heading', { level: 1 });
      const badge = page.getByText('POZASTAVENÉ', { exact: true });
      const time = bar.locator('.tv-time');
      const women = bar.getByRole('button', { name: /^Prejsť na: Ženy — skupiny, strana/ });
      await expect(women).toBeAttached({ timeout: 30_000 });
      const steps = await bar.locator('.tv-dot').count();
      expect(steps).toBeGreaterThan(3);
      expect(await controlsProblems(page)).toEqual([]);

      // AC9: the preview is the real page, inside the screen, and moves nothing.
      await women.hover();
      const preview = bar.locator('.tv-preview');
      await expect(preview.locator('.tv-group-card')).toHaveCount(1);
      await expect(preview).toContainText('Mária Kováčová');
      const box = (await preview.boundingBox())!;
      expect(box.x).toBeGreaterThan(0);
      expect(box.y).toBeGreaterThan(0);
      expect(box.x + box.width).toBeLessThan(1920);
      await expect(title).toHaveText('Práve pri stole');
      await testInfo.attach('tv-controls-preview', { body: await page.screenshot(), contentType: 'image/png' });

      // AC9, AC10: a click opens the page; Space then pauses, although a button was clicked last.
      await women.click();
      await expect(title).toHaveText('Ženy — skupiny');
      await page.keyboard.press('Space');
      await expect(badge).toBeVisible();
      await page.clock.fastForward(60_000);
      await expect(title).toHaveText('Ženy — skupiny');
      expect(await controlsProblems(page), 'paused').toEqual([]);
      expect(await progressProblems(page), 'paused').toEqual([]);
      await testInfo.attach('tv-controls-paused', { body: await page.screenshot(), contentType: 'image/png' });

      // AC11, AC12: the standings for 30 s, then hidden.
      await bar.getByRole('button', { name: /^\+10 s/ }).click();
      await expect(time).toHaveText('30 s');
      await wakeControls(page);
      await bar.getByRole('button', { name: /^Skryť stranu z rotácie/ }).click();
      await expect(title).toHaveText('Práve pri stole');
      await expect(bar.locator('.tv-dot[data-hidden="true"]')).toHaveCount(steps - 1);
      await expect(bar.getByRole('button', { name: /^Skryť stranu z rotácie/ })).toBeDisabled();

      // AC13: a reload runs, with the same settings, and nothing was sent.
      await page.goto(`${s.web}/t/current/tv`);
      await expect(bar.locator('.tv-dot[data-hidden="true"]')).toHaveCount(steps - 1, { timeout: 30_000 });
      await expect(badge).toHaveCount(0);
      await wakeControls(page);
      await bar.locator('.tv-dot').last().click();
      await expect(title).toHaveText('Ženy — skupiny');
      await expect(time).toHaveText('30 s');
      await bar.getByRole('button', { name: /^Vrátiť stranu do rotácie/ }).click();
      await expect(bar.locator('.tv-dot[data-hidden="true"]')).toHaveCount(0);
      expect(saves).toEqual([]);

      // AC15: the arrows; AC14: the controls fade 5 s after the last key or move.
      await page.keyboard.press('ArrowRight');
      await expect(title).toHaveText('Práve pri stole');
      await expect(bar).toHaveAttribute('data-awake', 'true');
      await page.clock.fastForward(6_000);
      await expect(bar).toHaveAttribute('data-awake', 'false');
      await expect(bar).toHaveCSS('opacity', '0');
      await expect(bar).toHaveCSS('pointer-events', 'none');

      // AC14: a press on the faded-out controls only shows them.
      const touch = await (await page.context().browser()!.newContext({ viewport: { width: 1920, height: 1080 }, hasTouch: true })).newPage();
      await touch.goto(`${s.web}/t/current/tv`);
      await expect(touch.locator('.tv-dot')).toHaveCount(steps, { timeout: 30_000 });
      const pause = (await touch.locator('.tv-controls').getByRole('button', { name: 'Pozastaviť' }).boundingBox())!;
      const [x, y] = [pause.x + pause.width / 2, pause.y + pause.height / 2];
      await touch.touchscreen.tap(x, y);
      await expect(touch.locator('.tv-controls')).toHaveAttribute('data-awake', 'true');
      await expect(touch.getByText('POZASTAVENÉ', { exact: true })).toHaveCount(0);
      await touch.touchscreen.tap(x, y);
      await expect(touch.getByText('POZASTAVENÉ', { exact: true })).toBeVisible();
      await touch.context().close();

      // AC16: on a narrower screen the row stands above the footer, inside the screen.
      await page.setViewportSize({ width: 1280, height: 720 });
      await wakeControls(page);
      const narrow = (await bar.boundingBox())!;
      const footer = (await page.locator('.tv-footer').boundingBox())!;
      expect(narrow.y + narrow.height).toBeLessThanOrEqual(footer.y + 1);
      expect(narrow.x).toBeGreaterThanOrEqual(0);
      expect(narrow.x + narrow.width).toBeLessThanOrEqual(1280);
      expect(await overflows(page), '1280×720').toEqual([]);

      // AC16: with reduced motion nothing slides or fades.
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await expect(bar).toHaveCSS('transition-duration', '0s');
      await expect(bar.locator('.tv-dot-fill')).toHaveCSS('transition-duration', '0s');
    } finally {
      await s.stop();
    }
  });
});
