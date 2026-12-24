import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer as createNetServer } from 'node:net';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';

// #1246: the public Groups tab orders each group by the RUL-008 ranking (the owner's revised order of 2026-12-19: win
// percentage, head-to-head, set difference, point difference) and draws the cut line from the same ranking
// (RUL-008 AC5, BRK-002 item 2, DSH-004). Phone (390x844) and TV (1920x1080), WebKit. Nothing is faked: the spec starts
// the real server against a fresh, migrated Postgres database of its own (`createTestDatabase`, PLT-009), seeded with
// a locked group and its finished matches, and a Vite dev server whose /api and /ws proxy points at that server
// (factory lesson #733). The seed is synthetic (docs/05-slovak.md); secrets are made here for this run and never printed.

const ROOT = resolve(__dirname, '..');
const DIVISION = 'e2e-poradie';
const GROUP = 'e2e-poradie-a';
// In seed order: a, b, c, d.
const NAMES = ['Jozef Hruška', 'Martin Tomčík', 'Ján Vlček', 'Peter Novák'];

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
import { groups, groupMemberships } from './src/modules/divisions/group-schema.js';
import { players } from './src/modules/registration/schema.js';
import { matches, games } from './src/modules/scoring/schema.js';
const seed = JSON.parse(process.env.E2E_SEED);
const t = await createTestDatabase();
const done = new Promise((resolve) => { process.stdin.on('end', resolve); process.stdin.resume(); });
try {
  await t.db.insert(tournaments).values({ ...seed.tournament, refereePinHash: await hashPin(process.env.E2E_PIN) });
  await t.db.insert(divisions).values(seed.divisions);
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

/**
 * One division in its group stage, one locked group of four, four finished matches and two still to play:
 * a beat c and d (2 of 2); b beat d 2-0 and lost to c 1-2; c beat b and lost to a. b and c are both 1 of 2; b has the
 * better set difference (+1 against -1), but c beat b, and head-to-head comes first. So the table is a, c, b, d, and the
 * first two (a and c) are above the line. a v b and c v d are scheduled.
 */
function seedRows() {
  const ids = NAMES.map(() => randomUUID());
  const [a, b, c, d] = ids as [string, string, string, string];
  const played: Array<[string, string, Array<[number, number]>]> = [
    [a, c, [[11, 5], [11, 5]]],
    [a, d, [[11, 5], [11, 5]]],
    [b, d, [[11, 5], [11, 5]]],
    [c, b, [[11, 9], [9, 11], [11, 9]]],
  ];
  const matchRows = played.map(([winner, loser], i) => ({
    id: `e2e-poradie-m${i + 1}`, divisionId: DIVISION, groupId: GROUP, stage: 'group', round: i + 1,
    playerAId: winner, playerBId: loser, status: 'completed', winnerId: winner, bestOf: 3,
  }));
  return {
    tournament: {
      id: 'current',
      name: 'Rally — Slovenský pohár',
      date: '2026-12-29',
      venue: 'Športová hala',
      status: 'Running',
      registrationKeyHash: 'e2e-registration-key-hash-not-real',
      pinVersion: 1,
    },
    divisions: [{ id: DIVISION, tournamentId: 'current', name: 'Muži 18–35', groupSize: 4, qualifiersCount: 2, stage: 'group_stage' }],
    players: NAMES.map((name, i) => ({
      id: ids[i], tournamentId: 'current', name, age: 25 + i, sex: 'M',
      personalTokenHash: `e2e-token-hash-not-real-${i}`, divisionId: DIVISION, status: 'active', source: 'admin',
    })),
    groups: [{ id: GROUP, divisionId: DIVISION, name: 'Skupina A', locked: true }],
    memberships: ids.map((playerId, i) => ({ id: `${GROUP}-m${i}`, groupId: GROUP, playerId, position: i + 1 })),
    matches: [
      ...matchRows,
      { id: 'e2e-poradie-m5', divisionId: DIVISION, groupId: GROUP, stage: 'group', round: 3, playerAId: a, playerBId: b, status: 'scheduled', bestOf: 3 },
      { id: 'e2e-poradie-m6', divisionId: DIVISION, groupId: GROUP, stage: 'group', round: 3, playerAId: c, playerBId: d, status: 'scheduled', bestOf: 3 },
    ],
    games: matchRows.flatMap((m, i) => played[i]![2].map(([pointsA, pointsB], s) => ({
      id: `${m.id}-s${s + 1}`, matchId: m.id, index: s + 1, pointsA, pointsB, endedAt: '2026-12-29T10:00:00Z',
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
        ADMIN_1_EMAIL: 'spravca-e2e-poradie@example.test',
        ADMIN_1_PASSWORD: randomBytes(18).toString('hex'),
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

test.describe('RUL-008 and DSH-004: the Groups tab follows the group ranking', () => {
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

  test('RUL-008 AC1, AC5, BRK-002 AC2: win percentage first and head-to-head before set difference; no shared place, and the cut line falls below the first two', async ({ page }) => {
    test.setTimeout(90_000);
    await page.goto(`${stack!.web}/t/current/groups`);
    const card = page.locator('.group-card', { hasText: 'Skupina A' });
    const rows = card.locator('.standings-row');
    await expect(rows).toHaveCount(4, { timeout: 30_000 });
    const [a, b, c, d] = NAMES as [string, string, string, string];
    const expected: Array<[string, string, string]> = [['1', a, '4'], ['2', c, '3'], ['3', b, '3'], ['4', d, '2']];
    for (const [i, [position, name, points]] of expected.entries()) {
      const row = rows.nth(i);
      await expect(row.locator('.standings-player b')).toHaveText(position);
      await expect(row.locator('.standings-player')).toContainText(name);
      await expect(row.locator('strong[role="cell"]')).toHaveText(points);
    }
    // The first two go through, and the line is drawn after the second row only.
    await expect(rows.nth(0)).toHaveAttribute('data-mark', 'in');
    await expect(rows.nth(1)).toHaveAttribute('data-mark', 'in');
    await expect(rows.nth(1)).toHaveClass(/standings-cut/);
    await expect(card.locator('.standings-cut')).toHaveCount(1);
    await expect(card.locator('[data-mark="tie"]')).toHaveCount(0);
    // Public screens never show age or sex.
    await expect(card).not.toContainText(/\bvek\b|pohlavie/i);
    // The table fits the screen: no horizontal scroll on the page.
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test('DSH-004 AC5: at 390 px and at 320 px long names wrap beside the marks, no column is cut off and nothing scrolls sideways', async ({ page }) => {
    test.setTimeout(90_000);
    // The server's own answer with longer synthetic names and a club player, so both marks stand beside a long name.
    await page.route(/\/api\/public\/(.*\/)?standings/, async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as {
        divisions: Array<{ groups: Array<{ standings: Array<{ name: string; ineligible?: boolean; setsFor: number; setsAgainst: number }> }> }>;
      };
      const rows = body.divisions[0]!.groups[0]!.standings;
      rows[0]!.name = 'Katarína Kováčová-Horváthová';
      rows[3]!.name = 'Maximilián Šimkovič-Balážovský';
      rows[3]!.ineligible = true;
      // Two-digit set totals on both sides, the widest the column has to hold.
      rows[0]!.setsFor = 12;
      rows[0]!.setsAgainst = 10;
      await route.fulfill({ response, json: body });
    });
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`${stack!.web}/t/current/groups`);
      const card = page.locator('.group-card', { hasText: 'Skupina A' });
      await expect(card.locator('.standings-row')).toHaveCount(4, { timeout: 30_000 });
      await expect(card.getByText('POSTUPUJE').first()).toBeVisible();
      await expect(card.getByText('MIMO POSTUPU')).toBeVisible();
      for (const name of ['Odohrané zápasy', 'Prehry', 'Výhry']) await expect(card.getByRole('columnheader', { name })).toBeVisible();
      const cut = await card.evaluate((el) => {
        const edge = el.getBoundingClientRect().right;
        const cells = [...el.querySelectorAll('.standings-table [role="cell"], .standings-table [role="columnheader"], .standings-player em')];
        return cells.filter((c) => c.getBoundingClientRect().right > edge + 0.5 || c.scrollWidth > c.clientWidth + 1).length;
      });
      expect(cut, `cut off at ${width}px`).toBe(0);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, `sideways scroll at ${width}px`).toBeLessThanOrEqual(0);
    }
  });
});
