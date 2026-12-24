import { randomUUID } from 'node:crypto';
import { describe, it, expect, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import type { Logger, LogLevel } from '../../../lib/logger.js';
import { tournaments } from '../../tournament/schema.js';
import { divisions } from '../../divisions/schema.js';
import { groups, groupMemberships } from '../../divisions/group-schema.js';
import { players } from '../../registration/schema.js';
import { hashPersonalToken } from '../../registration/service.js';
import { tables } from '../../tables/schema.js';
import { matches, games } from '../../scoring/schema.js';
import { publicPlayerPageSchema, type PublicPlayerPage } from '../schemas.js';
import { expectPublicResponse } from './public-fields.js';

type Db = Awaited<ReturnType<typeof createTestDatabase>>['db'];

const TOKEN = 'test-token-not-real-jan-0001';
const t = new Date('2026-12-29T10:00:00Z');

async function seedBase(db: Db) {
  await db.insert(tournaments).values({ id: 'current',
    name: 'Rally', date: '2026-12-29', venue: 'Bratislava', status: 'Running', settings: '{}',
    registrationKeyHash: 'h', refereePinHash: 'h', pinVersion: 1,
  });
  await db.insert(divisions).values({ id: 'd-m', tournamentId: 'current', name: 'Muži', stage: 'group_stage' });
  await db.insert(tables).values({ id: 't1', tournamentId: 'current', label: 'Stôl 1', status: 'free' });
}

async function addPlayer(db: Db, name: string, opts: { token?: string; status?: 'active' | 'withdrawn' | 'pending' | 'waitlist'; divisionId?: string | null } = {}) {
  const [row] = await db.insert(players).values({ tournamentId: 'current',
    name, age: 31, sex: 'M', phone: '+421900111222', email: 'jan@example.test',
    personalTokenHash: hashPersonalToken(opts.token ?? `test-token-not-real-${randomUUID()}`),
    status: opts.status ?? 'active',
    divisionId: opts.divisionId === undefined ? 'd-m' : opts.divisionId,
  }).returning();
  return row!.id;
}

async function addGroup(db: Db, id: string, name: string, memberIds: string[], locked = true) {
  await db.insert(groups).values({ id, divisionId: 'd-m', name, locked });
  await db.insert(groupMemberships).values(memberIds.map((playerId, i) => ({ id: `${id}-m${i}`, groupId: id, playerId, position: i + 1 })));
}

async function addMatch(db: Db, m: {
  id: string; round: number; a: string | null; b: string | null; stage?: 'group' | 'playoff' | 'decider';
  status?: 'scheduled' | 'called' | 'in_play' | 'completed' | 'walkover' | 'retired' | 'cancelled';
  winner?: string | null; sets?: Array<[number, number]>; tableId?: string | null; groupId?: string | null; bestOf?: number;
  queuePosition?: number | null;
}) {
  await db.insert(matches).values({
    id: m.id, divisionId: 'd-m', groupId: m.groupId === undefined ? 'g-a' : m.groupId, stage: m.stage ?? 'group',
    round: m.round, playerAId: m.a, playerBId: m.b, status: m.status ?? 'scheduled',
    winnerId: m.winner ?? null, tableId: m.tableId ?? null, bestOf: m.bestOf ?? 3, queuePosition: m.queuePosition ?? null,
  });
  if (m.sets?.length) {
    await db.insert(games).values(m.sets.map(([pointsA, pointsB], i) => ({ id: `${m.id}-g${i}`, matchId: m.id, index: i + 1, pointsA, pointsB, endedAt: t })));
  }
}

/** Jan (the token holder), Peter, Eva and Zuzana in one locked group, with one result and one called match. */
async function seedJanScenario(db: Db) {
  await seedBase(db);
  const jan = await addPlayer(db, 'Ján Mrkvička', { token: TOKEN });
  const peter = await addPlayer(db, 'Peter Novák');
  const eva = await addPlayer(db, 'Eva Hudáková');
  const zuzana = await addPlayer(db, 'Zuzana Kráľová');
  await addGroup(db, 'g-a', 'Skupina A', [jan, peter, eva, zuzana]);
  await addMatch(db, { id: 'm1', round: 1, a: jan, b: peter, status: 'completed', winner: jan, sets: [[11, 5], [11, 7]] });
  await addMatch(db, { id: 'm2', round: 2, a: eva, b: jan, status: 'called', tableId: 't1' });
  await addMatch(db, { id: 'm3', round: 3, a: jan, b: zuzana, status: 'scheduled' });
  return { jan, peter, eva, zuzana };
}

const SECRETS = ['test-token-not-real', '+421', 'example.test', 'Rozhodca', 'device', 'refereeName', '"age"', '"sex"', 'phone', 'email', 'personalTokenHash', 'token'];

/** A logger that keeps every line, so a test can read what was written. */
function captureLogger() {
  const lines: string[] = [];
  const sink = (level: LogLevel, fields: Record<string, unknown>) => { lines.push(JSON.stringify({ level, ...fields })); };
  const logger: Logger = {
    debug: (message, fields) => sink('debug', { msg: message, ...fields }),
    info: (message, fields) => sink('info', { msg: message, ...fields }),
    warn: (message, fields) => sink('warn', { msg: message, ...fields }),
    error: (message, fields) => sink('error', { msg: message, ...fields }),
    log: sink,
  };
  return { logger, lines };
}

describe('REG-003 items 3-4 / DSH-006 / TAB-005: the player page by personal link', () => {
  it('DSH-006 AC1 / DSH-001 AC5: a player in a tournament other than the current one sees their own division, group and standings (#1064)', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedJanScenario(db); // the current tournament ('current' sorts first) with its own group and results
      await db.insert(tournaments).values({ id: 'jarny',
        name: 'Jarný turnaj', date: '2027-04-10', venue: 'Košice', status: 'Running', settings: '{}',
        registrationKeyHash: 'h', refereePinHash: 'h', pinVersion: 1,
      });
      await db.insert(divisions).values({ id: 'd-j', tournamentId: 'jarny', name: 'Ženy', stage: 'group_stage' });
      const token = `test-token-not-real-${randomUUID()}`;
      const base = { tournamentId: 'jarny', age: 28, sex: 'F', divisionId: 'd-j', status: 'active' as const };
      const [lucia] = await db.insert(players).values({ ...base, name: 'Lucia Szabová', personalTokenHash: hashPersonalToken(token) }).returning();
      const [maria] = await db.insert(players).values({ ...base, name: 'Mária Kováčová', personalTokenHash: hashPersonalToken(`test-token-not-real-${randomUUID()}`) }).returning();
      await db.insert(groups).values({ id: 'g-j', divisionId: 'd-j', name: 'Skupina A', locked: true });
      await db.insert(groupMemberships).values([
        { id: 'g-j-m0', groupId: 'g-j', playerId: lucia!.id, position: 1 },
        { id: 'g-j-m1', groupId: 'g-j', playerId: maria!.id, position: 2 },
      ]);
      await db.insert(matches).values({ id: 'mj1', divisionId: 'd-j', groupId: 'g-j', stage: 'group', round: 1, playerAId: lucia!.id, playerBId: maria!.id, status: 'completed', winnerId: lucia!.id });
      await db.insert(games).values([
        { id: 'mj1-g0', matchId: 'mj1', index: 1, pointsA: 11, pointsB: 4, endedAt: t },
        { id: 'mj1-g1', matchId: 'mj1', index: 2, pointsA: 11, pointsB: 6, endedAt: t },
      ]);

      const app = createApp({ db });
      for (const url of [`/api/player?token=${token}`, `/api/public/t/jarny/player?token=${token}`]) {
        const res = await app.request(url);
        expect(res.status, url).toBe(200);
        const body = (await res.json()) as PublicPlayerPage;
        expectPublicResponse(body, publicPlayerPageSchema);
        expect(body.division, url).toEqual({ id: 'd-j', name: 'Ženy', stage: 'group_stage' });
        expect(body.group?.id, url).toBe('g-j');
        expect(body.group?.position, url).toBe(1);
        expect(body.group?.standings.map((r) => r.playerId), url).toEqual([lucia!.id, maria!.id]);
      }
      // The current tournament's player still gets their own group, not the other tournament's.
      const jan = (await (await app.request(`/api/player?token=${TOKEN}`)).json()) as PublicPlayerPage;
      expect(jan.division?.id).toBe('d-m');
      expect(jan.group?.id).toBe('g-a');
    } finally {
      await cleanup();
    }
  });

  it('REG-003 AC3 / DSH-006 AC1: the page shows name, division, group position and standings, and the player\'s matches with opponent, round, status, table, sets and winner', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { jan } = await seedJanScenario(db);
      const res = await createApp({ db }).request(`/api/player?token=${TOKEN}`);
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-store');
      const text = await res.text();
      const body = JSON.parse(text);
      expectPublicResponse(body, publicPlayerPageSchema);
      // BUF-008 item 3: the page carries the player's own (already public) id, which the card draws as a QR.
      expect(body.player).toEqual({ id: jan, name: 'Ján Mrkvička', withdrawn: false });
      expect(body.division).toEqual({ id: 'd-m', name: 'Muži', stage: 'group_stage' });
      expect(body.group.name).toBe('Skupina A');
      expect(body.group.position).toBe(1);
      expect(body.group.tied).toBe(false);
      expect(body.group.standings).toHaveLength(4);
      expect(body.matches.map((m: { id: string }) => m.id)).toEqual(['m1', 'm2', 'm3']);
      expect(body.matches[0]).toMatchObject({
        id: 'm1', stage: 'group', round: 1, status: 'completed', called: false,
        opponent: { name: 'Peter Novák' }, tableLabel: null, sets: [{ mine: 11, theirs: 5 }, { mine: 11, theirs: 7 }],
        setsWon: 2, setsLost: 0, winner: 'me',
      });
      expect(body.matches[1]).toMatchObject({ id: 'm2', status: 'called', called: true, opponent: { name: 'Eva Hudáková' }, tableLabel: 'Stôl 1', winner: null });
      for (const secret of SECRETS) expect(text).not.toContain(secret);
    } finally {
      await cleanup();
    }
  });

  it('REG-003 AC4 / PLT-002 AC2: unknown, malformed, empty, missing, too long, repeated and deleted tokens all get the same 404 body and headers', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedJanScenario(db);
      const gone = await addPlayer(db, 'Lucia Bartošová', { token: 'test-token-not-real-deleted' });
      await db.delete(players).where(eq(players.id, gone));
      const app = createApp({ db });
      const urls = [
        '/api/player',
        '/api/player?token=',
        '/api/player?token=%20',
        `/api/player?token=${'x'.repeat(129)}`,
        '/api/player?token=%00',
        `/api/player?token=${TOKEN}&token=${TOKEN}`,
        '/api/player?token=test-token-not-real-unknown',
        '/api/player?token=test-token-not-real-deleted',
      ];
      const answers = [];
      for (const url of urls) {
        const res = await app.request(url);
        const text = await res.text();
        // The request id is a new random one for each answer (#1540), so it says nothing about the token.
        const headers = [...res.headers.entries()].filter(([k]) => k !== 'date' && k !== 'x-request-id');
        answers.push({ url, status: res.status, text, headers, requestId: res.headers.get('x-request-id') });
      }
      expect(new Set(answers.map((a) => a.requestId)).size).toBe(urls.length);
      for (const a of answers) {
        expect(a.status, a.url).toBe(404);
        expect(a.text, a.url).toBe('{"code":"NOT_FOUND"}');
        expect(a.headers, a.url).toEqual(answers[0]!.headers);
        expect(a.text).not.toContain('test-token-not-real');
        expect(a.requestId, a.url).toMatch(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
      }
    } finally {
      await cleanup();
    }
  });

  it('REG-003 AC2: the token and its hash are never in the response, and a valid request logs no token', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedJanScenario(db);
      const { logger, lines } = captureLogger();
      const app = createApp({ db, logger });
      // Slow by the logger's clock: a good, fast read writes no line (#1537).
      const clock = vi.spyOn(performance, 'now').mockReturnValueOnce(-5000);
      const ok = await app.request(`/api/player?token=${TOKEN}`);
      clock.mockRestore();
      expect(lines.map((line) => JSON.parse(line) as unknown)).toEqual([expect.objectContaining({ path: '/api/player', status: 200 })]);
      const bad = await app.request('/api/player?token=test-token-not-real-unknown');
      const combined = `${await ok.text()}${await bad.text()}${lines.join('\n')}`;
      expect(combined).not.toContain(TOKEN);
      expect(combined).not.toContain(hashPersonalToken(TOKEN));
      expect(combined).not.toContain('test-token-not-real-unknown');
      expect(lines.length).toBeGreaterThan(0);
    } finally {
      await cleanup();
    }
  });

  it('REG-003 AC3 / PRV-001 AC2: a player who is pending or waitlisted shows as not withdrawn; withdrawn shows as withdrawn; no other status is returned', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedBase(db);
      const pending = await addPlayer(db, 'Peter Novák', { token: 'test-token-not-real-pending', status: 'pending', divisionId: null });
      const waiting = await addPlayer(db, 'Eva Hudáková', { token: 'test-token-not-real-waiting', status: 'waitlist', divisionId: null });
      await addPlayer(db, 'Zuzana Kráľová', { token: 'test-token-not-real-out', status: 'withdrawn' });
      const app = createApp({ db });
      for (const [token, withdrawn] of [['test-token-not-real-pending', false], ['test-token-not-real-waiting', false], ['test-token-not-real-out', true]] as const) {
        const text = await (await app.request(`/api/player?token=${token}`)).text();
        expect(JSON.parse(text).player.withdrawn, token).toBe(withdrawn);
        expect(text).not.toMatch(/pending|waitlist|withdrawn":\s*"|"status"/);
      }
      expect(pending).toBeTruthy();
      expect(waiting).toBeTruthy();
    } finally {
      await cleanup();
    }
  });

  it('DSH-006 AC1: a player with no division has no division, group or matches, and the page still answers', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedBase(db);
      const jan = await addPlayer(db, 'Ján Mrkvička', { token: TOKEN, divisionId: null });
      const body = await (await createApp({ db }).request(`/api/player?token=${TOKEN}`)).json() as PublicPlayerPage;
      expectPublicResponse(body, publicPlayerPageSchema);
      // ADM-019 item 5: `ineligible` is false for a player who carries no club mark.
      expect(body).toEqual({ player: { id: jan, name: 'Ján Mrkvička', withdrawn: false }, ineligible: false, division: null, group: null, matches: [], nextMatch: null, called: null, latestServingAt: null });
    } finally {
      await cleanup();
    }
  });

  it('DSH-006 AC1: a division with no groups yet shows the division and no group', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedBase(db);
      await addPlayer(db, 'Ján Mrkvička', { token: TOKEN });
      const body = await (await createApp({ db }).request(`/api/player?token=${TOKEN}`)).json() as PublicPlayerPage;
      expect(body.division).toEqual({ id: 'd-m', name: 'Muži', stage: 'group_stage' });
      expect(body.group).toBeNull();
      expect(body.matches).toEqual([]);
    } finally {
      await cleanup();
    }
  });

  it('DSH-004 AC1 / DSH-006: a group the admin has not locked is hidden from the player page', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedBase(db);
      const jan = await addPlayer(db, 'Ján Mrkvička', { token: TOKEN });
      await addGroup(db, 'g-a', 'Skupina A', [jan], false);
      const body = await (await createApp({ db }).request(`/api/player?token=${TOKEN}`)).json() as PublicPlayerPage;
      expect(body.group).toBeNull();
      expect(body.division).not.toBeNull();
    } finally {
      await cleanup();
    }
  });

  it('TAB-005 AC1 / DSH-006 AC2: a match in play is the next match and nothing is called; a called match gives the called block with table and opponent', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { jan, peter } = await seedJanScenario(db);
      await db.update(matches).set({ status: 'in_play' }).where(eq(matches.id, 'm2'));
      const app = createApp({ db });
      const inPlay = await (await app.request(`/api/player?token=${TOKEN}`)).json() as PublicPlayerPage;
      expect(inPlay.nextMatch).toMatchObject({ id: 'm2', status: 'in_play' });
      expect(inPlay.called).toBeNull();

      await db.update(matches).set({ status: 'called', playerAId: jan, playerBId: peter }).where(eq(matches.id, 'm2'));
      const called = await (await app.request(`/api/player?token=${TOKEN}`)).json() as PublicPlayerPage;
      expect(called.called).toEqual({ matchId: 'm2', tableLabel: 'Stôl 1', opponent: { id: peter, name: 'Peter Novák' } });
      expect(called.nextMatch?.id).toBe('m2');
    } finally {
      await cleanup();
    }
  });

  it('RUL-014 / DSH-006: a walkover counts the sets needed and no points; a cancelled match has no result', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedBase(db);
      const jan = await addPlayer(db, 'Ján Mrkvička', { token: TOKEN });
      const peter = await addPlayer(db, 'Peter Novák');
      const eva = await addPlayer(db, 'Eva Hudáková');
      await addGroup(db, 'g-a', 'Skupina A', [jan, peter, eva]);
      await addMatch(db, { id: 'w1', round: 1, a: jan, b: peter, status: 'walkover', winner: jan });
      await addMatch(db, { id: 'c1', round: 2, a: eva, b: jan, status: 'cancelled', winner: null, sets: [[3, 1]] });
      const body = await (await createApp({ db }).request(`/api/player?token=${TOKEN}`)).json() as PublicPlayerPage;
      expectPublicResponse(body, publicPlayerPageSchema);
      const walkover = body.matches.find((m: { id: string }) => m.id === 'w1');
      expect(walkover).toMatchObject({ status: 'walkover', setsWon: 2, setsLost: 0, winner: 'me', sets: [] });
      const cancelled = body.matches.find((m: { id: string }) => m.id === 'c1');
      expect(cancelled).toMatchObject({ status: 'cancelled', setsWon: null, setsLost: null, winner: null, sets: [], called: false });
      expect(body.nextMatch).toBeNull();
    } finally {
      await cleanup();
    }
  });

  it('DSH-006 AC1: a player whose matches are all finished has no next match and no call', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedBase(db);
      const jan = await addPlayer(db, 'Ján Mrkvička', { token: TOKEN });
      const peter = await addPlayer(db, 'Peter Novák');
      await addGroup(db, 'g-a', 'Skupina A', [jan, peter]);
      await addMatch(db, { id: 'm1', round: 1, a: jan, b: peter, status: 'completed', winner: peter, sets: [[5, 11], [7, 11]] });
      const body = await (await createApp({ db }).request(`/api/player?token=${TOKEN}`)).json() as PublicPlayerPage;
      expect(body.nextMatch).toBeNull();
      expect(body.called).toBeNull();
      expect(body.matches[0]).toMatchObject({ winner: 'opponent', setsWon: 0, setsLost: 2, sets: [{ mine: 5, theirs: 11 }, { mine: 7, theirs: 11 }] });
    } finally {
      await cleanup();
    }
  });

  it('DSH-006 AC1: a match with no opponent yet (a bye or an unknown playoff slot) shows no opponent', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedBase(db);
      const jan = await addPlayer(db, 'Ján Mrkvička', { token: TOKEN });
      await addGroup(db, 'g-a', 'Skupina A', [jan]);
      await addMatch(db, { id: 'b1', round: 1, a: jan, b: null, status: 'scheduled' });
      const body = await (await createApp({ db }).request(`/api/player?token=${TOKEN}`)).json() as PublicPlayerPage;
      expect(body.matches[0]).toMatchObject({ id: 'b1', opponent: null, status: 'scheduled' });
      expect(body.nextMatch?.id).toBe('b1');
    } finally {
      await cleanup();
    }
  });

  it('REG-003 AC4: a deleted record (a merged-away duplicate is deleted) gets the same 404 as an unknown token and no page', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedJanScenario(db);
      await db.delete(players).where(eq(players.personalTokenHash, hashPersonalToken(TOKEN)));
      const res = await createApp({ db }).request(`/api/player?token=${TOKEN}`);
      expect(res.status).toBe(404);
      expect(await res.text()).toBe('{"code":"NOT_FOUND"}');
    } finally {
      await cleanup();
    }
  });

  it('PLT-002 AC1: GET only; other methods get the API\'s 404', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedJanScenario(db);
      const app = createApp({ db });
      for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
        const res = await app.request(`/api/player?token=${TOKEN}`, { method });
        expect(res.status, method).toBe(404);
        expect(await res.text(), method).toBe('{"code":"NOT_FOUND"}');
      }
    } finally {
      await cleanup();
    }
  });
});

async function pageFor(db: Db, token: string): Promise<PublicPlayerPage> {
  return (await createApp({ db }).request(`/api/player?token=${token}`)).json() as Promise<PublicPlayerPage>;
}

async function seedTables(db: Db) {
  await seedBase(db);
  await db.insert(tables).values({ id: 't2', tournamentId: 'current', label: 'Stôl 2', status: 'free' });
}

describe('TAB-005 / DSH-006 / RUL-012: the next match follows the table queues', () => {
  it('TAB-005 AC2: each of the player\'s matches carries its table id (null before a table), so the page can follow that table live', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedTables(db);
      const jan = await addPlayer(db, 'Ján Mrkvička', { token: TOKEN });
      const peter = await addPlayer(db, 'Peter Novák');
      const eva = await addPlayer(db, 'Eva Hudáková');
      await addGroup(db, 'g-a', 'Skupina A', [jan, peter, eva]);
      await addMatch(db, { id: 'm1', round: 1, a: jan, b: peter, status: 'scheduled', tableId: null, queuePosition: 1 });
      await addMatch(db, { id: 'm2', round: 2, a: jan, b: eva, status: 'called', tableId: 't1', queuePosition: 1 });
      const body = await pageFor(db, TOKEN);
      expect(body.matches.find((m) => m.id === 'm1')?.tableId).toBeNull();
      expect(body.matches.find((m) => m.id === 'm2')?.tableId).toBe('t1');
      expect(body.called?.matchId).toBe('m2');
    } finally {
      await cleanup();
    }
  });

  it('TAB-005 AC1 / DSH-006 AC2: a match back in the pool (no table) does not come before a match queued at a table; the table is shown', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedTables(db);
      const jan = await addPlayer(db, 'Ján Mrkvička', { token: TOKEN });
      const peter = await addPlayer(db, 'Peter Novák');
      const eva = await addPlayer(db, 'Eva Hudáková');
      await addGroup(db, 'g-a', 'Skupina A', [jan, peter, eva]);
      await addMatch(db, { id: 'm1', round: 1, a: jan, b: peter, status: 'scheduled', tableId: null, queuePosition: 1 });
      await addMatch(db, { id: 'm2', round: 2, a: jan, b: eva, status: 'scheduled', tableId: 't1', queuePosition: 1 });
      const body = await pageFor(db, TOKEN);
      expect(body.nextMatch).toMatchObject({ id: 'm2', tableLabel: 'Stôl 1', status: 'scheduled' });
      expect(body.matches.map((m) => m.id)).toEqual(['m1', 'm2']);
    } finally {
      await cleanup();
    }
  });

  it('TAB-005 AC1 / RUL-012: after an admin reorder puts round 3 ahead of round 2 at one table, round 3 is next', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedTables(db);
      const jan = await addPlayer(db, 'Ján Mrkvička', { token: TOKEN });
      const peter = await addPlayer(db, 'Peter Novák');
      const eva = await addPlayer(db, 'Eva Hudáková');
      const zuzana = await addPlayer(db, 'Zuzana Kráľová');
      await addGroup(db, 'g-a', 'Skupina A', [jan, peter, eva, zuzana]);
      await addMatch(db, { id: 'm2', round: 2, a: jan, b: eva, status: 'scheduled', tableId: 't1', queuePosition: 2 });
      await addMatch(db, { id: 'm3', round: 3, a: jan, b: zuzana, status: 'scheduled', tableId: 't1', queuePosition: 1 });
      const body = await pageFor(db, TOKEN);
      expect(body.nextMatch?.id).toBe('m3');
      expect(body.nextMatch?.tableLabel).toBe('Stôl 1');
    } finally {
      await cleanup();
    }
  });

  it('TAB-005 AC1: queued at two tables with different ranks, the match with the lower rank at its own table is next, whatever its round; no rank in the answer', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedTables(db);
      const jan = await addPlayer(db, 'Ján Mrkvička', { token: TOKEN });
      const peter = await addPlayer(db, 'Peter Novák');
      const eva = await addPlayer(db, 'Eva Hudáková');
      const zuzana = await addPlayer(db, 'Zuzana Kráľová');
      await addGroup(db, 'g-a', 'Skupina A', [jan, peter, eva, zuzana]);
      // Table 1: another pair goes first (rank 1), Jan's round-1 match is second (rank 2).
      await addMatch(db, { id: 'x-first', round: 1, a: eva, b: zuzana, status: 'scheduled', tableId: 't1', queuePosition: 1 });
      await addMatch(db, { id: 'm1', round: 1, a: jan, b: peter, status: 'scheduled', tableId: 't1', queuePosition: 2 });
      // Table 2: Jan's round-2 match is first at its table (rank 1).
      await addMatch(db, { id: 'm2', round: 2, a: jan, b: eva, status: 'scheduled', tableId: 't2', queuePosition: 1 });
      const body = await pageFor(db, TOKEN);
      expect(body.nextMatch).toMatchObject({ id: 'm2', tableLabel: 'Stôl 2' });
      const text = JSON.stringify(body);
      expect(text).not.toContain('queuePosition');
      expect(text).not.toContain('rank');
    } finally {
      await cleanup();
    }
  });

  it('TAB-005 AC1: a called match in a later round is next before a scheduled match in an earlier round', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedTables(db);
      const jan = await addPlayer(db, 'Ján Mrkvička', { token: TOKEN });
      const peter = await addPlayer(db, 'Peter Novák');
      const eva = await addPlayer(db, 'Eva Hudáková');
      await addGroup(db, 'g-a', 'Skupina A', [jan, peter, eva]);
      await addMatch(db, { id: 'm1', round: 1, a: jan, b: peter, status: 'scheduled', tableId: 't2', queuePosition: 1 });
      await addMatch(db, { id: 'm3', round: 3, a: jan, b: eva, status: 'called', tableId: 't1', queuePosition: 1 });
      const body = await pageFor(db, TOKEN);
      expect(body.nextMatch?.id).toBe('m3');
      expect(body.called).toEqual({ matchId: 'm3', tableLabel: 'Stôl 1', opponent: { id: eva, name: 'Eva Hudáková' } });
    } finally {
      await cleanup();
    }
  });

  it('TAB-005 AC1 / DSH-006: a match in play in a later round is next before a scheduled match in an earlier round', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedTables(db);
      const jan = await addPlayer(db, 'Ján Mrkvička', { token: TOKEN });
      const peter = await addPlayer(db, 'Peter Novák');
      const eva = await addPlayer(db, 'Eva Hudáková');
      await addGroup(db, 'g-a', 'Skupina A', [jan, peter, eva]);
      await addMatch(db, { id: 'm1', round: 1, a: jan, b: peter, status: 'scheduled', tableId: 't2', queuePosition: 1 });
      await addMatch(db, { id: 'm3', round: 3, a: jan, b: eva, status: 'in_play', tableId: 't1', queuePosition: 1 });
      const body = await pageFor(db, TOKEN);
      expect(body.nextMatch).toMatchObject({ id: 'm3', status: 'in_play', tableLabel: 'Stôl 1' });
      expect(body.called).toBeNull();
    } finally {
      await cleanup();
    }
  });
});

describe('DSH-006 / RUL-014 / PRV-001: the player\'s matches and results', () => {
  it('DSH-006 AC1: a completed match where the player is player B shows the player\'s own side, uneven score, set count and winner', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedBase(db);
      const jan = await addPlayer(db, 'Ján Mrkvička', { token: TOKEN });
      const peter = await addPlayer(db, 'Peter Novák');
      await addGroup(db, 'g-a', 'Skupina A', [jan, peter]);
      // Peter is player A, so pointsA is Peter's side. Jan wins sets 1 and 3, Peter set 2.
      await addMatch(db, { id: 'm1', round: 1, a: peter, b: jan, status: 'completed', winner: jan, sets: [[5, 11], [11, 9], [7, 11]] });
      const body = await pageFor(db, TOKEN);
      expect(body.matches[0]).toMatchObject({
        id: 'm1', status: 'completed', opponent: { name: 'Peter Novák' },
        sets: [{ mine: 11, theirs: 5 }, { mine: 9, theirs: 11 }, { mine: 11, theirs: 7 }],
        setsWon: 2, setsLost: 1, winner: 'me',
      });
    } finally {
      await cleanup();
    }
  });

  it('RUL-014 / DSH-006: a retirement keeps its sets; the opponent who did not retire is the winner', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedBase(db);
      const jan = await addPlayer(db, 'Ján Mrkvička', { token: TOKEN });
      const peter = await addPlayer(db, 'Peter Novák');
      await addGroup(db, 'g-a', 'Skupina A', [jan, peter]);
      await addMatch(db, { id: 'r1', round: 1, a: jan, b: peter, status: 'retired', winner: peter, sets: [[11, 9], [5, 11]] });
      const body = await pageFor(db, TOKEN);
      expect(body.matches[0]).toMatchObject({
        status: 'retired', winner: 'opponent', setsWon: 1, setsLost: 1,
        sets: [{ mine: 11, theirs: 9 }, { mine: 5, theirs: 11 }],
      });
    } finally {
      await cleanup();
    }
  });

  it('DSH-006 AC1: a real playoff row with no opponent yet is listed with stage playoff and no opponent', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedBase(db);
      const jan = await addPlayer(db, 'Ján Mrkvička', { token: TOKEN });
      await addMatch(db, { id: 'p1', round: 4, a: jan, b: null, stage: 'playoff', groupId: null, status: 'scheduled' });
      const body = await pageFor(db, TOKEN);
      expect(body.matches[0]).toMatchObject({ id: 'p1', stage: 'playoff', round: 4, opponent: null, status: 'scheduled' });
      expect(body.nextMatch?.id).toBe('p1');
    } finally {
      await cleanup();
    }
  });

  it('DSH-004 AC1 / DSH-006: the player\'s group standings and place are equal to /api/public/standings', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { jan } = await seedJanScenario(db);
      const pub = (await (await createApp({ db }).request('/api/public/standings?divisionId=d-m')).json()) as {
        divisions: Array<{ groups: Array<{ id: string; standings: Array<{ playerId: string; position: number; tied: boolean }> }> }>;
      };
      const publicGroup = pub.divisions[0]!.groups.find((g) => g.id === 'g-a')!;
      const page = await pageFor(db, TOKEN);
      expect(page.group?.standings).toEqual(publicGroup.standings);
      const own = publicGroup.standings.find((r) => r.playerId === jan)!;
      expect(page.group?.position).toBe(own.position);
      expect(page.group?.tied).toBe(own.tied);
    } finally {
      await cleanup();
    }
  });
});

describe('REG-003 AC2 / PLT-002 AC2: a failing read answers 500 without the token or its hash', () => {
  it('PLT-002 AC2 / REG-003 AC2: a database error answers 500 INTERNAL_ERROR; the body and the captured log carry neither the token nor its hash', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedJanScenario(db);
      const hash = hashPersonalToken(TOKEN);
      // A driver error that echoes the lookup values, as a broken connection might.
      const broken = new Proxy(db, {
        get(target, prop) {
          if (prop === 'transaction') {
            return () => Promise.reject(new Error(`connection lost while reading ${TOKEN} and ${hash}`));
          }
          const value = Reflect.get(target, prop, target) as unknown;
          return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
        },
      }) as Db;
      const { logger, lines } = captureLogger();
      const res = await createApp({ db: broken, logger }).request(`/api/player?token=${TOKEN}`);
      const text = await res.text();
      expect(res.status).toBe(500);
      expect(text).toBe('{"code":"INTERNAL_ERROR"}');
      expect(res.headers.get('cache-control')).toBe('no-store');
      const logged = lines.join('\n');
      // PLT-006 item 1 (#1538): one error line with the class and the path.
      const errors = lines.map((line) => JSON.parse(line) as { msg?: string }).filter((line) => line.msg === 'unexpected error');
      expect(errors).toEqual([expect.objectContaining({ error: 'Error', method: 'GET', path: '/api/player' })]);
      for (const secret of [TOKEN, hash]) {
        expect(text).not.toContain(secret);
        expect(logged).not.toContain(secret);
      }
    } finally {
      await cleanup();
    }
  });
});
