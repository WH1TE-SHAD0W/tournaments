import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer as createNetServer } from 'node:net';
import { resolve } from 'node:path';
import { expect as baseExpect, test, type APIRequestContext, type Page } from '@playwright/test';

// #1188: a division of four players that goes straight to the bracket with no groups (DIV-005 AC3, AC4; BRK-004 AC3
// to AC6, delivered by #1150). Phone project only (390x844, WebKit); the public bracket is also opened at TV size
// (1920x1080) in a second browser context. Nothing is faked: the spec starts the real server against a fresh, migrated
// Postgres database of its own (`createTestDatabase`, PLT-009) and a Vite dev server whose /api and /ws proxy points
// at that server (factory lesson #733). The admin picks "Rovno do pavúka", starts the division, draws the seed order,
// swaps two seeds, confirms the bracket and swaps again; the public Playoffs tab shows the drawn pairings; a referee
// starts a bracket match through the referee API and the swaps lock. Names are synthetic (docs/05-slovak.md); the PIN,
// the admin password and the signing secrets are made here for this run only and never printed.

// The first visit to a route makes the dev server compile it; allow for that on a loaded machine.
const expect = baseExpect.configure({ timeout: 30_000 });

const ROOT = resolve(__dirname, '..');
const PIN = String(100000 + (randomBytes(3).readUIntBE(0, 3) % 900000));
const ADMIN_EMAIL = 'spravca-e2e@example.test';
const ADMIN_PASSWORD = randomBytes(18).toString('hex');
const REFEREE = 'Dušan Hudák';
const DEVICE = 'e2e-straight-referee';
const DIVISION = 'e2e-zeny';
const DIVISION_NAME = 'Ženy';
const TABLES = ['e2e-tbl-1', 'e2e-tbl-2'];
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
  await t.db.insert(players).values(seed.players);
  await t.db.insert(tables).values(seed.tables);
  process.stdout.write(JSON.stringify({ url: t.connectionString }) + '\\n');
  await done;
} finally {
  await t.cleanup();
}
process.exit(0);
`;

/** One tournament (PIN hash only), one division in the pool with four players and no small-division choice yet, two tables. */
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
    divisions: [{ id: DIVISION, tournamentId: 'current', name: DIVISION_NAME }],
    players: NAMES.map((name, i) => ({
      tournamentId: 'current',
      name,
      age: 30 + i,
      sex: 'F',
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

interface Preview {
  status: string;
  canConfirm: boolean;
  blocker: string | null;
  version: string | null;
  defaultMode: string;
  qualifiers: { seed: number; playerId: string; name: string }[];
  straight?: { drawn: boolean; locked: boolean; confirmed: boolean };
}

interface AuditPage {
  entries?: { what: string; after: unknown }[];
}

interface PublicPlayer {
  id: string;
  name: string;
}

interface PublicMatch {
  id: string;
  round: number;
  status: string;
  playerA: PublicPlayer | null;
  playerB: PublicMatch['playerA'];
}

interface PublicBracket {
  divisions: { id: string; rounds: { round: number; matches: PublicMatch[] }[]; thirdPlace: PublicMatch | null }[];
}

const PREVIEW = `/api/admin/playoffs/${DIVISION}/bracket-preview`;
const BRACKET_PAGE = `/admin/t/current/bracket?division=${DIVISION}`;

const preview = (request: APIRequestContext, stack: Stack) => getJson<Preview>(request, stack, PREVIEW);
const orderNames = (p: Preview) => [...p.qualifiers].sort((a, b) => a.seed - b.seed).map((q) => q.name);

async function auditOf(request: APIRequestContext, stack: Stack, kind: string) {
  const body = await getJson<AuditPage | AuditPage['entries']>(request, stack, `/api/admin/audit?kind=${kind}&limit=50`);
  const entries = Array.isArray(body) ? body : (body?.entries ?? []);
  return entries.filter((e) => e.what === kind);
}

/** The order list on the admin preview, one name per seed in seed order. */
function orderList(page: Page) {
  return page.getByRole('list', { name: 'Poradie nasadenia' }).locator('li');
}

async function expectOrderOnScreen(page: Page, names: string[]) {
  const rows = orderList(page);
  await expect(rows).toHaveCount(names.length);
  for (const [i, name] of names.entries()) await expect(rows.nth(i)).toContainText(name);
}

/** Round 1 pairings of the division's public bracket as sorted name pairs, sorted. */
function firstRoundPairs(bracket: PublicBracket): string[][] {
  const division = bracket.divisions.find((d) => d.id === DIVISION);
  expect(division, 'the division on the public bracket').toBeDefined();
  const first = [...division!.rounds].sort((a, b) => a.round - b.round)[0]!;
  return first.matches.map((m) => [m.playerA?.name ?? '', m.playerB?.name ?? ''].sort()).sort();
}

/** With four seeds and no byes, seed 1 meets seed 4 and seed 2 meets seed 3 (RUL-011). */
function expectedPairs(order: string[]): string[][] {
  return [[order[0]!, order[3]!].sort(), [order[1]!, order[2]!].sort()].sort();
}

test.describe('DIV-005, BRK-004: a division of four players straight to the bracket with no groups', () => {
  test.describe.configure({ mode: 'serial' });
  let stack: Stack | null = null;
  /** The seed order after the last change, seed 1 first. */
  let order: string[] = [];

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
    test.skip(testInfo.project.name !== 'phone-webkit', 'phone size only; the public bracket is checked at TV size from the phone project');
    await signInAdmin(page.context().request, stack!);
  });

  test('DIV-005 AC3: a division with fewer than 6 players offers one group or straight to the bracket, and the choice is saved', async ({ page }) => {
    const s = stack!;
    await page.goto(`${s.web}/admin/t/current/groups?division=${DIVISION}`);
    const panel = page.getByRole('region', { name: 'Malá kategória' });
    await expect(panel.getByText('Zatiaľ nevybraté.')).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Jedna skupina' })).toBeVisible();
    await panel.getByRole('button', { name: 'Rovno do pavúka' }).click();
    await expect(panel.getByRole('button', { name: 'Rovno do pavúka' })).toHaveAttribute('aria-pressed', 'true');
    await expect(panel.getByText('Vybraté: Rovno do pavúka')).toBeVisible();
  });

  test('DIV-005 AC4: starting the division creates no groups and no group matches and opens its bracket preview', async ({ page }) => {
    const s = stack!;
    const request = page.context().request;
    await page.goto(`${s.web}/admin/t/current/divisions`);
    const card = page.getByRole('region', { name: DIVISION_NAME, exact: true });
    await card.getByRole('button', { name: 'Spustiť kategóriu' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Spustiť kategóriu' }).click();
    await expect(page.getByText(`Kategória ${DIVISION_NAME} začala bez skupín`)).toBeVisible();
    await expect(card.getByText('Začatá')).toHaveAttribute('aria-current', 'step');
    // The next step is the bracket preview, not locking groups.
    await expect(card.getByRole('link', { name: 'Otvoriť pavúk' })).toBeVisible();
    await expect(card.getByRole('button', { name: 'Začať zápasy v skupinách', exact: true })).toHaveCount(0);

    // No groups, no group matches; the preview is open at once and waits for the draw (BRK-004 AC4 Default).
    const groups = await getJson<unknown[]>(request, s, `/api/admin/divisions/${DIVISION}/groups`);
    expect(groups).toEqual([]);
    const p = await preview(request, s);
    expect(p.straight).toEqual({ drawn: false, locked: false, confirmed: false });
    expect(p.blocker).toBe('not_drawn');
    expect(p.canConfirm).toBe(false);

    await card.getByRole('link', { name: 'Otvoriť pavúk' }).click();
    await expect(page).toHaveURL(/\/admin\/t\/current\/bracket/);
  });

  test('BRK-004 AC4: the admin chooses only the mode, draws a random seed order (audited) and can draw again', async ({ page }) => {
    const s = stack!;
    const request = page.context().request;
    await page.goto(`${s.web}${BRACKET_PAGE}`);
    await expect(page.getByText('Rovno do pavúka', { exact: true })).toBeVisible();
    // Before the draw the bracket cannot be confirmed.
    await expect(page.getByRole('button', { name: 'Potvrdiť pavúk' })).toBeDisabled();

    await page.getByRole('button', { name: 'Vylosovať nasadenie' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Nasadenie je vylosované.' })).toBeVisible();
    let p = await preview(request, s);
    order = orderNames(p);
    expect([...order].sort()).toEqual([...NAMES].sort());
    await expectOrderOnScreen(page, order);
    expect(p.canConfirm).toBe(true);
    expect(p.straight?.drawn).toBe(true);

    // The draw writes an audit entry (as the group draw does), ids only: no names in it.
    const draws = await auditOf(request, s, 'playoffs.bracket_draw');
    expect(draws).toHaveLength(1);
    for (const name of NAMES) expect(JSON.stringify(draws[0])).not.toContain(name);

    // The draw can be re-run before the confirmation, each run with its own audit entry.
    await page.getByRole('button', { name: 'Vylosovať znova' }).click();
    await expect.poll(async () => (await auditOf(request, s, 'playoffs.bracket_draw')).length).toBe(2);
    p = await preview(request, s);
    order = orderNames(p);
    await expectOrderOnScreen(page, order);

    // Only the mode is chosen: byes (the default) or play-in; the choice is the admin's, before the confirmation.
    const modes = page.getByRole('group', { name: 'Režim pavúka' });
    const byes = modes.getByRole('button', { name: /Voľné žreby/ });
    const playIn = modes.getByRole('button', { name: /Predkolo/ });
    await expect(byes).toHaveAttribute('aria-pressed', 'true');
    await playIn.click();
    await expect(playIn).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText('Najnižšie nasadení odohrajú predkolo; hlavný pavúk je menší.')).toBeVisible();
    await byes.click();
    await expect(byes).toHaveAttribute('aria-pressed', 'true');
  });

  test('BRK-004 AC5: before the confirmation the admin swaps the players of two seeds, audited', async ({ page }) => {
    const s = stack!;
    const request = page.context().request;
    await page.goto(`${s.web}${BRACKET_PAGE}`);
    await expectOrderOnScreen(page, order);
    const swap = page.locator('.admin-seed-swap');
    await swap.getByRole('combobox', { name: 'Prvé nasadenie' }).selectOption('1');
    await swap.getByRole('combobox', { name: 'Druhé nasadenie' }).selectOption('2');
    await swap.getByRole('button', { name: 'Vymeniť nasadenie' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Nasadenie je vymenené.' })).toBeVisible();

    const swapped = [order[1]!, order[0]!, order[2]!, order[3]!];
    await expectOrderOnScreen(page, swapped);
    expect(orderNames(await preview(request, s))).toEqual(swapped);
    order = swapped;
    const swaps = await auditOf(request, s, 'playoffs.bracket_swap');
    expect(swaps).toHaveLength(1);
    for (const name of NAMES) expect(JSON.stringify(swaps[0])).not.toContain(name);
  });

  test('BRK-004 AC3: confirming creates the bracket matches with a third-place match and moves the division to the playoffs; the draw is then refused', async ({ page }) => {
    const s = stack!;
    const request = page.context().request;
    await page.goto(`${s.web}${BRACKET_PAGE}`);
    await expectOrderOnScreen(page, order);
    await page.getByRole('button', { name: 'Potvrdiť pavúk' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Voľné žreby');
    await dialog.getByRole('button', { name: 'Potvrdiť', exact: true }).click();
    await expect(page.getByText('Pavúk je potvrdený', { exact: true })).toBeVisible();

    const p = await preview(request, s);
    expect(p.status).toBe('confirmed');
    expect(p.straight?.confirmed).toBe(true);
    const divisions = await getJson<{ id: string; stage: string }[]>(request, s, '/api/admin/divisions');
    expect(divisions.find((d) => d.id === DIVISION)?.stage).toBe('playoffs');

    // Four players: two semi-finals, the final and the third-place match (RUL-011 item 1, BRK-006 item 1).
    const bracket = await getJson<PublicBracket>(request, s, '/api/public/t/current/bracket');
    const division = bracket.divisions.find((d) => d.id === DIVISION)!;
    expect(division.rounds.reduce((n, r) => n + r.matches.length, 0)).toBe(3);
    expect(division.thirdPlace).not.toBeNull();
    expect(firstRoundPairs(bracket)).toEqual(expectedPairs(order));

    // BRK-004 AC4 Default: after the confirmation the draw is refused, 409 INVALID_STATE, and the order stays.
    const redraw = await adminPost(request, s, `/playoffs/${DIVISION}/bracket-draw`);
    expect(redraw.status()).toBe(409);
    expect(((await redraw.json()) as { code: string }).code).toBe('INVALID_STATE');
    expect(orderNames(await preview(request, s))).toEqual(order);
  });

  test('BRK-004 AC5: after the confirmation a swap updates the players of the created matches', async ({ page }) => {
    const s = stack!;
    const request = page.context().request;
    await page.goto(`${s.web}${BRACKET_PAGE}`);
    await expectOrderOnScreen(page, order);
    const swap = page.locator('.admin-seed-swap');
    await swap.getByRole('combobox', { name: 'Prvé nasadenie' }).selectOption('3');
    await swap.getByRole('combobox', { name: 'Druhé nasadenie' }).selectOption('4');
    await swap.getByRole('button', { name: 'Vymeniť nasadenie' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Nasadenie je vymenené.' })).toBeVisible();
    const swapped = [order[0]!, order[1]!, order[3]!, order[2]!];
    await expectOrderOnScreen(page, swapped);
    order = swapped;
    const bracket = await getJson<PublicBracket>(request, s, '/api/public/t/current/bracket');
    expect(firstRoundPairs(bracket)).toEqual(expectedPairs(order));
    expect(await auditOf(request, s, 'playoffs.bracket_swap')).toHaveLength(2);
  });

  test('BRK-004 AC4: the public Playoffs tab shows the drawn pairings, at phone and TV size, with public fields only', async ({ page, browser }) => {
    const s = stack!;
    const bracket = await getJson<PublicBracket>(page.context().request, s, '/api/public/t/current/bracket');
    // PRV-001: the public bracket carries names, never age or sex.
    expect(JSON.stringify(bracket)).not.toMatch(/"(age|sex|email|phone|personalTokenHash)"/);
    const division = bracket.divisions.find((d) => d.id === DIVISION)!;
    const firstRound = [...division.rounds].sort((a, b) => a.round - b.round)[0]!.matches;
    expect(firstRound).toHaveLength(2);

    const tv = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    try {
      for (const view of [page, await tv.newPage()]) {
        await view.goto(`${s.web}/t/current/playoffs`);
        const section = view.locator(`section.playoffs-view[data-division-id="${DIVISION}"]`);
        await expect(section).toBeVisible();
        for (const m of firstRound) {
          const card = section.locator(`article[data-match-id="${m.id}"]`);
          await expect(card.locator('[data-slot="A"]')).toContainText(m.playerA!.name);
          await expect(card.locator('[data-slot="B"]')).toContainText(m.playerB!.name);
        }
        await expect(section.getByText('Zápas o 3. miesto')).toBeVisible();
      }
    } finally {
      await tv.close();
    }
  });

  test('BRK-004 AC6: once a bracket match is started the swaps are refused with 409 MATCH_LOCKED and nothing changes', async ({ page }) => {
    const s = stack!;
    const request = page.context().request;
    const signin = await request.post(`${s.web}/api/referee/signin`, { headers: { 'x-device-id': DEVICE, origin: s.web }, data: { pin: PIN } });
    expect(signin.status(), 'referee sign-in').toBe(200);
    const list = await getJson<{ tables: { matches: { id: string; version: number; stage: string; status: string; playerA: unknown; playerB: unknown }[] }[] }>(
      request,
      s,
      '/api/referee/matches',
    );
    const ready = list.tables.flatMap((t) => t.matches).find((m) => m.stage === 'playoff' && m.playerA && m.playerB && ['scheduled', 'called'].includes(m.status));
    expect(ready, 'a bracket match with both players at a table').toBeDefined();
    const start = await request.post(`${s.web}/api/referee/matches/${ready!.id}/start`, {
      headers: { 'x-request-id': randomUUID(), 'x-device-id': DEVICE, origin: s.web },
      data: { version: ready!.version, refereeName: REFEREE, firstServer: 'A', deviceId: DEVICE },
    });
    expect(start.status(), 'referee start').toBe(200);

    const before = await preview(request, s);
    expect(before.straight?.locked).toBe(true);
    const refused = await adminPost(request, s, `/playoffs/${DIVISION}/bracket-swap`, { seedA: 1, seedB: 2, version: before.version });
    expect(refused.status()).toBe(409);
    expect(((await refused.json()) as { code: string }).code).toBe('MATCH_LOCKED');
    expect(orderNames(await preview(request, s))).toEqual(order);
    expect(await auditOf(request, s, 'playoffs.bracket_swap')).toHaveLength(2);
    expect(firstRoundPairs(await getJson<PublicBracket>(request, s, '/api/public/t/current/bracket'))).toEqual(expectedPairs(order));

    // The admin screen replaces the swap bar with the lock note.
    await page.goto(`${s.web}${BRACKET_PAGE}`);
    await expect(page.getByText('Pavúk je zamknutý: niektorý jeho zápas sa už začal alebo skončil.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Vymeniť nasadenie' })).toHaveCount(0);
  });
});
