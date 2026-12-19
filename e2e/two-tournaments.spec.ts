import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer as createNetServer } from 'node:net';
import { resolve } from 'node:path';
import { expect as baseExpect, test, type APIRequestContext, type Page } from '@playwright/test';

// #1034: two tournaments of two organisers never mix (epic #1018). Nothing is faked: the spec starts the real server
// against a fresh, migrated Postgres database of its own (`createTestDatabase`, PLT-009) and a Vite dev server whose
// /api and /ws proxy points at it, as tv-scored-point.spec.ts does. The seed is synthetic (docs/05-slovak.md); the
// passwords, PINs, registration keys and personal tokens are made here for this run only and never printed.
//
// Seed: organiser Jozef owns tournament A (running, registration open), organiser Mária owns tournament B (running,
// registration open) and an archived tournament C. Each running tournament has its own PIN, key, division of four
// players and table, so every name and every id on a screen says which tournament it came from.

// The first visit to a route makes the dev server compile it; allow for that on a loaded machine.
const expect = baseExpect.configure({ timeout: 15_000 });

const ROOT = resolve(__dirname, '..');
const secret = () => randomBytes(18).toString('hex');
const pin = () => String(100000 + (randomBytes(3).readUIntBE(0, 3) % 900000));

const A = {
  id: 'turnajA001',
  name: 'Vianočný turnaj Senec',
  venue: 'Senec',
  owner: { email: 'jozef-e2e@example.test', name: 'Jozef Horváth', password: secret() },
  pin: pin(),
  key: secret(),
  token: randomBytes(24).toString('base64url'),
  division: 'tA-muzi',
  table: 'tA-stol-1',
  tableLabel: '1',
  players: ['Peter Novák', 'Martin Tóth', 'Ján Varga', 'Tomáš Baláž'],
};
const B = {
  id: 'turnajB001',
  name: 'Zimný pohár Žilina',
  venue: 'Žilina',
  owner: { email: 'maria-e2e@example.test', name: 'Mária Kováčová', password: secret() },
  pin: pin(),
  key: secret(),
  token: randomBytes(24).toString('base64url'),
  division: 'tB-zeny',
  table: 'tB-stol-1',
  tableLabel: '7',
  players: ['Eva Szabóová', 'Lucia Bieliková', 'Zuzana Kováčová', 'Katarína Hudáková'],
};
// Two PINs drawn at random could match; the PIN checks below need them apart.
if (B.pin === A.pin) B.pin = String(((Number(A.pin) - 100000 + 1) % 900000) + 100000);
const C = { id: 'turnajC001', name: 'Jesenný pohár Košice', venue: 'Košice', pin: pin() };
const NEW_PLAYER = 'Michaela Vargová';
const REFEREE = 'Dušan Hudák';
const DEVICE = `e2e-two-${randomUUID()}`;
/** A third organiser who signed up but is not approved yet (ADM-009 item 2). */
const PENDING = { email: 'martin-e2e@example.test', name: 'Martin Kováč', password: secret() };
const PLATFORM_ADMIN = { email: 'spravca-two@example.test', password: secret() };

interface ViteModule {
  createServer: (
    config: Record<string, unknown>,
  ) => Promise<{ listen: () => Promise<unknown>; close: () => Promise<void> }>;
}

interface Stack {
  web: string;
  stop: () => Promise<void>;
}

async function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const probe = createNetServer();
    probe.once('error', fail);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      probe.close(() =>
        typeof address === 'object' && address ? done(address.port) : fail(new Error('no port')),
      );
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
 * Runs under tsx in apps/server (its sources are ES modules): a fresh migrated database, the two organiser accounts
 * (made with the operator command's helper, then set to approved organisers), the three tournaments with the real
 * hashes, and the connection string on one line; the database is dropped when stdin closes.
 */
const DATABASE_SCRIPT = `
import { eq } from 'drizzle-orm';
import { createTestDatabase } from './src/lib/test-db.js';
import { createAdminAccount } from './src/modules/auth/create-admin.js';
import { user } from './src/modules/auth/schema.js';
import { hashPin, hashRegistrationKey } from './src/modules/tournament/service.js';
import { hashPersonalToken } from './src/modules/registration/service.js';
import { tournaments } from './src/modules/tournament/schema.js';
import { divisions } from './src/modules/divisions/schema.js';
import { players } from './src/modules/registration/schema.js';
import { tables } from './src/modules/tables/schema.js';
const seed = JSON.parse(process.env.E2E_SEED);
const secrets = JSON.parse(process.env.E2E_SECRETS);
const t = await createTestDatabase();
const done = new Promise((resolve) => { process.stdin.on('end', resolve); process.stdin.resume(); });
try {
  const owners = {};
  for (const o of seed.owners) {
    await createAdminAccount(o.email, secrets.passwords[o.key], o.name, t.db);
    const [row] = await t.db.update(user).set({ role: 'organiser', approvalStatus: o.approval }).where(eq(user.email, o.email)).returning({ id: user.id });
    owners[o.key] = row.id;
  }
  for (const tm of seed.tournaments) {
    const s = secrets.tournaments[tm.id] ?? {};
    await t.db.insert(tournaments).values({
      ...tm.row,
      ownerId: owners[tm.owner],
      refereePinHash: s.pin ? await hashPin(s.pin) : null,
      registrationKeyHash: s.key ? await hashRegistrationKey(s.key) : null,
    });
    if (tm.division) await t.db.insert(divisions).values(tm.division);
    if (tm.players.length) {
      await t.db.insert(players).values(tm.players.map((p, i) => ({
        ...p,
        personalTokenHash: hashPersonalToken(i === 0 && s.token ? s.token : 'e2e-unused-' + tm.id + '-' + i),
      })));
    }
    if (tm.table) await t.db.insert(tables).values(tm.table);
  }
  process.stdout.write(JSON.stringify({ url: t.connectionString }) + '\\n');
  await done;
} finally {
  await t.cleanup();
}
process.exit(0);
`;

function running(t: typeof A, owner: string) {
  return {
    id: t.id,
    owner,
    row: {
      id: t.id,
      name: t.name,
      date: '2026-12-29',
      venue: t.venue,
      status: 'Running',
      pinVersion: 1,
      settings: '{}',
    },
    division: {
      id: t.division,
      tournamentId: t.id,
      name: 'Kategória',
      groupSize: 4,
      qualifiersCount: 2,
    },
    players: t.players.map((name, i) => ({
      tournamentId: t.id,
      name,
      age: 25 + i,
      sex: t === A ? 'M' : 'F',
      divisionId: t.division,
      status: 'active',
      source: 'admin',
    })),
    table: { id: t.table, tournamentId: t.id, label: t.tableLabel },
  };
}

function seedRows() {
  return {
    owners: [
      { key: 'jozef', email: A.owner.email, name: A.owner.name, approval: 'approved' },
      { key: 'maria', email: B.owner.email, name: B.owner.name, approval: 'approved' },
      { key: 'martin', email: PENDING.email, name: PENDING.name, approval: 'pending' },
    ],
    tournaments: [
      running(A, 'jozef'),
      running(B, 'maria'),
      {
        id: C.id,
        owner: 'maria',
        row: {
          id: C.id,
          name: C.name,
          date: '2026-10-10',
          venue: C.venue,
          status: 'Archived',
          pinVersion: 1,
          settings: '{}',
        },
        division: null,
        players: [],
        table: null,
      },
    ],
  };
}

async function startDatabase(): Promise<{ url: string; child: ChildProcess }> {
  const secrets = {
    passwords: { jozef: A.owner.password, maria: B.owner.password, martin: PENDING.password },
    tournaments: {
      [A.id]: { pin: A.pin, key: A.key, token: A.token },
      [B.id]: { pin: B.pin, key: B.key, token: B.token },
      [C.id]: { pin: C.pin },
    },
  };
  const child = spawn(
    process.execPath,
    ['--import', 'tsx', '--input-type=module', '-e', DATABASE_SCRIPT],
    {
      cwd: resolve(ROOT, 'apps/server'),
      env: {
        ...process.env,
        E2E_SEED: JSON.stringify(seedRows()),
        E2E_SECRETS: JSON.stringify(secrets),
      },
      stdio: ['pipe', 'pipe', 'inherit'],
    },
  );
  const url = await new Promise<string>((done, fail) => {
    let buffer = '';
    child.stdout!.on('data', (chunk: Buffer) => {
      buffer += chunk.toString();
      // createAdminAccount logs JSON lines too; the seed's own line is the one with the url.
      const line = buffer.split('\n').find((l) => l.startsWith('{"url":'));
      if (line) done((JSON.parse(line) as { url: string }).url);
    });
    child.once('exit', (code) => fail(new Error(`the database setup stopped (exit ${code})`)));
  });
  return { url, child };
}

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
        ADMIN_1_EMAIL: PLATFORM_ADMIN.email,
        ADMIN_1_PASSWORD: PLATFORM_ADMIN.password,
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
    return { web, stop };
  } catch (err) {
    await stop();
    throw err;
  }
}

async function signIn(
  request: APIRequestContext,
  s: Stack,
  who: { email: string; password: string },
) {
  const res = await request.post(`${s.web}/api/auth/sign-in/email`, {
    headers: { origin: s.web },
    data: { email: who.email, password: who.password },
  });
  expect(res.status(), 'sign-in').toBe(200);
}

/** One call to a tournament's admin routes with the session of `request` and a request id. */
async function admin(request: APIRequestContext, s: Stack, tournamentId: string, path: string) {
  const res = await request.post(`${s.web}/api/admin/t/${tournamentId}${path}`, {
    headers: { 'x-request-id': randomUUID(), origin: s.web },
    data: {},
  });
  expect(res.status(), `POST ${path}`).toBeLessThan(300);
}

interface RefereeMatch {
  id: string;
  version: number;
  queuePosition: number | null;
  playerA: { name: string };
  playerB: { name: string };
}

/** The referee's match list of one tournament, as the cookie of `request` sees it. */
async function refereeTables(request: APIRequestContext, s: Stack, tournamentId: string) {
  const res = await request.get(`${s.web}/api/referee/t/${tournamentId}/matches`, {
    headers: { 'x-device-id': DEVICE },
  });
  return {
    status: res.status(),
    body:
      res.status() === 200
        ? ((await res.json()) as { tables: { id: string; matches: RefereeMatch[] }[] })
        : null,
  };
}

async function refereePost(
  request: APIRequestContext,
  s: Stack,
  tournamentId: string,
  matchId: string,
  action: string,
  body: Record<string, unknown>,
) {
  const res = await request.post(
    `${s.web}/api/referee/t/${tournamentId}/matches/${matchId}/${action}`,
    {
      headers: { 'x-request-id': randomUUID(), 'x-device-id': DEVICE, origin: s.web },
      data: { ...body, deviceId: DEVICE },
    },
  );
  expect(res.status(), action).toBe(200);
  return res.json();
}

/** The form's check: a site key from the config and a stubbed widget that answers the server's test token. */
async function stubTurnstile(page: Page) {
  await page.route('**/api/config', (route) =>
    route.fulfill({ json: { turnstileSiteKey: 'e2e-site-key-not-real', sentryDsn: null } }),
  );
  await page.route('https://challenges.cloudflare.com/turnstile/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/javascript',
      body: `window.turnstile = { render: function(_c, o) { o.callback('test-valid-turnstile-token'); return 'w1'; }, reset: function() {} };`,
    }),
  );
}

const textOf = async (page: Page) => (await page.locator('body').innerText()).replace(/\s+/g, ' ');

/** None of `names` is anywhere on the page. */
async function expectNone(page: Page, names: string[]) {
  const text = await textOf(page);
  for (const name of names) expect(text, `"${name}" is not on ${page.url()}`).not.toContain(name);
}

test.describe('#1034: two tournaments of two organisers stay apart', () => {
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

  test('DSH-008 AC1, DSH-009 AC1, AC2, ADM-012 AC1: /turnaje lists both running tournaments and hides the archived one', async ({
    page,
  }) => {
    const s = stack!;
    await page.goto(`${s.web}/`);
    await page.getByRole('link', { name: 'Zoznam turnajov' }).click();
    await expect(page).toHaveURL(`${s.web}/turnaje`);
    const rowA = page.getByRole('link', { name: `Otvoriť turnaj ${A.name}` });
    const rowB = page.getByRole('link', { name: `Otvoriť turnaj ${B.name}` });
    await expect(rowA).toHaveAttribute('href', `/t/${A.id}/tables`);
    await expect(rowB).toHaveAttribute('href', `/t/${B.id}/tables`);
    await expect(page.getByRole('link', { name: /^Otvoriť turnaj/ })).toHaveCount(2);
    await expectNone(page, [C.name]);
    // The archived tournament's own address still opens (ADM-012 item 1, DSH-010 AC2): it is hidden from the list only.
    await page.goto(`${s.web}/t/${C.id}/tables`);
    await expect(page.getByRole('heading', { level: 1, name: C.name })).toBeVisible();
  });

  test('DSH-001 AC4, AC5, DSH-010 AC1: each site shows its own tournament and players only; an unknown id is not found', async ({
    page,
  }) => {
    const s = stack!;
    for (const [mine, other] of [
      [A, B],
      [B, A],
    ] as const) {
      await page.goto(`${s.web}/t/${mine.id}/matches`);
      await expect(page.getByRole('heading', { level: 1, name: mine.name })).toBeVisible();
      await expectNone(page, [other.name, ...other.players]);
      await page.goto(`${s.web}/t/${mine.id}/player-view`);
      await expect(page.getByRole('heading', { level: 1, name: mine.name })).toBeVisible();
      await expectNone(page, [other.name, ...other.players]);
    }
    await page.goto(`${s.web}/t/neznamy001/tables`);
    await expect(page.getByRole('heading', { level: 1, name: 'Turnaj sa nenašiel' })).toBeVisible();
    await expectNone(page, [A.name, B.name, ...A.players, ...B.players]);
  });

  test("REG-001 AC1, AC5, REG-003 AC1, AC5: a player registers with A's key under A; the key does nothing under B, and the personal link works under A only", async ({
    page,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== 'phone-webkit',
      'the registration form and the player page are phone screens',
    );
    const s = stack!;
    await stubTurnstile(page);

    // A's key under B is a wrong key: the closed page, no form (REG-001 item 5).
    await page.goto(`${s.web}/t/${B.id}/register?t=${encodeURIComponent(A.key)}`);
    await expect(page.getByRole('heading', { name: 'Registrácia je uzavretá' })).toBeVisible();
    await expect(page.getByLabel('Meno a priezvisko')).toHaveCount(0);

    // Under A the same key opens the form; the new player lands in A's pool and gets a link under A.
    await page.goto(`${s.web}/t/${A.id}/register?t=${encodeURIComponent(A.key)}`);
    await page.getByLabel('Meno a priezvisko').fill(NEW_PLAYER);
    await page.getByLabel('Vek').fill('24');
    await page.getByLabel('Pohlavie').selectOption('Žena');
    await page.getByRole('button', { name: 'Prihlásiť do žrebu' }).click();
    await expect(page).toHaveURL(new RegExp(`/t/${A.id}/register/confirmation$`));
    const link = ((await page.locator('code').textContent()) ?? '').trim();
    expect(link).toContain(`/t/${A.id}/player?token=`);
    const token = new URL(link, s.web).searchParams.get('token')!;

    // The organiser of A sees the new player in A's pool; the organiser of B does not, in B's (REG-006).
    const req = page.context().request;
    await signIn(req, s, A.owner);
    const poolA = (await (await req.get(`${s.web}/api/admin/t/${A.id}/players`)).json()) as {
      players: { name: string }[];
    };
    expect(poolA.players.map((p) => p.name)).toContain(NEW_PLAYER);
    await signIn(req, s, B.owner);
    const poolB = (await (await req.get(`${s.web}/api/admin/t/${B.id}/players`)).json()) as {
      players: { name: string }[];
    };
    expect(poolB.players.map((p) => p.name)).not.toContain(NEW_PLAYER);
    await req.post(`${s.web}/api/auth/sign-out`, { headers: { origin: s.web } });

    // The link opens the player page under A, and is not valid under B (REG-003 item 5); the same for a seeded player.
    for (const [t, name] of [
      [token, NEW_PLAYER],
      [A.token, A.players[0]!],
    ] as const) {
      await page.goto(`${s.web}/t/${A.id}/player?token=${encodeURIComponent(t)}`);
      await expect(page.locator('#player-identity-name')).toHaveText(name);
      await page.goto(`${s.web}/t/${B.id}/player?token=${encodeURIComponent(t)}`);
      await expect(page.getByRole('heading', { name: 'Odkaz nie je platný' })).toBeVisible();
      await expectNone(page, [name, A.name]);
    }
  });

  test("SCO-001 AC1, AC6, AC7: A's PIN is refused on B's referee screen; under A it lists A's matches only, and its session does not open B", async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone-webkit', 'the referee screens are phone screens');
    const s = stack!;
    const req = page.context().request;
    // Each organiser starts their division and locks its group: the matches are dealt into the table's queue.
    await signIn(req, s, A.owner);
    await admin(req, s, A.id, `/divisions/${A.division}/start`);
    await admin(req, s, A.id, `/divisions/${A.division}/lock`);
    await signIn(req, s, B.owner);
    await admin(req, s, B.id, `/divisions/${B.division}/start`);
    await admin(req, s, B.id, `/divisions/${B.division}/lock`);
    await req.post(`${s.web}/api/auth/sign-out`, { headers: { origin: s.web } });

    // B's PIN screen refuses A's PIN.
    await page.goto(`${s.web}/t/${B.id}/referee/pin`);
    await page.getByLabel('SPOLOČNÝ PIN').fill(A.pin);
    await page.getByRole('button', { name: 'Pokračovať k stolom' }).click();
    await expect(page.getByText('PIN nesúhlasí. Skontrolujte zadaný PIN.')).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/t/${B.id}/referee/pin$`));

    // A's PIN on A's screen is accepted and goes on to A's list.
    await page.goto(`${s.web}/t/${A.id}/referee/pin`);
    await page.getByLabel('SPOLOČNÝ PIN').fill(A.pin);
    await page.getByRole('button', { name: 'Pokračovať k stolom' }).click();
    await expect(page).toHaveURL(new RegExp(`/t/${A.id}/referee$`));

    // The referee cookie is always `Secure`, and WebKit keeps no Secure cookie on this plain-http test origin, so the
    // list itself is read with the request context, as a phone on https would: A's matches, none of B's players.
    const signin = await req.post(`${s.web}/api/referee/t/${A.id}/signin`, {
      headers: { 'x-device-id': DEVICE, origin: s.web },
      data: { pin: A.pin },
    });
    expect(signin.status()).toBe(200);
    const mine = await refereeTables(req, s, A.id);
    expect(mine.status).toBe(200);
    const listed = JSON.stringify(mine.body);
    expect(A.players.some((name) => listed.includes(name))).toBe(true);
    for (const name of [B.name, ...B.players]) expect(listed).not.toContain(name);

    // The session is A's only: B's list asks for B's PIN (SCO-001 item 6).
    expect((await refereeTables(req, s, B.id)).status).toBe(401);
    await page.goto(`${s.web}/t/${B.id}/referee`);
    await expect(page).toHaveURL(new RegExp(`/t/${B.id}/referee/pin$`));
  });

  test("DSH-007 AC1, LIV-004 AC1: a point scored in A shows on A's TV; B's TV keeps its own table and never shows A", async ({
    browser,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'tv-webkit', 'the TV is a 1920x1080 screen');
    test.setTimeout(120_000);
    const s = stack!;
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    const req = context.request;
    // This worker has its own stack: deal the matches here too.
    await signIn(req, s, A.owner);
    await admin(req, s, A.id, `/divisions/${A.division}/start`);
    await admin(req, s, A.id, `/divisions/${A.division}/lock`);
    await signIn(req, s, B.owner);
    await admin(req, s, B.id, `/divisions/${B.division}/start`);
    await admin(req, s, B.id, `/divisions/${B.division}/lock`);
    await req.post(`${s.web}/api/auth/sign-out`, { headers: { origin: s.web } });

    // A referee of A starts the head of A's queue.
    const signin = await req.post(`${s.web}/api/referee/t/${A.id}/signin`, {
      headers: { 'x-device-id': DEVICE, origin: s.web },
      data: { pin: A.pin },
    });
    expect(signin.status(), 'referee sign-in').toBe(200);
    const queue =
      (await refereeTables(req, s, A.id)).body!.tables.find((tb) => tb.id === A.table)?.matches ??
      [];
    const head = [...queue].sort((a, b) => (a.queuePosition ?? 99) - (b.queuePosition ?? 99))[0]!;
    expect(head, "a match is dealt to A's table").toBeTruthy();
    const started = (await refereePost(req, s, A.id, head.id, 'start', {
      version: head.version,
      refereeName: REFEREE,
      firstServer: 'A',
    })) as {
      match: { version: number; live: { lastTapSeq: number } | null };
    };

    const tvA = await context.newPage();
    const tvB = await context.newPage();
    await tvA.goto(`${s.web}/t/${A.id}/tv`);
    await tvB.goto(`${s.web}/t/${B.id}/tv`);
    const cardA = tvA.locator(`article.tv-court-card[data-table-id="${A.table}"]`);
    await expect(cardA).toHaveAttribute('data-state', 'in_play', { timeout: 30_000 });
    await expect(tvB.locator(`article.tv-court-card[data-table-id="${B.table}"]`)).toBeVisible({
      timeout: 30_000,
    });
    await expect(tvB.locator(`article.tv-court-card[data-table-id="${A.table}"]`)).toHaveCount(0);

    // One tap in A: A's TV follows over the live socket; B's TV shows nothing of A.
    await refereePost(req, s, A.id, head.id, 'tap', {
      version: started.match.version,
      seq: (started.match.live?.lastTapSeq ?? 0) + 1,
      player: 'A',
    });
    await expect(cardA.locator('.tv-player-row').nth(0).locator('strong')).toHaveText('1', {
      timeout: 5_000,
    });
    await expectNone(tvB, [A.name, ...A.players]);
    await expectNone(tvA, [B.name, ...B.players]);
    await context.close();
  });

  test("ADM-011 AC1, AC4: each organiser's console lists their own tournament only, and the other's address is not found", async ({
    page,
  }) => {
    const s = stack!;
    for (const [mine, other] of [
      [A, B],
      [B, A],
    ] as const) {
      await page.context().clearCookies();
      await page.goto(`${s.web}/admin/sign-in`);
      await page.getByLabel('E-MAIL').fill(mine.owner.email);
      await page.getByLabel('HESLO').fill(mine.owner.password);
      await page.getByRole('button', { name: 'Prihlásiť sa' }).click();
      await expect(page.getByRole('heading', { level: 1, name: 'Turnaje' })).toBeVisible();
      const list = page.getByRole('list', { name: 'Vaše turnaje' });
      await expect(list).toContainText(mine.name);
      await expect(list).not.toContainText(other.name);
      // Mária's archived tournament is hers alone, too.
      if (mine === A) await expect(list).not.toContainText(C.name);

      // The other organiser's tournament, by its address: the not-found screen, nothing of it on screen (ADM-011 item 4).
      await page.goto(`${s.web}/admin/t/${other.id}/setup`);
      await expect(
        page.getByRole('heading', { level: 1, name: 'Turnaj sa nenašiel' }),
      ).toBeVisible();
      await expectNone(page, [other.name, ...other.players]);
      // Owner's answer of 2026-12-18: another organiser's tournament answers 403 (an unknown id stays 404).
      const res = await page.context().request.get(`${s.web}/api/admin/t/${other.id}/tournament`);
      expect(res.status()).toBe(403);
    }
  });

  test('ADM-009 AC2, ADM-011 AC1: a pending organiser can sign in but sees neither tournament and cannot create one', async ({
    page,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== 'phone-webkit',
      'the console checks run once, on the phone',
    );
    const s = stack!;
    const req = page.context().request;
    await signIn(req, s, PENDING);
    const list = await req.get(`${s.web}/api/admin/tournaments`);
    expect(list.status()).toBe(200);
    expect(JSON.stringify(await list.json())).not.toMatch(new RegExp(`${A.id}|${B.id}|${C.id}`));
    const create = await req.post(`${s.web}/api/admin/tournaments`, {
      headers: { 'x-request-id': randomUUID(), origin: s.web },
      data: { name: 'Jarný turnaj Trnava', date: '2027-04-10', venue: 'Trnava' },
    });
    expect(create.status()).toBe(403);
    expect(await create.json()).toEqual({ code: 'ACCOUNT_PENDING' });
    for (const id of [A.id, B.id])
      expect((await req.get(`${s.web}/api/admin/t/${id}/tournament`)).status()).not.toBe(200);
  });
});
