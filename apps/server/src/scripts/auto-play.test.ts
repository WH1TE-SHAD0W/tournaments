import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { serve, type ServerType } from '@hono/node-server';
import { and, eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { createTestDatabase } from '../lib/test-db.js';
import type { Db } from '../lib/db.js';
import type { Logger } from '../lib/logger.js';
import { createAuth } from '../modules/auth/auth.js';
import { user } from '../modules/auth/schema.js';
import { tournaments } from '../modules/tournament/schema.js';
import { hashPin } from '../modules/tournament/service.js';
import { divisions } from '../modules/divisions/schema.js';
import { groups, groupMemberships } from '../modules/divisions/group-schema.js';
import { createDivisionsService } from '../modules/divisions/service.js';
import { players } from '../modules/registration/schema.js';
import { tables } from '../modules/tables/schema.js';
import { matches, games } from '../modules/scoring/schema.js';
import { parseAutoPlayArgs, runAutoPlay, type AutoPlayOptions } from './auto-play.js';

// A generated test PIN, never a real one.
const PIN = '8642';

// Synthetic players from docs/05-slovak.md, two groups of three.
const GROUP_A = ['Jozef Horváth', 'Mária Kováčová', 'Peter Novák'];
const GROUP_B = ['Lucia Szabová', 'Martin Tóth', 'Zuzana Balážová'];

/** A tournament in its group stage: one division, two locked groups with their Berger fixtures dealt to two tables. */
async function seedTournament(db: Db) {
  await db.insert(tournaments).values({ id: 'current',
    name: 'Rally — Slovenský pohár', date: '2026-12-29', venue: 'Bratislava', status: 'Running', settings: '{}',
    registrationKeyHash: 'test-reg-hash', refereePinHash: await hashPin(PIN), pinVersion: 1,
  });
  await db.insert(tables).values([
    { id: 'tbl-1', tournamentId: 'current', label: 'Stôl 1' },
    { id: 'tbl-2', tournamentId: 'current', label: 'Stôl 2' },
  ]);
  await db.insert(divisions).values({
    id: 'd1', tournamentId: 'current', name: 'Muži 18–35', stage: 'pool', qualifiersMode: 'per_group', qualifiersCount: 2, tieDecider: 'head_to_head',
  });
  for (const [g, names] of [['ga', GROUP_A], ['gb', GROUP_B]] as const) {
    await db.insert(groups).values({ id: g, divisionId: 'd1', name: g === 'ga' ? 'A' : 'B' });
    for (const [i, name] of names.entries()) {
      const id = randomUUID();
      await db.insert(players).values({ tournamentId: 'current', id, name, age: 30, sex: 'M', divisionId: 'd1', personalTokenHash: `test-token-${id}` });
      await db.insert(groupMemberships).values({ id: randomUUID(), groupId: g, playerId: id, position: i + 1 });
    }
  }
  // DIV-008: locking the groups generates the fixtures and deals them into the table queues (TAB-002).
  await createDivisionsService().lockDivisionGroupsAndGenerateFixtures(db, 'd1');
}

interface Running {
  db: Db;
  baseUrl: string;
  close: () => Promise<void>;
}

const opened: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (opened.length) await opened.pop()!();
});

/** The app on a real port (real HTTP, real Postgres), as the script meets it on staging. */
async function startServer(): Promise<Running> {
  const t = await createTestDatabase();
  const quiet = () => {};
  const logger: Logger = { debug: quiet, info: quiet, warn: quiet, error: quiet, log: quiet };
  const app = createApp({ db: t.db, logger });
  const server: ServerType = await new Promise((resolve) => {
    const s = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' }, () => resolve(s));
  });
  const { port } = server.address() as AddressInfo;
  const close = async () => {
    await new Promise<void>((r) => server.close(() => r()));
    await t.cleanup();
  };
  opened.push(close);
  return { db: t.db, baseUrl: `http://127.0.0.1:${port}`, close };
}

function fastOptions(baseUrl: string, lines: string[], extra: Partial<AutoPlayOptions> = {}): AutoPlayOptions {
  return {
    baseUrl, pin: PIN, seed: 7, tapDelayMs: 0, matchDelayMs: 0, pollMs: 20, referees: 2, idleExitMs: 5000,
    log: (line) => lines.push(line), ...extra,
  };
}

async function adminCookie(db: Db): Promise<string> {
  const auth = createAuth(db);
  await auth.api.signUpEmail({ body: { email: 'admin@example.test', password: 'Password123!', name: 'Admin' }, asResponse: false });
  await db.update(user).set({ role: 'platform_admin', emailVerified: true }).where(eq(user.email, 'admin@example.test'));
  const res = await auth.api.signInEmail({ body: { email: 'admin@example.test', password: 'Password123!' }, asResponse: true });
  return res.headers.get('set-cookie') ?? '';
}

async function adminCall(baseUrl: string, cookie: string, method: 'GET' | 'POST', path: string, body?: unknown) {
  const res = await fetch(`${baseUrl}/api/admin/playoffs/${path}`, {
    method,
    headers: { cookie, 'Content-Type': 'application/json', ...(method === 'POST' ? { 'x-request-id': randomUUID() } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as any }; // eslint-disable-line @typescript-eslint/no-explicit-any
}

const stageMatches = (db: Db, stage: 'group' | 'playoff') =>
  db.select().from(matches).where(and(eq(matches.divisionId, 'd1'), eq(matches.stage, stage)));

/** Every finished match's sets keyed by its players' names, to compare two runs. */
async function scoresByPlayers(db: Db) {
  const names = new Map((await db.select().from(players)).map((p) => [p.id, p.name]));
  const out: Record<string, string> = {};
  for (const m of await stageMatches(db, 'group')) {
    const sets = (await db.select().from(games).where(eq(games.matchId, m.id))).sort((a, b) => a.index - b.index);
    out[`${names.get(m.playerAId!)} – ${names.get(m.playerBId!)}`] = sets.map((g) => `${g.pointsA}:${g.pointsB}`).join(' ');
  }
  return out;
}

describe('PLT-011 item 2: the rehearsal auto-player plays through the real endpoints', () => {
  it('PLT-011 AC2: signs in with the PIN, starts, taps, confirms sets and finishes every group match over HTTP; standings fill, and a confirmed bracket advances to its final', async () => {
    const { db, baseUrl } = await startServer();
    await seedTournament(db);
    const groupMatches = await stageMatches(db, 'group');
    expect(groupMatches).toHaveLength(6);

    const lines: string[] = [];
    const summary = await runAutoPlay(fastOptions(baseUrl, lines));
    expect(summary.matchesFinished).toBe(6);
    expect(summary.matchesAbandoned).toBe(0);
    expect(summary.taps).toBeGreaterThanOrEqual(6 * 2 * 11);

    // Every group match finished through the referee flow: completed, a winner, 2 or 3 real sets stored by confirm-set.
    for (const m of await stageMatches(db, 'group')) {
      expect(m.status).toBe('completed');
      expect([m.playerAId, m.playerBId]).toContain(m.winnerId);
      expect(m.refereeName).toBe('Auto rozhodca');
      const sets = await db.select().from(games).where(eq(games.matchId, m.id));
      expect(sets.length).toBeGreaterThanOrEqual(2);
      expect(sets.length).toBeLessThanOrEqual(3);
      for (const g of sets) expect(Math.max(g.pointsA ?? 0, g.pointsB ?? 0)).toBeGreaterThanOrEqual(11);
    }

    // The public standings (what the dashboard and the TV read) are filled: each player played twice.
    const standings = await (await fetch(`${baseUrl}/api/public/standings?divisionId=d1`)).json() as {
      divisions: { groups: { standings: { played: number; won: number }[] }[] }[];
    };
    const rows = standings.divisions[0]!.groups.flatMap((g) => g.standings);
    expect(rows).toHaveLength(6);
    for (const r of rows) expect(r.played).toBe(2);
    expect(rows.reduce((n, r) => n + r.won, 0)).toBe(6);

    // The admin confirms the bracket (top two of each group); the auto-player plays it and the bracket advances.
    const cookie = await adminCookie(db);
    expect((await adminCall(baseUrl, cookie, 'POST', 'd1/seed-draw')).status).toBe(200);
    const preview = await adminCall(baseUrl, cookie, 'GET', 'd1/bracket-preview');
    expect(preview.status).toBe(200);
    const confirmed = await adminCall(baseUrl, cookie, 'POST', 'd1/bracket', { mode: 'byes', version: preview.body.version });
    expect(confirmed.status).toBe(201);

    const playoff = await runAutoPlay(fastOptions(baseUrl, lines));
    expect(playoff.matchesFinished).toBe(4);
    const bracket = await stageMatches(db, 'playoff');
    expect(bracket).toHaveLength(4);
    for (const m of bracket) {
      expect(m.status).toBe('completed');
      expect(m.playerAId).not.toBeNull();
      expect(m.playerBId).not.toBeNull();
      expect([m.playerAId, m.playerBId]).toContain(m.winnerId);
    }
    // The final's players are the semi-final winners: the bracket advanced through the real finish route.
    const semis = bracket.filter((m) => m.round === 1);
    const final = bracket.find((m) => m.round === 2 && semis.some((s) => s.nextMatchId === m.id))!;
    expect(new Set([final.playerAId, final.playerBId])).toEqual(new Set(semis.map((s) => s.winnerId)));

    // Never the PIN or a player's name in the output. Match ids are random hex and are logged by their
    // first 8 characters, which can hold the PIN's digits by chance: mask exactly those ids first.
    const output = lines.join('\n');
    let masked = output;
    for (const { id } of await db.select({ id: matches.id }).from(matches)) masked = masked.replaceAll(id.slice(0, 8), '<match>');
    expect(masked).not.toContain(PIN);
    for (const name of [...GROUP_A, ...GROUP_B]) {
      expect(output).not.toContain(name);
      expect(output).not.toContain(name.split(' ')[1]!);
    }
  }, 120_000);

  it('PLT-011 AC2: the same seed plays the same scores on the same seeded tournament; another seed plays others', async () => {
    const run = async (seed: number) => {
      const { db, baseUrl, close } = await startServer();
      await seedTournament(db);
      await runAutoPlay(fastOptions(baseUrl, [], { seed }));
      const scores = await scoresByPlayers(db);
      await close();
      opened.pop();
      return scores;
    };
    const first = await run(11);
    const again = await run(11);
    const other = await run(12);
    expect(Object.keys(first)).toHaveLength(6);
    expect(again).toEqual(first);
    expect(other).not.toEqual(first);
  }, 120_000);

  it('PLT-011 AC2: stopped mid-match (Ctrl+C), the next run resumes the live match from the server\'s sequence and finishes it', async () => {
    const { db, baseUrl } = await startServer();
    await seedTournament(db);
    const signal = { stopped: false };
    let taps = 0;
    const counting = (async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).endsWith('/tap') && ++taps === 15) signal.stopped = true;
      return fetch(url, init);
    }) as typeof fetch;
    const first = await runAutoPlay(fastOptions(baseUrl, [], { referees: 1, signal, fetch: counting }));
    expect(first.matchesFinished).toBe(0);
    const live = (await stageMatches(db, 'group')).filter((m) => m.status === 'in_play');
    expect(live).toHaveLength(1);

    const lines: string[] = [];
    const second = await runAutoPlay(fastOptions(baseUrl, lines, { referees: 1 }));
    expect(lines.some((l) => l.includes(`resumes match ${live[0]!.id.slice(0, 8)}`))).toBe(true);
    expect(second.matchesFinished).toBe(6);
    expect(second.matchesAbandoned).toBe(0);
    expect((await stageMatches(db, 'group')).every((m) => m.status === 'completed')).toBe(true);
  }, 120_000);

  it('PLT-011 AC2: a wrong PIN is refused without the PIN in the error', async () => {
    const { db, baseUrl } = await startServer();
    await seedTournament(db);
    const error = await runAutoPlay(fastOptions(baseUrl, [], { pin: '1111' })).catch((e: Error) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe('auto-play: referee sign-in refused (HTTP 401)');
    expect((await stageMatches(db, 'group')).every((m) => m.status !== 'completed')).toBe(true);
  });
});

describe('PLT-011 AC3: the auto-player refuses production unless a flag names it', () => {
  const env = process.env.NODE_ENV;
  afterEach(() => {
    process.env.NODE_ENV = env;
  });

  it('PLT-011 AC3: with NODE_ENV=production it refuses before sending any request', async () => {
    process.env.NODE_ENV = 'production';
    const calls: string[] = [];
    const spy = (async (url: string | URL | Request) => {
      calls.push(String(url));
      return new Response(null, { status: 500 });
    }) as typeof fetch;
    await expect(runAutoPlay({ baseUrl: 'http://localhost:3000', pin: PIN, seed: 1, fetch: spy, log: () => {} }))
      .rejects.toThrow(/PLT-011 AC3: Refusing to run auto-play against production/);
    expect(calls).toHaveLength(0);
  });

  it('PLT-011 AC3: a production address is refused; --allow-prod lets it through to the sign-in', async () => {
    process.env.NODE_ENV = 'test';
    const calls: string[] = [];
    const spy = (async (url: string | URL | Request) => {
      calls.push(String(url));
      return new Response(JSON.stringify({ code: 'UNAUTHORIZED' }), { status: 401 });
    }) as typeof fetch;
    const base = { baseUrl: 'https://prod.example.test', pin: PIN, seed: 1, fetch: spy, log: () => {} };
    await expect(runAutoPlay(base)).rejects.toThrow(/Refusing to run auto-play against production/);
    expect(calls).toHaveLength(0);

    const { options } = parseAutoPlayArgs(['--base-url', 'https://prod.example.test', '--allow-prod'], {});
    expect(options.allowProd).toBe(true);
    await expect(runAutoPlay({ ...base, ...options })).rejects.toThrow('auto-play: referee sign-in refused (HTTP 401)');
    expect(calls).toEqual(['https://prod.example.test/api/referee/signin']);
  });

  it('PLT-011 AC3: the PIN is never a command-line argument; pace and seed are', () => {
    expect(() => parseAutoPlayArgs(['--pin', PIN], {})).toThrow('REFEREE_PIN');
    const { options } = parseAutoPlayArgs(['--seed=42', '--tap-delay-ms', '50', '--referees', '3', '--follow'], { AUTO_PLAY_BASE_URL: 'http://localhost:4000' });
    expect(options).toMatchObject({ seed: 42, tapDelayMs: 50, referees: 3, follow: true, baseUrl: 'http://localhost:4000' });
    expect(options.allowProd).toBeUndefined();
  });
});
