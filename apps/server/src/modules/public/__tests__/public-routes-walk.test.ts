import { createHash, randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../../app.js';
import { createMemoryBlobStore, sponsorLogoKey } from '../../../lib/blob-store.js';
import { createTestDatabase, type TestDatabase } from '../../../lib/test-db.js';
import type { HealthListener } from '../../health/service.js';
import { playerDetections } from '../../detection/schema.js';
import { tournaments } from '../../tournament/schema.js';
import { divisions } from '../../divisions/schema.js';
import { groups, groupMemberships } from '../../divisions/group-schema.js';
import { players } from '../../registration/schema.js';
import { hashPersonalToken } from '../../registration/service.js';
import { tables } from '../../tables/schema.js';
import { sponsors } from '../../sponsors/schema.js';
import { refreshments } from '../../buffet/schema.js';
import { hashPin } from '../../tournament/service.js';
import { games, issueFlags, matches } from '../../scoring/schema.js';
import { signIn, symmetricGroup } from '../../playoffs/helpers.test-util.js';
import { publicPlayerPageSchema } from '../schemas.js';
import { expectPublicResponse, findForbiddenKeys } from './public-fields.js';

/**
 * PRV-001 AC2 / PLT-002 AC2 (#431): one safety net over every public endpoint. The routes are read from the
 * app itself (`app.routes`), so a route added later is called here without editing this file; a route the
 * walk cannot make answer 200 fails until it gets a request below. Every private field of every seeded
 * player is filled with a distinct value, and no public answer may hold any of them.
 */

type Db = TestDatabase['db'];
type App = ReturnType<typeof createApp>;

/** Prefixes that are not public: each GET under them must refuse a request without credentials. */
const GUARDED_PREFIXES = ['/api/admin/', '/api/referee/', '/api/auth/', '/api/buffet/'] as const;

/** Public routes that write (registration and the PIN sign-in). A new one fails the walk until it is reviewed. */
const KNOWN_PUBLIC_WRITES = [
  'POST /api/register',
  'POST /api/public/t/:tournamentId/register',
  'POST /api/referee/signin',
  'POST /api/referee/signout',
  // #1029: the same PIN sign-in and sign-out for one tournament (SCO-001 item 6).
  'POST /api/referee/t/:tournamentId/signin',
  'POST /api/referee/t/:tournamentId/signout',
  // #1089: the buffet PIN sign-in and sign-out of one tournament (BUF-002).
  'POST /api/buffet/t/:tournamentId/signin',
  'POST /api/buffet/t/:tournamentId/signout',
  // #1090: confirm and undo a player's food, behind the buffet session (401 without it, BUF-007 item 3;
  // apps/server/src/modules/buffet/__tests__/buffet-page.test.ts).
  'POST /api/buffet/t/:tournamentId/players/:playerId',
  'DELETE /api/buffet/t/:tournamentId/players/:playerId',
];

const REG_KEY = 'test-reg-key-not-real-431';
const REG_KEY_HASH = createHash('sha256').update(REG_KEY).digest('hex');
const PIN_HASH = 'test-pin-hash-not-real-431';
const DEVICE = 'test-device-not-real-431';
const SPONSOR_ID = '00000000-0000-4000-8000-000000001390';
const LOGO_KEY = sponsorLogoKey('current', SPONSOR_ID, 'c'.repeat(64));
/** SPN-009 AC2: when player `m4` got food; only the page of their own token may show it. */
const SERVED_AT = '2026-12-29T11:22:33.444Z';
/** PRV-001 AC7: when every seeded player arrived; no public, referee or buffet answer may show it. */
const ARRIVED_AT = '2026-12-29T06:17:28.391Z';
const REFEREE_PIN = '71935028';
const BUFFET_PIN = '48203917';
const FLAG_REFEREE = 'Rozhodca-flag-not-public-431';
const ADMIN_EMAIL = 'admin-431@example.test';

interface Seeded {
  id: string;
  name: string;
  /** REG-008 item 5: the name public answers show: the nickname when the player hides the real name. */
  publicName: string;
  token: string;
  tokenHash: string;
  phone: string;
  email: string;
}

/** One test's tournament: the app, the seeded players and every value put in a private field. */
interface Ctx {
  db: Db;
  app: App;
  seeded: Record<string, Seeded>;
  /** None of these may appear in any public answer (raw text check). */
  privateValues: string[];
}

/**
 * REG-008: the players shown publicly under a nickname, by seed key. `m4` is in the men's bracket, `k0` has a finished
 * and a called match, `k2` a live and a called one, `kw` is withdrawn and `pending` has no division yet.
 */
const NICKNAMES: Record<string, string | undefined> = { m4: 'Mrkva', k0: 'Majka', k2: 'Zuzka', kw: 'Evička', pending: 'Žofka' };

let nextPhone = 905100200;
async function addPlayer(
  { db, seeded, privateValues }: Ctx,
  key: string,
  name: string,
  opts: { age: number; sex: 'M' | 'F'; divisionId: string | null; status?: 'active' | 'withdrawn' | 'waitlist' | 'pending'; nickname?: string },
): Promise<string> {
  const token = `test-token-not-real-${key}-${randomUUID()}`;
  const tokenHash = hashPersonalToken(token);
  const phone = `+421${nextPhone++}`;
  const email = `${key}@example.test`;
  const [row] = await db.insert(players).values({ tournamentId: 'current',
    name, age: opts.age, sex: opts.sex, phone, email, personalTokenHash: tokenHash,
    divisionId: opts.divisionId, status: opts.status ?? 'active', source: 'qr',
    arrivedAt: new Date(ARRIVED_AT),
    showName: opts.nickname === undefined, nickname: opts.nickname ?? null,
  }).returning();
  seeded[key] = { id: row!.id, name, publicName: opts.nickname ?? name, token, tokenHash, phone, email };
  privateValues.push(token, tokenHash, phone, email);
  // PRV-001 item 1: a nicknamed player's real name is as private as the phone number.
  if (opts.nickname !== undefined) privateValues.push(name);
  return row!.id;
}

/**
 * Two divisions: men (d1) with three finished groups and a confirmed bracket (a quarter-final in play),
 * kids (k1) in the group stage with a live match on table 2, a called match and a queue; plus pending,
 * waitlisted and withdrawn players, a referee flag and an admin account.
 */
async function seed(ctx: Ctx, cookie: string) {
  const { db, app } = ctx;
  await db.insert(tournaments).values({ id: 'current',
    name: 'Rally — Slovenský pohár', date: '2026-12-29', venue: 'Bratislava', status: 'Running', settings: '{"contactFields":{"phone":true,"email":true}}',
    registrationKeyHash: REG_KEY_HASH, refereePinHash: PIN_HASH, pinVersion: 4,
  });
  await db.insert(divisions).values([
    { id: 'd1', tournamentId: 'current', name: 'Muži 18–35', stage: 'group_stage', qualifiersMode: 'per_group', qualifiersCount: 2, tieDecider: 'head_to_head' },
    { id: 'k1', tournamentId: 'current', name: 'Deti do 18', stage: 'group_stage' },
  ]);
  await db.insert(tables).values([
    { id: 'tbl-1', tournamentId: 'current', label: 'Stôl 1' },
    { id: 'tbl-2', tournamentId: 'current', label: 'Stôl 2', status: 'in_play' },
  ]);

  const men = [
    'Jozef Horváth', 'Peter Novák', 'Martin Tóth', 'Ján Varga', 'Ján Mrkvička',
    'Jozef Horváth ml.', 'Peter Novák st.', 'Martin Tóth ml.', 'Ján Varga st.',
  ];
  const ids: string[] = [];
  for (const [i, name] of men.entries()) ids.push(await addPlayer(ctx, `m${i}`, name, { age: 20 + i, sex: 'M', divisionId: 'd1', nickname: NICKNAMES[`m${i}`] }));
  await symmetricGroup(db, 'ga', ids.slice(0, 3));
  await symmetricGroup(db, 'gb', ids.slice(3, 6));
  await symmetricGroup(db, 'gc', ids.slice(6, 9));

  const admin = (method: string, path: string, body?: unknown) => app.request(`/api/admin/playoffs/${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Cookie: cookie, ...(method !== 'GET' ? { 'x-request-id': randomUUID() } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  expect((await admin('POST', 'd1/seed-draw')).status).toBe(200);
  const preview = (await (await admin('GET', 'd1/bracket-preview')).json()) as { version: number };
  expect((await admin('POST', 'd1/bracket', { mode: 'byes', version: preview.version })).status).toBe(201);
  // A quarter-final in play, locked to a referee's device (the device must never be public).
  const [qf] = await db.select().from(matches).where(and(eq(matches.divisionId, 'd1'), eq(matches.stage, 'playoff'), eq(matches.round, 1))).limit(1);
  await db.update(matches).set({ status: 'in_play', tableId: 'tbl-1', refereeName: 'Martin Tóth', lockDeviceId: DEVICE, lockExpiry: new Date(Date.now() + 60_000) })
    .where(eq(matches.id, qf!.id));

  const kids = [
    { key: 'k0', name: 'Mária Kováčová', sex: 'F' as const, age: 12 },
    { key: 'k1', name: 'Lucia Szabová', sex: 'F' as const, age: 13 },
    { key: 'k2', name: 'Zuzana Balážová', sex: 'F' as const, age: 14 },
    { key: 'k3', name: 'Katarína Molnárová', sex: 'F' as const, age: 15 },
  ];
  const kidIds: string[] = [];
  for (const k of kids) kidIds.push(await addPlayer(ctx, k.key, k.name, { age: k.age, sex: k.sex, divisionId: 'k1', nickname: NICKNAMES[k.key] }));
  const withdrawn = await addPlayer(ctx, 'kw', 'Eva Hudáková', { age: 16, sex: 'F', divisionId: 'k1', status: 'withdrawn', nickname: NICKNAMES.kw });
  await addPlayer(ctx, 'pending', 'Žofia Kováčová', { age: 11, sex: 'F', divisionId: null, status: 'pending', nickname: NICKNAMES.pending });
  await addPlayer(ctx, 'waitlist', 'Zuzana Kráľová', { age: 17, sex: 'F', divisionId: null, status: 'waitlist' });

  await db.insert(groups).values({ id: 'gk', divisionId: 'k1', name: 'Skupina A', locked: true });
  await db.insert(groupMemberships).values([...kidIds, withdrawn].map((playerId, i) => ({ id: `gk-m${i}`, groupId: 'gk', playerId, position: i + 1 })));
  const t = new Date('2026-12-29T10:00:00Z');
  const [k0, k1, k2, k3] = kidIds as [string, string, string, string];
  await db.insert(matches).values([
    { id: 'kx-done', divisionId: 'k1', groupId: 'gk', round: 1, playerAId: k0, playerBId: k1, status: 'completed', winnerId: k0, bestOf: 3 },
    { id: 'kx-live', divisionId: 'k1', groupId: 'gk', round: 1, playerAId: k2, playerBId: k3, status: 'in_play', tableId: 'tbl-2', refereeName: 'Peter Novák', lockDeviceId: DEVICE, lockExpiry: new Date(Date.now() + 60_000), bestOf: 3 },
    { id: 'kx-called', divisionId: 'k1', groupId: 'gk', round: 2, playerAId: k0, playerBId: k2, status: 'called', tableId: 'tbl-2', queuePosition: 1, bestOf: 3 },
    { id: 'kx-queued', divisionId: 'k1', groupId: 'gk', round: 2, playerAId: k1, playerBId: k3, status: 'scheduled', tableId: 'tbl-2', queuePosition: 2, bestOf: 3 },
    { id: 'kx-wd', divisionId: 'k1', groupId: 'gk', round: 3, playerAId: k0, playerBId: withdrawn, status: 'walkover', winnerId: k0, bestOf: 3 },
  ]);
  await db.insert(games).values([
    { id: 'kx-done-g1', matchId: 'kx-done', index: 1, pointsA: 11, pointsB: 6, endedAt: t },
    { id: 'kx-done-g2', matchId: 'kx-done', index: 2, pointsA: 11, pointsB: 8, endedAt: t },
    { id: 'kx-live-g1', matchId: 'kx-live', index: 1, pointsA: 11, pointsB: 9, endedAt: t },
    { id: 'kx-live-g2', matchId: 'kx-live', index: 2, pointsA: 4, pointsB: 7, startedAt: t },
  ]);
  await db.insert(sponsors).values({ id: SPONSOR_ID, tournamentId: 'current', name: 'Pekáreň Kováč', category: 'catering', cateringItem: 'Hot dog', logoKey: LOGO_KEY, logoContentType: 'image/png', sortOrder: 0, createdAt: t });
  await db.insert(refreshments).values({ tournamentId: 'current', playerId: ctx.seeded.m4!.id, receivedAt: new Date(SERVED_AT) });
  await db.insert(issueFlags).values({ kind: 'dispute', refereeName: FLAG_REFEREE, tableId: 'tbl-2', matchId: 'kx-live' });
}

/** Values for path parameters, by name; a route whose parameter is not here (or never answers 200) fails the walk. */
const PARAMS: Record<string, string[]> = { id: ['tbl-1', 'tbl-2'], tournamentId: ['current'], sponsorId: [SPONSOR_ID] };

/** Extra query strings per public route, on top of the bare request; filled in once the players are seeded. */
function queries({ seeded }: Ctx): Record<string, string[]> {
  return {
    '/api/public/standings': ['?divisionId=d1', '?divisionId=k1'],
    '/api/public/matches': ['?filter=playing', '?filter=upcoming', '?filter=finished', '?divisionId=k1', '?q=Kovacova', '?q=Majka'],
    '/api/public/bracket': ['?divisionId=d1', '?divisionId=k1'],
    // DSH-001 item 5 (#1028): the same reads under the tournament's id.
    '/api/public/t/:tournamentId/standings': ['?divisionId=d1', '?divisionId=k1'],
    '/api/public/t/:tournamentId/matches': ['?filter=playing', '?filter=upcoming', '?filter=finished', '?divisionId=k1', '?q=Kovacova', '?q=Majka'],
    '/api/public/t/:tournamentId/bracket': ['?divisionId=d1', '?divisionId=k1'],
    '/api/player': Object.values(seeded).map((p) => `?token=${encodeURIComponent(p.token)}`),
    '/api/register': [`?t=${REG_KEY}`],
    // #1027: the same two routes under the tournament (REG-001 item 5, REG-003 item 5).
    '/api/public/t/:tournamentId/player': Object.values(seeded).map((p) => `?token=${encodeURIComponent(p.token)}`),
    '/api/public/t/:tournamentId/register': [`?t=${REG_KEY}`],
  };
}

/**
 * Public routes whose keys are public settings, not player data, and so carry a word the key filter refuses:
 * each is held to its exact shape instead (stricter than the filter). Every other route gets the full check.
 */
const EXACT_SHAPES: Record<string, (body: unknown) => void> = {
  // REG-002 AC1: which optional contact fields the form shows (booleans), never a value.
  '/api/register': (body) => expect(body).toEqual({ open: expect.any(Boolean), fields: { phone: expect.any(Boolean), email: expect.any(Boolean) } }),
  '/api/public/t/:tournamentId/register': (body) =>
    expect(body).toEqual({ open: expect.any(Boolean), fields: { phone: expect.any(Boolean), email: expect.any(Boolean) } }),
  // PLT-002 AC3: the three public settings, each a text or null.
  '/api/config': (body) => {
    expect(Object.keys(body as object).sort()).toEqual(['release', 'sentryDsn', 'turnstileSiteKey']);
    for (const v of Object.values(body as object)) expect(v === null || typeof v === 'string').toBe(true);
  },
};

/** Public routes that answer an image (SPN-005). */
const IMAGE_ROUTES = new Set(['/api/public/t/:tournamentId/sponsors/:sponsorId/logo']);

function expand(path: string): string[] {
  const names = [...path.matchAll(/:([A-Za-z0-9_]+)/g)].map((m) => m[1]!);
  let out = [path];
  for (const name of names) {
    const values = PARAMS[name] ?? [`missing-param-${name}`];
    out = out.flatMap((p) => values.map((v) => p.replace(`:${name}`, encodeURIComponent(v))));
  }
  return out;
}

const isGuarded = (path: string) => GUARDED_PREFIXES.some((prefix) => path.startsWith(prefix));
const isConcrete = (path: string) => !path.includes('*');

/** The checks every public answer must pass (PRV-001 AC2). */
function expectNoPrivateData({ privateValues, seeded }: Ctx, route: string, url: string, text: string) {
  // SPN-005: a logo is an image, not JSON; the text checks below still apply to it.
  const body: unknown = IMAGE_ROUTES.has(route) ? null : JSON.parse(text);
  const exact = EXACT_SHAPES[route];
  if (exact) exact(body);
  else expect(findForbiddenKeys(body), `${url}: private key in the answer`).toEqual([]);
  for (const value of privateValues) expect(text.includes(value), `${url}: seeded private value in the answer`).toBe(false);
  // SPN-009 AC2: a serving time only on the served player's own page.
  if (!url.includes(seeded.m4!.token) && url !== '/api/player (m4)') expect(text, `${url}: a serving time`).not.toContain('11:22:33');
  // PRV-001 AC7: no arrival time, in UTC or as Postgres text.
  expect(text, `${url}: an arrival time`).not.toContain('06:17:28');
  // Statuses other than withdrawn are never shown; no public enum uses these words (DSH and LIV schemas).
  for (const status of ['"active"', '"pending"', '"waitlist"']) expect(text, `${url}: player status`).not.toContain(status);
  // No hash of any kind (sha256 hex).
  expect(/[0-9a-f]{64}/i.test(text), `${url}: hash-like value`).toBe(false);
}

const connected: HealthListener = {
  getState: () => ({ status: 'connected', attempts: 0, channels: 0, lastConnectedAt: new Date().toISOString() }) as ReturnType<HealthListener['getState']>,
};

/** A fresh database with the full seed, the app (healthy listener) and an admin account, for one test. */
async function withSeed(fn: (ctx: Ctx) => Promise<void>) {
  const t: TestDatabase = await createTestDatabase();
  try {
    const blobStore = createMemoryBlobStore();
    await blobStore.put(LOGO_KEY, new TextEncoder().encode('logo'), 'image/png');
    const ctx: Ctx = {
      db: t.db, app: createApp({ db: t.db, blobStore, listener: connected }), seeded: {},
      privateValues: [LOGO_KEY, REG_KEY, REG_KEY_HASH, PIN_HASH, DEVICE, FLAG_REFEREE, ADMIN_EMAIL, 'example.test', '+421'],
    };
    await seed(ctx, await signIn(t.db, ADMIN_EMAIL, 'platform_admin'));
    await fn(ctx);
  } finally {
    await t.cleanup();
  }
}

describe('PRV-001 AC2 / PLT-002 AC2: every public endpoint returns public fields only (#431)', () => {
  it('PRV-001 AC2, PLT-002 AC2, REG-007 AC12: every GET route outside the admin, referee and auth APIs answers 200 without a sign-in and holds no private key, seeded private value, player status or hash', () => withSeed(async (ctx) => {
    const { app } = ctx;
    const publicGets = [...new Set(app.routes.filter((r) => r.method === 'GET' && isConcrete(r.path) && !isGuarded(r.path)).map((r) => r.path))];
    // The walk must find the endpoints PLT-002 AC1 names, so an empty or broken route list cannot pass.
    expect(publicGets).toEqual(expect.arrayContaining([
      '/api/public/tournament', '/api/public/tables', '/api/public/tables/:id', '/api/public/matches',
      '/api/public/standings', '/api/public/bracket', '/api/player', '/api/config', '/api/register', '/health',
    ]));

    const extra = queries(ctx);
    const answered: Record<string, number> = {};
    for (const route of publicGets) {
      for (const base of expand(route)) {
        for (const url of [base, ...(extra[route] ?? []).map((q) => `${base}${q}`)]) {
          const res = await app.request(url); // no cookie, no PIN session
          const text = await res.text();
          expect(res.status, `${url}: unexpected status`).toBeLessThan(500);
          if (res.status === 200) answered[route] = (answered[route] ?? 0) + 1;
          if (text) expectNoPrivateData(ctx, route, url, text);
        }
      }
    }
    // Every public route returned data at least once; one that never does needs a request above (PARAMS or queries()).
    for (const route of publicGets) expect(answered[route] ?? 0, `${route} never answered 200: add its parameters to the walk`).toBeGreaterThan(0);
  }));

  it('PRV-001 AC2: the seed reaches every public route with data (groups, results, a live match, a queue and a confirmed bracket)', () => withSeed(async (ctx) => {
    const { app } = ctx;
    const get = async (url: string) => (await app.request(url)).json() as Promise<Record<string, unknown>>;
    const tablesBody = (await get('/api/public/tables')) as { tables: Array<{ id: string; current: unknown; queue: unknown[] }> };
    const t2 = tablesBody.tables.find((x) => x.id === 'tbl-2')!;
    expect(t2.current).not.toBeNull();
    expect(t2.queue.length).toBeGreaterThan(0);
    const bracket = (await get('/api/public/bracket?divisionId=d1')) as { divisions: Array<{ rounds: unknown[] }> };
    expect(bracket.divisions[0]!.rounds.length).toBeGreaterThan(0);
    const standings = (await get('/api/public/standings')) as { divisions: Array<{ groups: unknown[] }> };
    expect(standings.divisions.flatMap((d) => d.groups).length).toBe(4);
    const list = (await get('/api/public/matches?limit=100')) as { matches: Array<{ status: string }> };
    expect(list.matches.some((m) => m.status === 'in_play')).toBe(true);
    expect(list.matches.some((m) => m.status === 'completed')).toBe(true);
  }));

  it('PRV-001 AC1, REG-008 AC5: the nicknames, not the real names, are on every public route that shows players', () => withSeed(async (ctx) => {
    const { app, seeded } = ctx;
    const token = encodeURIComponent(seeded.k0!.token);
    // The walk above checks that no real name leaks; this shows the nickname stands in its place on each route.
    const expected: Array<[string, string[]]> = [
      ['/tables', ['Majka', 'Zuzka']],
      ['/tables/tbl-2', ['Majka', 'Zuzka']],
      ['/matches?limit=100', ['Majka', 'Zuzka', 'Evička', 'Mrkva']],
      ['/standings', ['Majka', 'Zuzka', 'Evička', 'Mrkva']],
      ['/bracket', ['Mrkva']],
    ];
    const urls: Array<[string, string[]]> = [
      ...expected.flatMap(([path, names]): Array<[string, string[]]> => [[`/api/public${path}`, names], [`/api/public/t/current${path}`, names]]),
      [`/api/player?token=${token}`, ['Majka', 'Zuzka', 'Evička']],
      [`/api/public/t/current/player?token=${token}`, ['Majka', 'Zuzka', 'Evička']],
    ];
    for (const [url, names] of urls) {
      const res = await app.request(url);
      expect(res.status, url).toBe(200);
      const text = await res.text();
      for (const name of names) expect(text, `${url} shows ${name}`).toContain(`"${name}"`);
      for (const key of Object.keys(NICKNAMES)) expect(text.includes(seeded[key]!.name), `${url}: a real name`).toBe(false);
      // REG-008 item 5: nothing says that a name is a nickname.
      expect(text, url).not.toMatch(/nickname|showName|show_name|realName/i);
    }
  }));

  it('PLT-002 AC2: the admin and referee GET routes the walk leaves out refuse a request without credentials', () => withSeed(async (ctx) => {
    const { app, privateValues } = ctx;
    const guardedGets = [...new Set(app.routes.filter((r) => r.method === 'GET' && isConcrete(r.path) && isGuarded(r.path)).map((r) => r.path))];
    expect(guardedGets.length).toBeGreaterThan(0);
    for (const route of guardedGets) {
      // The seeded tournament for a tournament id (an unknown one is 404 before any credential check, #1029).
      const url = route.replace(/:tournamentId\b/g, 'current').replace(/:([A-Za-z0-9_]+)/g, 'x');
      const res = await app.request(url);
      expect([401, 403], `${url} answered ${res.status} without credentials`).toContain(res.status);
      const text = await res.text();
      for (const value of privateValues) expect(text.includes(value), `${url}: private value in the refusal`).toBe(false);
    }
  }));

  it('PRV-001 AC7, AC8, DET-009 AC2: a signed-in referee and a buffet server get no attendance field, no arrival time and nothing of the SSTZ checks from any of their GET routes', () => withSeed(async (ctx) => {
    const { app, db, seeded } = ctx;
    await db.update(tournaments).set({ refereePinHash: await hashPin(REFEREE_PIN), buffetPinHash: await hashPin(BUFFET_PIN) }).where(eq(tournaments.id, 'current'));
    const found = { number: '987654', name: 'Kováč Tajný', birthYear: 1990, club: 'STK Tajný', licenceUntil: '2027-06-30', sex: null };
    await db.insert(playerDetections).values([seeded.k0!.id, seeded.k3!.id].map((playerId) => ({ playerId, state: 'found' as const, people: [found], foundCount: 1 })));
    for (const [area, pin, idParam] of [['referee', REFEREE_PIN, 'kx-live'], ['buffet', BUFFET_PIN, seeded.k0!.id]] as const) {
      const prefix = `/api/${area}/t/:tournamentId/`;
      const signedIn = await app.request(`/api/${area}/t/current/signin`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-device-id': DEVICE }, body: JSON.stringify({ pin, name: 'Peter Novák' }),
      });
      expect(signedIn.status, `${area} sign-in`).toBe(200);
      const cookie = signedIn.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
      const routes = [...new Set(app.routes.filter((r) => r.method === 'GET' && isConcrete(r.path) && r.path.startsWith(prefix)).map((r) => r.path))];
      expect(routes.length, `${area} routes`).toBeGreaterThan(0);
      let withPlayers = 0;
      for (const route of routes) {
        const url = route.replace(':tournamentId', 'current').replace(/:([A-Za-z0-9_]+)/g, idParam);
        const res = await app.request(url, { headers: { Cookie: cookie, 'x-device-id': DEVICE } });
        expect(res.status, url).toBe(200);
        const text = await res.text();
        if (text.includes(seeded.k0!.name) || text.includes(seeded.k3!.name)) withPlayers++;
        expect(text, `${url}: an attendance field`).not.toMatch(/arriv/i);
        expect(text, `${url}: an arrival time`).not.toContain('06:17:28');
        expect(text, `${url}: the SSTZ register`).not.toMatch(/987654|Tajný|licence|"detection|verification/i);
      }
      expect(withPlayers, `${area}: a route with player names`).toBeGreaterThan(0);
    }
  }));

  it('PRV-001 AC2, REG-007 AC12: no public route writes data unseen, so none makes a personal link: every non-GET route outside the admin and auth APIs is a reviewed one', () => withSeed(async ({ app }) => {
    const writes = [...new Set(app.routes
      .filter((r) => r.method !== 'GET' && r.method !== 'ALL' && isConcrete(r.path) && !r.path.startsWith('/api/admin/') && !r.path.startsWith('/api/auth/'))
      // behind the referee session middleware (checked above for GET), also per tournament (#1029)
      .filter((r) => !r.path.startsWith('/api/referee/matches/') && !r.path.startsWith('/api/referee/t/:tournamentId/matches/'))
      .map((r) => `${r.method} ${r.path}`))];
    expect(writes.sort()).toEqual([...KNOWN_PUBLIC_WRITES].sort());
  }));

  it('PRV-001 AC2, PLT-002 AC1, BUF-008 AC3: the player page by token shows the token holder their id, name and results only: no age, sex, contact detail, token, hash or status other than withdrawn', () => withSeed(async (ctx) => {
    const { app, seeded } = ctx;
    for (const key of ['m4', 'k0', 'kw']) {
      const p = seeded[key]!;
      const res = await app.request(`/api/player?token=${encodeURIComponent(p.token)}`);
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-store');
      const text = await res.text();
      const body = JSON.parse(text) as { player: { id: string; name: string; withdrawn: boolean } };
      expectPublicResponse(body, publicPlayerPageSchema);
      expectNoPrivateData(ctx, '/api/player', `/api/player (${key})`, text);
      expect((body as unknown as { latestServingAt: string | null }).latestServingAt).toBe(key === 'm4' ? SERVED_AT : null);
      expect(body.player).toEqual({ id: p.id, name: p.publicName, withdrawn: key === 'kw' });
    }
    // Neither a pool player's link nor a made-up token returns another player's page.
    const pending = await app.request(`/api/player?token=${encodeURIComponent(seeded.pending!.token)}`);
    if (pending.status === 200) expectNoPrivateData(ctx, '/api/player', '/api/player (pending)', await pending.text());
    expect((await app.request('/api/player?token=test-token-not-real-unknown')).status).toBe(404);
  }));
});
