import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import { resolve } from 'node:path';
import { expect, request as playwrightRequest, type Page } from '@playwright/test';

// The shared route list and stack of the route sweep (#338 route-sweep.spec.ts, #162 untranslated-strings.spec.ts,
// #393 tap-targets.spec.ts). Nothing of the app's own server is faked (factory lesson #733): `startSweepStack` starts the
// real server (Hono, live hub on /ws) against a fresh, migrated Postgres database of its own (`createTestDatabase`,
// PLT-009), and a Vite dev server whose /api and /ws proxy points at it. Only the third-party Turnstile script is
// answered locally. The seed is synthetic (docs/05-slovak.md); the PIN, the registration key, the personal token, the
// admin password and the secrets are made here for this run only and never printed.

const ROOT = resolve(__dirname, '..');

/** The seeded tournament's fixture id: the console's routes name it (`/admin/t/<id>/…`). */
const SEED_TOURNAMENT = 'current';

/** Who opens a route: nobody, a referee or a buffet server with their shared PIN, or a signed-in admin. */
export type Audience = 'public' | 'player' | 'referee' | 'buffet' | 'admin';

export interface SweepFixture {
  web: string;
  /** The raw personal token of the first seeded player (`/player?token=<token>`). */
  playerToken: string;
  /** A match this run's referee device has started (`/referee/match/<id>`). */
  matchId: string;
}

export interface SweepRoute {
  /** The route's full path as the router's generated tree names it (`FileRoutesByFullPath`, trailing `/` dropped). */
  path: string;
  audience: Audience;
  /** The address to open; the fixture fills in keys, tokens and ids. */
  url: (f: SweepFixture) => string;
  /** The path the page settles on, when the route redirects. */
  landsOn?: RegExp;
  /** PLT-010 item 3 (#393): the screen is one of the referee, registration or player screens. */
  phoneTapScreen?: boolean;
  /** Something that is on screen once the route has loaded its data. */
  ready?: (page: Page) => ReturnType<Page['locator']>;
}

/**
 * Every route the sweep opens. A route the router adds and this list does not name, nor `SKIPPED_ROUTES`, fails
 * `routeTreeCoverage()` (and with it the first test of each sweep spec), so a new screen is never silently missed.
 */
export const SWEEP_ROUTES: SweepRoute[] = [
  // Public dashboard (DSH) and TV.
  // Start page and tournament list (DSH-008, DSH-009).
  { path: '/', audience: 'public', url: () => '/', ready: (p) => p.locator('h1') },
  { path: '/turnaje', audience: 'public', url: () => '/turnaje', ready: (p) => p.locator('h1') },
  { path: '/navod', audience: 'public', url: () => '/navod', ready: (p) => p.locator('h1') },
  // A tournament's public site (DSH-010): its address alone opens the tables tab.
  { path: '/t/$tournamentId', audience: 'public', url: () => '/t/current', landsOn: /\/t\/current\/tables$/ },
  { path: '/t/$tournamentId/tables', audience: 'public', url: () => '/t/current/tables', ready: (p) => p.locator('h1') },
  { path: '/t/$tournamentId/groups', audience: 'public', url: () => '/t/current/groups', ready: (p) => p.locator('h1') },
  { path: '/t/$tournamentId/matches', audience: 'public', url: () => '/t/current/matches', ready: (p) => p.locator('h1') },
  { path: '/t/$tournamentId/playoffs', audience: 'public', url: () => '/t/current/playoffs', ready: (p) => p.locator('h1') },
  // DSH-017: no division of the sweep's tournament is completed, so the address leads back to the tables.
  { path: '/t/$tournamentId/winners', audience: 'public', url: () => '/t/current/winners', landsOn: /\/t\/current\/tables$/ },
  // SPN-012: support is off in the sweep's tournament, so the address leads back to the tables.
  { path: '/t/$tournamentId/support', audience: 'public', url: () => '/t/current/support', landsOn: /\/t\/current\/tables$/ },
  {
    path: '/t/$tournamentId/player-view',
    audience: 'public',
    url: () => '/t/current/player-view',
    ready: (p) => p.locator('h1'),
  },
  { path: '/t/$tournamentId/tv', audience: 'public', url: () => '/t/current/tv', ready: (p) => p.locator('main.tv-mode') },
  // Player: registration form, confirmation and personal page (REG, DSH-006).
  {
    path: '/t/$tournamentId/register',
    audience: 'player',
    url: () => '/t/current/register',
    phoneTapScreen: true,
    ready: (p) => p.locator('form'),
  },
  {
    path: '/t/$tournamentId/register/confirmation',
    audience: 'player',
    url: () => '/t/current/register/confirmation',
    phoneTapScreen: true,
  },
  {
    path: '/t/$tournamentId/register/confirmation/$',
    audience: 'player',
    url: () => '/t/current/register/confirmation/old-link',
    landsOn: /\/t\/current\/register$/,
    phoneTapScreen: true,
  },
  {
    path: '/t/$tournamentId/player',
    audience: 'player',
    url: (f) => `/t/current/player?token=${encodeURIComponent(f.playerToken)}`,
    phoneTapScreen: true,
  },
  // Referee (SCO): PIN screen without a session; list and match with one.
  {
    path: '/t/$tournamentId/referee/pin',
    audience: 'public',
    url: () => '/t/current/referee/pin',
    phoneTapScreen: true,
    ready: (p) => p.locator('input').first(),
  },
  { path: '/t/$tournamentId/referee', audience: 'referee', url: () => '/t/current/referee', phoneTapScreen: true },
  // PLT-014: the buffet page (a placeholder until #1090) and the admin sign-in with the tournament chosen.
  {
    path: '/t/$tournamentId/buffet',
    audience: 'buffet',
    url: () => '/t/current/buffet',
    phoneTapScreen: true,
    ready: (p) => p.locator('h1'),
  },
  {
    path: '/t/$tournamentId/admin',
    audience: 'public',
    url: () => '/t/current/admin',
    landsOn: /\/admin\/sign-in\?next=%2Fadmin%2Ft%2Fcurrent%2Fsetup$/,
  },
  {
    path: '/t/$tournamentId/referee/match/$id',
    audience: 'referee',
    url: (f) => `/t/current/referee/match/${encodeURIComponent(f.matchId)}`,
    phoneTapScreen: true,
  },
  // Admin console (ADM): the open sign-in screens, then every guarded section.
  {
    path: '/admin/sign-in',
    audience: 'public',
    url: () => '/admin/sign-in',
    ready: (p) => p.locator('form'),
  },
  {
    path: '/admin/forgot-password',
    audience: 'public',
    url: () => '/admin/forgot-password',
    ready: (p) => p.locator('form'),
  },
  {
    path: '/admin/sign-up',
    audience: 'public',
    url: () => '/admin/sign-up',
    ready: (p) => p.locator('form'),
  },
  { path: '/admin/reset-password', audience: 'public', url: () => '/admin/reset-password' },
  { path: '/admin/verify-email', audience: 'public', url: () => '/admin/verify-email' },
  { path: '/admin/email-verified', audience: 'public', url: () => '/admin/email-verified' },
  // The console (ADM-011): the tournament list, the create form and the approvals, then the seeded tournament's
  // sections and confirmation screens under /admin/t/<id>/ (the seed's fixture id, `SEED_TOURNAMENT`).
  { path: '/admin', audience: 'admin', url: () => '/admin', ready: (p) => p.locator('h1') },
  { path: '/admin/new', audience: 'admin', url: () => '/admin/new', ready: (p) => p.locator('h1') },
  { path: '/admin/accounts', audience: 'admin', url: () => '/admin/accounts', ready: (p) => p.locator('h1') },
  { path: '/admin/system', audience: 'admin', url: () => '/admin/system', ready: (p) => p.locator('h1') },
  {
    path: '/admin/t/$tournamentId',
    audience: 'admin',
    url: () => `/admin/t/${SEED_TOURNAMENT}`,
    landsOn: new RegExp(`/admin/t/${SEED_TOURNAMENT}/setup$`),
  },
  ...(
    [
      'setup',
      'divisions',
      'players',
      'detections',
      'groups',
      'bracket',
      'control',
      'issues',
      'audit',
      'export',
      'archive',
      'unarchive',
      'delete',
    ] as const
  ).map((id): SweepRoute => ({
    path: `/admin/t/$tournamentId/${id}`,
    audience: 'admin',
    url: () => `/admin/t/${SEED_TOURNAMENT}/${id}`,
    ready: (p) => p.locator('h1'),
  })),
];

/** Paths of the tree that are not screens of their own, each with the reason. */
// `/admin` and `/admin/t/$tournamentId` are each a layout and an index route on one path (the tree's `/x` and `/x/`):
// `routeTreePaths()` folds the two into one path, swept once above. The old global `/referee`, `/register` and
// `/player` only redirect (PLT-014 item 2) and are skipped here with that reason.
export const SKIPPED_ROUTES: Record<string, string> = {
  '/referee': 'no screen: the old global address redirects (PLT-014 item 2); tournament-site.test.tsx covers it',
  '/register': 'no screen: the old global address redirects (PLT-014 item 2); tournament-site.test.tsx covers it',
  '/player': 'no screen: the old global address redirects (PLT-014 item 2); tournament-site.test.tsx covers it',
};

/** The full paths in the router's generated tree (`apps/web/src/routeTree.gen.ts`, `FileRoutesByFullPath`). */
export function routeTreePaths(): string[] {
  const source = readFileSync(resolve(ROOT, 'apps/web/src/routeTree.gen.ts'), 'utf8');
  const block = /export interface FileRoutesByFullPath \{([\s\S]*?)\n\}/.exec(source);
  if (!block) throw new Error('FileRoutesByFullPath not found in routeTree.gen.ts');
  const paths = [...block[1]!.matchAll(/^\s*'([^']+)':/gm)].map((m) => m[1]!);
  const normal = paths.map((p) => (p.length > 1 && p.endsWith('/') ? p.slice(0, -1) : p));
  return [...new Set(normal)].sort();
}

/** Paths of the tree that are neither swept nor skipped with a reason, and listed paths the tree no longer has. */
export function routeTreeCoverage(): { missing: string[]; twice: string[]; stale: string[] } {
  const tree = routeTreePaths();
  const listed = new Set(SWEEP_ROUTES.map((r) => r.path));
  const skipped = new Set(Object.keys(SKIPPED_ROUTES));
  return {
    missing: tree.filter((p) => !listed.has(p) && !skipped.has(p)),
    twice: [...listed].filter(
      (p) => skipped.has(p) || SWEEP_ROUTES.filter((r) => r.path === p).length > 1,
    ),
    stale: [...listed, ...skipped].filter((p) => !tree.includes(p)),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// The stack: database, real server, Vite dev server.

const PIN = String(100000 + (randomBytes(3).readUIntBE(0, 3) % 900000));
/** The buffet PIN of this run (BUF-001): a PIN of its own, never the referee's. */
const BUFFET_PIN = String(10_000_000 + (randomBytes(3).readUIntBE(0, 3) % 89_999_999));
const ADMIN_EMAIL = 'spravca-sweep@example.test';
const ADMIN_PASSWORD = randomBytes(18).toString('hex');
const REGISTRATION_KEY = randomBytes(16).toString('hex');
const PLAYER_TOKEN = randomBytes(24).toString('base64url');
/** The device id the referee pages run as; it holds the lock of the started match. */
export const SWEEP_DEVICE = `sweep-${randomUUID()}`;
const DIVISION = 'sweep-muzi';
const TABLE = 'sweep-tbl-1';
/** The seeded division's four players, in seed order; the first holds the personal token. */
export const SWEEP_PLAYER_NAMES = ['Jozef Horváth', 'Peter Novák', 'Martin Tóth', 'Ján Varga'];

interface ViteModule {
  createServer: (
    config: Record<string, unknown>,
  ) => Promise<{ listen: () => Promise<unknown>; close: () => Promise<void> }>;
}

export interface SweepStack {
  fixture: SweepFixture;
  /** The stack's own, throwaway Postgres (test only): for state no route can make any more (see `sweepSql`). */
  databaseUrl: string;
  stop: () => Promise<void>;
}

/**
 * Test only: one parameterised SQL statement against the stack's own database, run with the server's `pg` (the e2e
 * workspace has no database client). For legacy state that no route can produce any more; everything else goes
 * through the real routes. Synthetic data only.
 */
export async function sweepSql(stack: SweepStack, text: string, params: unknown[] = []): Promise<void> {
  const script = [
    "import pg from 'pg';",
    'const client = new pg.Client({ connectionString: process.env.E2E_SQL_DB });',
    'await client.connect();',
    'try { await client.query(process.env.E2E_SQL_TEXT, JSON.parse(process.env.E2E_SQL_PARAMS)); } finally { await client.end(); }',
  ].join(' ');
  await new Promise<void>((done, fail) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', script], {
      cwd: resolve(ROOT, 'apps/server'),
      env: { ...process.env, E2E_SQL_DB: stack.databaseUrl, E2E_SQL_TEXT: text, E2E_SQL_PARAMS: JSON.stringify(params) },
      stdio: ['ignore', 'inherit', 'inherit'],
    });
    child.once('error', fail);
    child.once('exit', (code) => (code === 0 ? done() : fail(new Error(`sweepSql stopped (exit ${code})`))));
  });
}

/**
 * Test only: makes the real server's next tournament save slow. A connection of its own locks the stack's tournament rows,
 * so a save waits for them (reads and audit entries do not) until the returned function is called. Nothing of the server
 * is faked (#733).
 */
export async function holdTournamentSaves(stack: SweepStack): Promise<() => Promise<void>> {
  const script = [
    "import pg from 'pg';",
    'const client = new pg.Client({ connectionString: process.env.E2E_SQL_DB });',
    'await client.connect();',
    "await client.query('BEGIN');",
    "await client.query('SELECT id FROM tournaments FOR NO KEY UPDATE');",
    "console.log('locked');",
    "process.stdin.on('end', async () => { await client.query('COMMIT'); await client.end(); }).resume();",
  ].join(' ');
  const child = spawn(process.execPath, ['--input-type=module', '-e', script], {
    cwd: resolve(ROOT, 'apps/server'),
    env: { ...process.env, E2E_SQL_DB: stack.databaseUrl },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const exited = new Promise<number | null>((done) => child.once('exit', done));
  await new Promise<void>((done, fail) => {
    child.stdout!.once('data', () => done());
    void exited.then((code) => fail(new Error(`holdTournamentSaves stopped (exit ${code})`)));
  });
  return async () => {
    child.stdin!.end();
    expect(await exited, 'the lock is released').toBe(0);
  };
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
 * Runs under tsx in apps/server (its sources are ES modules): a fresh migrated database with the repository's own
 * `createTestDatabase`, the seed with the real hashes, the connection string on one line; dropped when stdin closes.
 */
const DATABASE_SCRIPT = `
import { createTestDatabase } from './src/lib/test-db.js';
import { hashPin, hashRegistrationKey } from './src/modules/tournament/service.js';
import { hashPersonalToken } from './src/modules/registration/service.js';
import { tournaments } from './src/modules/tournament/schema.js';
import { divisions } from './src/modules/divisions/schema.js';
import { players } from './src/modules/registration/schema.js';
import { tables } from './src/modules/tables/schema.js';
const seed = JSON.parse(process.env.E2E_SEED);
const t = await createTestDatabase();
const done = new Promise((resolve) => { process.stdin.on('end', resolve); process.stdin.resume(); });
try {
  await t.db.insert(tournaments).values({
    ...seed.tournament,
    refereePinHash: await hashPin(process.env.E2E_PIN),
    buffetPinHash: await hashPin(process.env.E2E_BUFFET_PIN),
    registrationKeyHash: await hashRegistrationKey(process.env.E2E_REG_KEY),
  });
  await t.db.insert(divisions).values(seed.divisions);
  await t.db.insert(players).values(seed.players.map((p, i) => ({
    ...p,
    arrivedAt: new Date(), // only present players start (DIV-004 item 6); playInto takes the marks back
    personalTokenHash: hashPersonalToken(i === 0 ? process.env.E2E_PLAYER_TOKEN : 'sweep-unused-token-' + i),
  })));
  await t.db.insert(tables).values(seed.tables);
  process.stdout.write(JSON.stringify({ url: t.connectionString }) + '\\n');
  await done;
} finally {
  await t.cleanup();
}
process.exit(0);
`;

/** One running tournament with the registration window open, one division of four players and one table. */
function seedRows() {
  return {
    tournament: {
      id: SEED_TOURNAMENT, // a fixture id; ids are generated since #1024, so the seed names it
      name: 'Rally — Slovenský pohár',
      date: '2026-12-29',
      venue: 'Športová hala',
      status: 'Running',
      pinVersion: 1,
    },
    divisions: [
      {
        id: DIVISION,
        tournamentId: 'current',
        name: 'Muži 18–35',
        groupSize: 4,
        qualifiersCount: 2,
      },
    ],
    players: SWEEP_PLAYER_NAMES.map((name, i) => ({
      tournamentId: 'current',
      name,
      age: 25 + i,
      sex: 'M',
      divisionId: DIVISION,
      status: 'active',
      source: 'admin',
    })),
    tables: [{ id: TABLE, tournamentId: 'current', label: '1' }],
  };
}

async function startDatabase(): Promise<{ url: string; child: ChildProcess }> {
  const child = spawn(
    process.execPath,
    ['--import', 'tsx', '--input-type=module', '-e', DATABASE_SCRIPT],
    {
      cwd: resolve(ROOT, 'apps/server'),
      env: {
        ...process.env,
        E2E_SEED: JSON.stringify(seedRows()),
        E2E_PIN: PIN,
        E2E_BUFFET_PIN: BUFFET_PIN,
        E2E_REG_KEY: REGISTRATION_KEY,
        E2E_PLAYER_TOKEN: PLAYER_TOKEN,
      },
      stdio: ['pipe', 'pipe', 'inherit'],
    },
  );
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

/** Starts the division (fixtures dealt to the table) and has this run's referee device start the head of the queue. */
async function playInto(web: string): Promise<string> {
  const api = await playwrightRequest.newContext({
    baseURL: web,
    extraHTTPHeaders: { origin: web },
  });
  try {
    const signIn = await api.post('/api/auth/sign-in/email', {
      data: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
    });
    expect(signIn.status(), 'admin sign-in').toBe(200);
    for (const step of ['start', 'lock']) {
      const res = await api.post(`/api/admin/divisions/${DIVISION}/${step}`, {
        headers: { 'x-request-id': randomUUID() },
        data: {},
      });
      expect(res.status(), `division ${step}`).toBeLessThan(300);
    }
    // The attendance specs start from nobody ticked; taking a mark back changes nothing in a started category (ADM-021).
    const roster = (await (await api.get('/api/admin/players')).json()) as { players: { id: string }[] };
    for (const { id } of roster.players) {
      const res = await api.put(`/api/admin/players/${id}/arrived`, { headers: { 'x-request-id': randomUUID() }, data: { arrived: false } });
      expect(res.status(), 'mark taken back').toBe(200);
    }
    const pin = await api.post('/api/referee/signin', {
      headers: { 'x-device-id': SWEEP_DEVICE },
      data: { pin: PIN },
    });
    expect(pin.status(), 'referee sign-in').toBe(200);
    const list = (await (
      await api.get('/api/referee/matches', { headers: { 'x-device-id': SWEEP_DEVICE } })
    ).json()) as {
      tables: {
        id: string;
        matches: { id: string; version: number; queuePosition: number | null }[];
      }[];
    };
    const queue = list.tables.find((t) => t.id === TABLE)?.matches ?? [];
    const head = [...queue].sort((a, b) => (a.queuePosition ?? 99) - (b.queuePosition ?? 99))[0];
    expect(head, 'a match is dealt to the table').toBeTruthy();
    const start = await api.post(`/api/referee/matches/${head!.id}/start`, {
      headers: { 'x-request-id': randomUUID(), 'x-device-id': SWEEP_DEVICE },
      data: {
        version: head!.version,
        refereeName: 'Dušan Hudák',
        firstServer: 'A',
        deviceId: SWEEP_DEVICE,
      },
    });
    expect(start.status(), 'match start').toBe(200);
    return head!.id;
  } finally {
    await api.dispose();
  }
}

/**
 * Opens or closes the seeded tournament's registration window through the real admin route (REG-001, #1226), for specs
 * that check the open and the closed state on one stack.
 */
export async function setSweepRegistration(web: string, action: 'open' | 'close'): Promise<void> {
  const api = await playwrightRequest.newContext({ baseURL: web, extraHTTPHeaders: { origin: web } });
  try {
    const signIn = await api.post('/api/auth/sign-in/email', { data: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } });
    expect(signIn.status(), 'admin sign-in').toBe(200);
    const res = await api.patch('/api/admin/t/current/tournament', {
      headers: { 'x-request-id': randomUUID() },
      data: { registrationAction: action },
    });
    expect(res.status(), `registration ${action}`).toBe(200);
  } finally {
    await api.dispose();
  }
}

/** A fresh migrated database, the real server on a free port, a Vite dev server proxying /api and /ws, and the seed. */
export async function startSweepStack(): Promise<SweepStack> {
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
    const matchId = await playInto(web);
    return {
      fixture: { web, playerToken: PLAYER_TOKEN, matchId },
      databaseUrl: database.url,
      stop,
    };
  } catch (err) {
    await stop();
    throw err;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Opening a route.

/** What went wrong while a route loaded: console errors, uncaught errors, failed or refused requests. */
export interface LoadProblems {
  console: string[];
  page: string[];
  requests: string[];
}

/**
 * Signs `page` in to the seeded tournament's buffet (BUF-002) as `name`: through the real endpoint with a request
 * context of its own, then hands the page the cookie without `Secure`, since WebKit never sends a Secure cookie to this
 * run's plain-http 127.0.0.1 (as for the referee); the server still checks the signature and the PIN version.
 */
export async function signInBuffetPage(page: Page, web: string, name = 'Zuzana Balážová'): Promise<void> {
  const api = await playwrightRequest.newContext({ baseURL: web, extraHTTPHeaders: { origin: web } });
  try {
    const res = await api.post('/api/buffet/t/current/signin', {
      headers: { 'x-device-id': SWEEP_DEVICE },
      data: { pin: BUFFET_PIN, name },
    });
    expect(res.status(), 'buffet sign-in').toBe(200);
    const { cookies } = await api.storageState();
    expect(cookies.length, 'the sign-in set a session cookie').toBeGreaterThan(0);
    await page.context().addCookies(cookies.map((c) => ({ ...c, secure: false })));
  } finally {
    await api.dispose();
  }
}

/**
 * Signs in on the real PIN screen of the referee or the buffet (DSH-012 item 8, #1226), as a person does, and waits for
 * the browser's PIN-session note. WebKit keeps no Secure cookie on this run's plain http, so the page may not stay signed
 * in; the specs that need the session itself use `openRoute`'s audiences.
 */
export async function signInOnPinScreen(page: Page, web: string, role: 'referee' | 'buffet'): Promise<void> {
  if (role === 'referee') {
    await page.goto(`${web}/t/current/referee/pin`);
    await page.locator('#ref-pin').fill(PIN);
    await page.locator('#ref-pin').press('Enter');
  } else {
    await page.goto(`${web}/t/current/buffet`);
    await page.getByLabel('PIN BUFETU').fill(BUFFET_PIN);
    await page.getByLabel('TVOJE MENO').fill('Zuzana Balážová');
    await page.getByRole('button', { name: /Prihlásiť sa/ }).click();
  }
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('rally_pin_session:current')), { timeout: 15_000 })
    .toBe(role);
}

/** Signs the page's context in as the seeded admin through the real Better Auth route (no fake, #733). */
export async function signInAdminPage(page: Page, web: string): Promise<void> {
  const res = await page.context().request.post(`${web}/api/auth/sign-in/email`, {
    headers: { origin: web },
    data: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
  });
  expect(res.status(), 'admin sign-in').toBe(200);
}

/** Opens `route` as its audience on a fresh page and waits until it has loaded; returns everything that went wrong. */
export async function openRoute(
  page: Page,
  route: SweepRoute,
  f: SweepFixture,
): Promise<LoadProblems> {
  const problems: LoadProblems = { console: [], page: [], requests: [] };
  page.on('console', (msg) => {
    if (msg.type() === 'error') problems.console.push(msg.text());
  });
  page.on('pageerror', (err) => problems.page.push(err.message));
  page.on('requestfailed', (req) => {
    // A navigation away cancels the requests still running; that is not a failure of the route.
    const reason = req.failure()?.errorText ?? '';
    if (/cancel|abort/i.test(reason)) return;
    problems.requests.push(`${req.method()} ${new URL(req.url()).pathname}: ${reason}`);
  });
  page.on('response', (res) => {
    const url = new URL(res.url());
    if (url.origin === new URL(f.web).origin && res.status() >= 400)
      problems.requests.push(`${res.request().method()} ${url.pathname}: ${res.status()}`);
  });

  // Turnstile is Cloudflare's, not ours: the registration form loads its script in a dev build. Answer it locally.
  await page.route('https://challenges.cloudflare.com/**', (r) =>
    r.fulfill({
      status: 200,
      contentType: 'application/javascript',
      body: `window.turnstile = { render: function(_c, o) { o.callback('sweep-turnstile-token'); return 'w1'; }, reset: function() {}, remove: function() {} };`,
    }),
  );

  if (route.audience === 'referee') {
    await page.addInitScript(
      (device) => window.localStorage.setItem('tournaments:device_id', device),
      SWEEP_DEVICE,
    );
    // The server always marks the referee cookie `Secure` (apps/server/src/lib/cookies.ts), right for production over
    // HTTPS. WebKit never sends a Secure cookie to this run's plain-http 127.0.0.1 (Chromium treats that address as
    // secure, so it does). Sign in through the real endpoint with a request context of its own, then hand the page the
    // same signed cookie without the flag; the server still checks the signature and the PIN version.
    const api = await playwrightRequest.newContext({
      baseURL: f.web,
      extraHTTPHeaders: { origin: f.web },
    });
    try {
      const res = await api.post('/api/referee/signin', {
        headers: { 'x-device-id': SWEEP_DEVICE },
        data: { pin: PIN },
      });
      expect(res.status(), 'referee sign-in').toBe(200);
      const { cookies } = await api.storageState();
      expect(cookies.length, 'the sign-in set a session cookie').toBeGreaterThan(0);
      await page.context().addCookies(cookies.map((c) => ({ ...c, secure: false })));
    } finally {
      await api.dispose();
    }
  }
  if (route.audience === 'buffet') await signInBuffetPage(page, f.web);
  if (route.audience === 'admin') await signInAdminPage(page, f.web);

  const response = await page.goto(`${f.web}${route.url(f)}`);
  expect(response?.ok(), `${route.path}: the page answers`).toBe(true);
  if (route.landsOn) await expect(page).toHaveURL(route.landsOn, { timeout: 15_000 });
  await expect(page.locator('#root > *').first()).toBeVisible({ timeout: 15_000 });
  if (route.ready) await expect(route.ready(page).first()).toBeVisible({ timeout: 15_000 });
  // Live pages poll and hold a socket; "network idle" is the quiet moment between polls.
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => undefined);
  return problems;
}

/** The test title suffix: the route and the size it ran at. */
export function sizeName(projectName: string): string {
  return projectName === 'phone-webkit' ? '390x844' : '1920x1080';
}
