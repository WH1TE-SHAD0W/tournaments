import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer as createNetServer } from 'node:net';
import { resolve } from 'node:path';
import { expect, test, type APIRequestContext } from '@playwright/test';

// #441: one division from its groups to the final placings (BRK-001 AC1, AC3; BRK-004 AC1, AC3; BRK-005 AC1, AC2;
// BRK-006 AC1). Phone project only (390x844, WebKit). Nothing is faked: the spec starts the real server against a fresh,
// migrated Postgres database of its own (`createTestDatabase`, PLT-009) and a Vite dev server whose /api and /ws proxy
// points at that server (factory lesson #733). The division is seeded; the admin starts it and locks the groups, a
// referee plays every match through the referee API (start, taps, confirm-set, finish), the admin confirms the bracket,
// the playoffs are played the same way, and the admin screen shows the places. The stronger player wins every match
// (the earlier name in NAMES), so the outcome is known. Names are synthetic (docs/05-slovak.md); the PIN, the admin
// password and the signing secrets are made here for this run only and never printed.

const ROOT = resolve(__dirname, '..');
const PIN = String(100000 + (randomBytes(3).readUIntBE(0, 3) % 900000));
const ADMIN_EMAIL = 'spravca-e2e@example.test';
const ADMIN_PASSWORD = randomBytes(18).toString('hex');
const REFEREE = 'Dušan Hudák';
const DEVICE = 'e2e-placings-referee';
const DIVISION = 'e2e-muzi-36';
const TABLES = ['e2e-tbl-1', 'e2e-tbl-2'];
/** Strongest first: the earlier name wins every match it plays. */
const NAMES = ['Jozef Horváth', 'Peter Novák', 'Martin Tóth', 'Ján Varga', 'Tomáš Blaho', 'Dušan Kováč'];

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

/** One tournament (PIN hash only), one division in the pool with six players, and two tables. */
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
    // Groups of three, the top two of each group advance (BRK-002), the bracket in mode byes (BRK-004).
    divisions: [{ id: DIVISION, tournamentId: 'current', name: 'Muži 36–65', groupSize: 3, qualifiersCount: 2, qualifiersMode: 'per_group' }],
    players: NAMES.map((name, i) => ({
      tournamentId: 'current',
      name,
      age: 40 + i,
      sex: 'M',
      personalTokenHash: `e2e-token-hash-not-real-${i}`,
      divisionId: DIVISION,
      status: 'active',
      source: 'admin',
    })),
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

/**
 * Plays every match a free table offers, one at a time, the way a referee does: start it, tap 11 points for the stronger
 * player in each set, confirm each set and finish the match. Returns how many matches of `stage` were played.
 */
async function playAll(request: APIRequestContext, stack: Stack, stage: 'group' | 'playoff'): Promise<number> {
  let played = 0;
  for (let round = 0; round < 50; round += 1) {
    const res = await request.get(`${stack.web}/api/referee/matches`, { headers: { 'x-device-id': DEVICE } });
    expect(res.status(), 'referee match list').toBe(200);
    const list = (await res.json()) as MatchList;
    let pick: ListMatch | undefined;
    for (const table of list.tables) {
      if (table.status !== 'free') continue;
      const waiting = table.matches
        .filter((m) => (m.status === 'called' || m.status === 'scheduled') && m.playerA && m.playerB && m.stage === stage)
        .sort((a, b) => (a.queuePosition ?? 99) - (b.queuePosition ?? 99));
      pick = waiting.find((m) => m.status === 'called') ?? waiting[0];
      if (pick) break;
    }
    if (!pick) return played;
    await playMatch(request, stack, pick);
    played += 1;
  }
  throw new Error('too many matches');
}

async function playMatch(request: APIRequestContext, stack: Stack, match: ListMatch): Promise<void> {
  const winner: 'A' | 'B' = strength(match.playerA!.name) < strength(match.playerB!.name) ? 'A' : 'B';
  const needed = Math.ceil(match.bestOf / 2);
  const started = (await referee(request, stack, match.id, 'start', { version: match.version, refereeName: REFEREE, firstServer: 'A' })) as {
    match: { version: number; live: { lastTapSeq: number } | null };
  };
  let version = started.match.version;
  let seq = started.match.live?.lastTapSeq ?? 0;
  for (let set = 1; set <= needed; set += 1) {
    for (let point = 0; point < 11; point += 1) {
      const tap = (await referee(request, stack, match.id, 'tap', { version, seq: seq + 1, player: winner })) as { tap: { version: number; seq: number } };
      ({ version, seq } = tap.tap);
    }
    const confirm = (await referee(request, stack, match.id, 'confirm-set', { version, seq: seq + 1 })) as { confirm: { version: number; seq: number } };
    ({ version, seq } = confirm.confirm);
  }
  const finish = (await referee(request, stack, match.id, 'finish', { version, seq: seq + 1 })) as { finish: { status: string; winner: string } };
  expect(finish.finish.status).toBe('completed');
  expect(finish.finish.winner).toBe(winner);
}

test.describe('BRK-001, BRK-004, BRK-005, BRK-006: a division from its groups to the final placings', () => {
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

  test('BRK-001 AC1, AC3, BRK-004 AC1, AC3, BRK-005 AC1, AC2, BRK-006 AC1: group matches and playoffs played through the API, the bracket confirmed, and the admin screen shows places 1 to 4', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone-webkit', 'phone size only');
    test.setTimeout(240_000);
    const s = stack!;
    const request = page.context().request;
    const playoffs = `/api/admin/playoffs/${DIVISION}`;
    const get = async (path: string) => {
      const res = await request.get(`${s.web}${path}`);
      expect(res.status(), path).toBe(200);
      return res.json();
    };

    // The admin starts the seeded division and locks its groups: the fixtures are made and dealt to the tables.
    await signInAdmin(request, s);
    await admin(request, s, 'POST', `/divisions/${DIVISION}/start`, {});
    await admin(request, s, 'POST', `/divisions/${DIVISION}/lock`, {});

    // BRK-001 AC1: while group matches are unplayed, the bracket preview stays closed.
    expect((await get(`${playoffs}/bracket-preview`)).blocker).toBe('group_stage_incomplete');

    // A referee signs in with the shared PIN and plays the group stage: two groups of three, three matches each.
    const signin = await request.post(`${s.web}/api/referee/signin`, { headers: { 'x-device-id': DEVICE, origin: s.web }, data: { pin: PIN } });
    expect(signin.status(), 'referee sign-in').toBe(200);
    expect(await playAll(request, s, 'group')).toBe(6);

    // BRK-001 AC1: every group match is complete, so the preview opens; it shows the bracket in mode byes (BRK-004 AC1).
    let preview = (await get(`${playoffs}/bracket-preview`)) as { canConfirm: boolean; blocker: string | null; version: string | null; defaultMode: string };
    if (!preview.canConfirm) {
      // Level players of different groups are ordered by a recorded draw first (RUL-010 Default).
      await admin(request, s, 'POST', `/playoffs/${DIVISION}/seed-draw`, {});
      preview = await get(`${playoffs}/bracket-preview`);
    }
    expect(preview.canConfirm, `bracket preview blocker: ${preview.blocker}`).toBe(true);
    expect(preview.defaultMode).toBe('byes');

    // BRK-004 AC3, BRK-001 AC3: confirming creates the bracket's matches and moves the division to the playoffs.
    const confirmed = (await admin(request, s, 'POST', `/playoffs/${DIVISION}/bracket`, { mode: 'byes', version: preview.version })) as {
      stage: string;
      matchIds: string[];
      readyMatchIds: string[];
    };
    expect(confirmed.stage).toBe('playoffs');
    // Four qualifiers: two semi-finals, the final and the third-place match; only the semi-finals are known now.
    expect(confirmed.matchIds).toHaveLength(4);
    expect(confirmed.readyMatchIds).toHaveLength(2);
    expect(((await get(`${playoffs}/placings`)) as { status: string }).status).toBe('waiting');

    // BRK-005 AC1, AC2: the semi-finals' winners fill the final and their losers the third-place match, which are then
    // played as well: four playoff matches in all.
    expect(await playAll(request, s, 'playoff')).toBe(4);

    // BRK-006 AC1: the final and the third-place match are complete, so places 1 to 4 are fixed.
    const placings = (await get(`${playoffs}/placings`)) as { status: string; canComplete: boolean; placings: { name: string; place: number }[] };
    expect(placings.status).toBe('fixed');
    expect(placings.canComplete).toBe(true);
    const byPlace = [...placings.placings].sort((a, b) => a.place - b.place);
    expect(byPlace.map((p) => p.place)).toEqual([1, 2, 3, 4]);
    // The strongest player wins it all; the final's winner is stronger than its loser, and the third-place match's too.
    expect(byPlace[0]!.name).toBe(NAMES[0]);
    expect(strength(byPlace[0]!.name)).toBeLessThan(strength(byPlace[1]!.name));
    expect(strength(byPlace[2]!.name)).toBeLessThan(strength(byPlace[3]!.name));

    // The admin screen (BracketPreviewScreen with FinalPlacingsPanel) lists the four places in order, with full names.
    await page.goto(`${s.web}/admin/t/current/bracket`);
    const list = page.locator('.bracket-placings-list');
    await expect(list).toBeVisible({ timeout: 30_000 });
    const rows = list.locator('li');
    await expect(rows).toHaveCount(4);
    for (const [i, p] of byPlace.entries()) {
      await expect(rows.nth(i)).toHaveAttribute('data-place', String(p.place));
      await expect(rows.nth(i)).toContainText(p.name);
    }
    // The division can now be completed from the screen.
    await expect(page.getByRole('button', { name: 'Dokončiť kategóriu' })).toBeEnabled();
  });
});
