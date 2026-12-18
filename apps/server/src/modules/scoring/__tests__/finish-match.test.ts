import { theTournamentId } from '../../../lib/test-tournament.js';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { eq } from 'drizzle-orm';
import { createApp } from '../../../app.js';
import { createTestDatabase } from '../../../lib/test-db.js';
import { events } from '../../../lib/events.js';
import { auditService } from '../../audit/service.js';
import { auditEntries } from '../../audit/schema.js';
import { updateTournamentDetails, hashPin } from '../../tournament/service.js';
import { tournaments } from '../../tournament/schema.js';
import { divisions } from '../../divisions/schema.js';
import { players } from '../../registration/schema.js';
import { tables } from '../../tables/schema.js';
import { tablesService } from '../../tables/service.js';
import { groupMemberships, groups } from '../../divisions/group-schema.js';
import { games, matches } from '../schema.js';
import { liveMatchStates } from '../live-schema.js';

type TestDb = Awaited<ReturnType<typeof createTestDatabase>>['db'];

const PIN = '1234';
const NAMES = ['Jozef Horváth', 'Mária Kováčová', 'Peter Novák', 'Lucia Szabová', 'Martin Tóth', 'Zuzana Balážová', 'Ján Varga', 'Katarína Molnárová'];
const REFEREE = 'Martin Tóth';

interface World {
  app: ReturnType<typeof createApp>;
  cookie: string;
  db: TestDb;
  tournamentId: string;
}

async function world(db: TestDb): Promise<World> {
  await updateTournamentDetails(db, { refereePinHash: await hashPin(PIN), pinVersion: 1 }, 'admin@tournaments.sk');
  const app = createApp({ db });
  const signin = await app.request('/api/referee/signin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: PIN }),
  });
  const cookie = signin.headers.get('set-cookie')!.split(';')[0];
  const [t] = await db.select().from(tournaments).limit(1);
  await db.insert(divisions).values({ id: 'div-a', tournamentId: t.id, name: 'Muži', stage: 'group_stage' });
  await db.insert(tables).values([
    { id: 't1', tournamentId: t.id, label: '1', status: 'in_play' },
    { id: 't2', tournamentId: t.id, label: '2', status: 'in_play' },
  ]);
  return { app, cookie, db, tournamentId: t.id };
}

let playerCount = 0;
async function newPlayer(db: TestDb): Promise<string> {
  playerCount += 1;
  const name = NAMES[(playerCount - 1) % NAMES.length];
  const [p] = await db
    .insert(players)
    .values({ tournamentId: theTournamentId, name, age: 30, sex: 'M', email: `player${playerCount}@example.test`, personalTokenHash: `test-hash-not-real-${playerCount}` })
    .returning();
  return p.id;
}

interface MatchOpts {
  tableId?: string | null;
  stage?: 'group' | 'playoff';
  groupId?: string | null;
  bestOf?: number;
  /** Finished and CONFIRMED sets (games with an end), in order. */
  confirmed?: [number, number][];
  /** The set in play (its number) and the live points. Ignored when the match is not in play. */
  currentSet: number;
  points: [number, number];
  lastTapSeq?: number;
  status?: 'in_play' | 'scheduled';
  queuePosition?: number | null;
}

async function addMatch(w: World, o: MatchOpts): Promise<{ id: string; a: string; b: string }> {
  const a = await newPlayer(w.db);
  const b = await newPlayer(w.db);
  const id = randomUUID();
  const status = o.status ?? 'in_play';
  const inPlay = status === 'in_play';
  await w.db.insert(matches).values({
    id,
    divisionId: 'div-a',
    round: 1,
    stage: o.stage ?? 'group',
    groupId: o.groupId ?? null,
    playerAId: a,
    playerBId: b,
    tableId: o.tableId === undefined ? 't1' : o.tableId,
    queuePosition: o.queuePosition ?? null,
    status,
    bestOf: o.bestOf ?? 3,
    refereeName: REFEREE,
    lockDeviceId: inPlay ? 'device-1' : null,
    lockExpiry: inPlay ? new Date(Date.now() + 600_000) : null,
    version: 1,
  });
  const confirmed = o.confirmed ?? [];
  const when = new Date('2026-12-29T10:00:00.000Z');
  for (const [i, [pa, pb]] of confirmed.entries()) {
    await w.db.insert(games).values({ id: randomUUID(), matchId: id, index: i + 1, pointsA: pa, pointsB: pb, startedAt: when, endedAt: when });
  }
  if (inPlay) {
    if (o.currentSet > confirmed.length) {
      await w.db.insert(games).values({ id: randomUUID(), matchId: id, index: o.currentSet, startedAt: when });
    }
    await w.db.insert(liveMatchStates).values({
      matchId: id,
      currentSet: o.currentSet,
      pointsA: o.points[0],
      pointsB: o.points[1],
      firstServer: 'A',
      lastTapSeq: o.lastTapSeq ?? 10,
    });
  }
  return { id, a, b };
}

/** A group (locked, so the public standings show it) in the test division. */
async function addGroup(w: World): Promise<string> {
  const id = randomUUID();
  await w.db.insert(groups).values({ id, divisionId: 'div-a', name: 'A', locked: true });
  return id;
}

/** Puts players into a group, in the order given (their positions). */
async function addMembers(w: World, groupId: string, playerIds: string[]): Promise<void> {
  for (const [i, playerId] of playerIds.entries()) {
    await w.db.insert(groupMemberships).values({ id: randomUUID(), groupId, playerId, position: i + 1 });
  }
}

/** Scheduled group matches with no table: the queue refill deals them to a table. */
async function addPool(w: World, groupId: string, count: number): Promise<void> {
  for (let i = 0; i < count; i++) {
    await addMatch(w, { tableId: null, groupId, status: 'scheduled', currentSet: 1, points: [0, 0] });
  }
}

const settle = () => new Promise((r) => setTimeout(r, 200));

/** A best-of-3 match that the two confirmed sets have won for side A; the last set's points are on the live row. */
const WON = { confirmed: [[11, 7], [11, 5]] as [number, number][], currentSet: 2, points: [11, 5] as [number, number], lastTapSeq: 30 };

function send(w: World, id: string, path: string, body: unknown, requestId: string = randomUUID()): Promise<Response> {
  return Promise.resolve(
    w.app.request(`/api/referee/matches/${id}/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie: w.cookie, 'x-request-id': requestId },
      body: JSON.stringify(body),
    }),
  );
}

const finishBody = (over: Record<string, unknown> = {}) => ({ version: 1, seq: 31, deviceId: 'device-1', ...over });
const tapBody = (over: Record<string, unknown> = {}) => ({ version: 2, seq: 31, deviceId: 'device-1', player: 'A', ...over });
const undoBody = (over: Record<string, unknown> = {}) => ({ version: 2, seq: 31, deviceId: 'device-1', ...over });

const matchRow = async (db: TestDb, id: string) => (await db.select().from(matches).where(eq(matches.id, id)))[0];
const liveRows = (db: TestDb, id: string) => db.select().from(liveMatchStates).where(eq(liveMatchStates.matchId, id));
const gameRows = (db: TestDb, id: string) => db.select().from(games).where(eq(games.matchId, id));
const tableRow = async (db: TestDb, id: string) => (await db.select().from(tables).where(eq(tables.id, id)))[0];
const finishAudits = async (db: TestDb, id: string) =>
  (await db.select().from(auditEntries).where(eq(auditEntries.matchId, id))).filter((e) => e.what === 'match.finish');

interface Listener {
  notes: Record<string, unknown>[];
  release: () => void;
}

async function listen(db: TestDb, tableId: string): Promise<Listener> {
  const client = await db.$client.connect();
  const notes: Record<string, unknown>[] = [];
  client.on('notification', (n) => notes.push(JSON.parse(n.payload ?? '{}')));
  await client.query(`LISTEN table_${tableId}`);
  return { notes, release: () => client.release() };
}

async function until(cond: () => boolean, ms = 5000): Promise<void> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('timed out waiting for a notification');
    await new Promise((r) => setTimeout(r, 20));
  }
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('SCO-007 AC2 / LIV-007 AC2: finishing a match', () => {
  it('SCO-007 AC2 & LIV-007 AC2: a best-of-3 match won by confirmed sets is completed with its winner, the live row is removed, the table is freed, one audit entry and the match and standings events go out', async () => {
    const { db, cleanup } = await createTestDatabase();
    let listener: Listener | undefined;
    try {
      const w = await world(db);
      const m = await addMatch(w, { ...WON, bestOf: 3 });
      listener = await listen(db, 't1');
      const res = await send(w, m.id, 'finish', finishBody({ seq: 31 }));
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(text).not.toContain('Martin Tóth');
      expect(text).not.toContain('device-1');
      expect(JSON.parse(text)).toEqual({
        finish: {
          seq: 31,
          version: 2,
          status: 'completed',
          winner: 'A',
          sets: [2, 0],
          games: [
            { index: 1, pointsA: 11, pointsB: 7 },
            { index: 2, pointsA: 11, pointsB: 5 },
          ],
        },
      });
      expect(await matchRow(db, m.id)).toMatchObject({ status: 'completed', winnerId: m.a, version: 2, lockDeviceId: null, lockExpiry: null });
      expect(await liveRows(db, m.id)).toHaveLength(0);
      expect(await gameRows(db, m.id)).toHaveLength(2);
      expect((await tableRow(db, 't1')).status).toBe('free');
      await until(() => listener!.notes.length >= 3);
      expect(listener.notes).toEqual([
        { kind: 'refresh', tournament: expect.any(String), what: 'table', table: 't1', seq: 1 },
        { kind: 'refresh', tournament: expect.any(String), what: 'match', table: 't1', seq: 2 },
        { kind: 'refresh', tournament: expect.any(String), what: 'standings', table: 't1', seq: 3 },
      ]);
      const audits = await finishAudits(db, m.id);
      expect(audits).toHaveLength(1);
      expect(audits[0]).toMatchObject({ matchId: m.id, playerId: m.a, after: { winner: 'A', sets: [2, 0], status: 'completed' } });
    } finally {
      listener?.release();
      await cleanup();
    }
  });

  it('SCO-007 AC2: best of 5 is won by three confirmed sets and best of 7 by four', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const five = await addMatch(w, { tableId: 't1', bestOf: 5, confirmed: [[11, 7], [7, 11], [11, 5], [11, 9]], currentSet: 4, points: [11, 9], lastTapSeq: 30 });
      const seven = await addMatch(w, { tableId: 't2', bestOf: 7, confirmed: [[11, 7], [11, 5], [7, 11], [11, 9], [11, 4]], currentSet: 5, points: [11, 4], lastTapSeq: 30 });
      const r5 = await send(w, five.id, 'finish', finishBody({ seq: 31 }));
      const r7 = await send(w, seven.id, 'finish', finishBody({ seq: 31 }));
      expect(r5.status).toBe(200);
      expect(r7.status).toBe(200);
      const b5 = (await r5.json()) as { finish: unknown };
      const b7 = (await r7.json()) as { finish: unknown };
      expect(b5.finish).toMatchObject({ winner: 'A', sets: [3, 1] });
      expect(b7.finish).toMatchObject({ winner: 'A', sets: [4, 1] });
      expect((await matchRow(db, five.id)).status).toBe('completed');
      expect((await matchRow(db, seven.id)).status).toBe('completed');
    } finally {
      await cleanup();
    }
  });

  it('SCO-007 AC2: a win by side B (7:11, 11:7, 9:11) is stored for player B with the sets 1:2', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, { bestOf: 3, confirmed: [[7, 11], [11, 7], [9, 11]], currentSet: 3, points: [9, 11], lastTapSeq: 30 });
      const res = await send(w, m.id, 'finish', finishBody());
      expect(res.status).toBe(200);
      const body = (await res.json()) as { finish: unknown };
      expect(body.finish).toMatchObject({ winner: 'B', sets: [1, 2] });
      expect(await matchRow(db, m.id)).toMatchObject({ status: 'completed', winnerId: m.b });
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC1: an invalid body gets 400 VALIDATION_ERROR and nothing changes', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, { ...WON });
      const res = await send(w, m.id, 'finish', finishBody({ version: 'one' }));
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ code: 'VALIDATION_ERROR' });
      expect((await matchRow(db, m.id)).status).toBe('in_play');
      expect(await liveRows(db, m.id)).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });

  it('SCO-007 AC2 & DSH-004: a finished group match counts in the public standings, and its set score shows in the public matches', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const group = await addGroup(w);
      const m = await addMatch(w, { ...WON, groupId: group });
      await addMembers(w, group, [m.a, m.b]);
      expect((await send(w, m.id, 'finish', finishBody())).status).toBe(200);

      const standings = (await (await w.app.request('/api/public/standings')).json()) as {
        divisions: { id: string; groups: { standings: { playerId: string; won: number; lost: number; played: number }[] }[] }[];
      };
      const rows = standings.divisions.find((d) => d.id === 'div-a')!.groups[0].standings;
      expect(rows.find((r) => r.playerId === m.a)).toMatchObject({ won: 1, lost: 0, played: 1 });
      expect(rows.find((r) => r.playerId === m.b)).toMatchObject({ won: 0, lost: 1, played: 1 });

      const matchesRes = (await (await w.app.request('/api/public/matches?filter=finished')).json()) as {
        matches: { id: string; setsWonA: number | null; setsWonB: number | null }[];
      };
      expect(matchesRes.matches.find((x) => x.id === m.id)).toMatchObject({ setsWonA: 2, setsWonB: 0 });
    } finally {
      await cleanup();
    }
  });

  it('SCO-007 AC2: a match the confirmed sets have not won is refused with 409 INVALID_STATE and the current state; nothing is written', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, { confirmed: [[11, 7]], currentSet: 2, points: [3, 2], lastTapSeq: 12 });
      const res = await send(w, m.id, 'finish', finishBody({ seq: 13 }));
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: 'INVALID_STATE', match: { id: m.id, status: 'in_play', version: 1 } });
      expect((await matchRow(db, m.id)).status).toBe('in_play');
      expect(await liveRows(db, m.id)).toHaveLength(1);
      expect(await finishAudits(db, m.id)).toHaveLength(0);
    } finally {
      await cleanup();
    }
  });

  it('SCO-007 AC2: a finished set that is not confirmed does not count: the winning point is refused with 409 INVALID_STATE until the set is confirmed', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      // Sets 1 and 2 are confirmed one each; set 3 reads 11:9 on the live row but is not confirmed.
      const m = await addMatch(w, { bestOf: 3, confirmed: [[11, 7], [7, 11]], currentSet: 3, points: [11, 9], lastTapSeq: 40 });
      const res = await send(w, m.id, 'finish', finishBody({ seq: 41 }));
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: 'INVALID_STATE' });
      expect((await matchRow(db, m.id)).status).toBe('in_play');
      expect(await liveRows(db, m.id)).toHaveLength(1);
      expect((await gameRows(db, m.id)).filter((g) => g.endedAt === null)).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC3 / SCO-004 AC1: another device gets 409 MATCH_LOCKED and nothing changes', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, { ...WON });
      const res = await send(w, m.id, 'finish', finishBody({ deviceId: 'device-2' }));
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: 'MATCH_LOCKED' });
      expect((await matchRow(db, m.id)).status).toBe('in_play');
      expect(await liveRows(db, m.id)).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC3: a stale version gets 409 STALE_VERSION with the current state and nothing changes', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, { ...WON });
      const res = await send(w, m.id, 'finish', finishBody({ version: 2 }));
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: 'STALE_VERSION', match: { id: m.id, version: 1 } });
      expect((await matchRow(db, m.id)).status).toBe('in_play');
    } finally {
      await cleanup();
    }
  });

  it('LIV-007 AC2: a wrong sequence number gets 409 CONFLICT and nothing changes', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, { ...WON });
      const res = await send(w, m.id, 'finish', finishBody({ seq: 30 }));
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: 'CONFLICT' });
      expect((await matchRow(db, m.id)).status).toBe('in_play');
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC2: the same request id twice returns the first reply and writes once', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, { ...WON });
      const requestId = randomUUID();
      const first = await send(w, m.id, 'finish', finishBody(), requestId);
      expect(first.status).toBe(200);
      const firstBody = await first.json();
      const second = await send(w, m.id, 'finish', finishBody(), requestId);
      expect(second.status).toBe(200);
      expect(await second.json()).toEqual(firstBody);
      expect(await finishAudits(db, m.id)).toHaveLength(1);
      expect((await matchRow(db, m.id)).version).toBe(2);
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC2 & SCO-007 AC2: a new request on a finished match is refused with 409 INVALID_STATE and the current state, not a 500 or 404', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, { ...WON });
      expect((await send(w, m.id, 'finish', finishBody())).status).toBe(200);
      const again = await send(w, m.id, 'finish', finishBody({ version: 2 }));
      expect(again.status).toBe(409);
      expect(await again.json()).toMatchObject({ code: 'INVALID_STATE', match: { id: m.id, status: 'completed', version: 2, winnerId: m.a } });
      expect(await finishAudits(db, m.id)).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });

  it('SCO-007 AC2: two finishes at once: one completes the match, the other gets 409 INVALID_STATE; one audit entry', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, { ...WON });
      const [x, y] = await Promise.all([send(w, m.id, 'finish', finishBody()), send(w, m.id, 'finish', finishBody())]);
      expect([x.status, y.status].sort()).toEqual([200, 409]);
      const loser = x.status === 409 ? x : y;
      expect(await loser.json()).toMatchObject({ code: 'INVALID_STATE' });
      expect(await finishAudits(db, m.id)).toHaveLength(1);
    } finally {
      await cleanup();
    }
  }, 30000);

  it('SCO-006 AC2 & LIV-007 AC2: a tap racing a finish: exactly one of them is applied, the other is refused, no 500', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, { ...WON });
      const [fin, tap] = await Promise.all([send(w, m.id, 'finish', finishBody()), send(w, m.id, 'tap', tapBody({ version: 1, seq: 31 }))]);
      expect([fin.status, tap.status].filter((s) => s === 200)).toHaveLength(1);
      expect([fin.status, tap.status].every((s) => s === 200 || s === 409)).toBe(true);
      if (fin.status === 200) expect((await matchRow(db, m.id)).status).toBe('completed');
    } finally {
      await cleanup();
    }
  }, 30000);

  it('SCO-008 AC1 & LIV-007 AC2: an undo racing a finish: exactly one is applied, no 500', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, { ...WON });
      const [fin, undo] = await Promise.all([send(w, m.id, 'finish', finishBody()), send(w, m.id, 'undo', undoBody({ version: 1, seq: 31 }))]);
      expect([fin.status, undo.status].filter((s) => s === 200)).toHaveLength(1);
      expect([fin.status, undo.status].every((s) => s === 200 || s === 409)).toBe(true);
    } finally {
      await cleanup();
    }
  }, 30000);

  it('LIV-007 AC2 & TAB-003 AC2: two finishes on different tables, racing a queue refill: all complete, no deadlock, no 500', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m1 = await addMatch(w, { ...WON, tableId: 't1' });
      const m2 = await addMatch(w, { ...WON, tableId: 't2' });
      const pool = await addGroup(w);
      await addPool(w, pool, 4);
      const [r1, r2] = await Promise.all([
        send(w, m1.id, 'finish', finishBody()),
        send(w, m2.id, 'finish', finishBody()),
        tablesService.dealQueues(db),
      ]).then(([a, b]) => [a as Response, b as Response]);
      expect(r1.status).toBe(200);
      expect(r2.status).toBe(200);
      expect((await tableRow(db, 't1')).status).toBe('free');
      expect((await tableRow(db, 't2')).status).toBe('free');
      // The refill really wrote: pool matches were dealt to a table while the finishes ran.
      const dealt = (await db.select().from(matches).where(eq(matches.groupId, pool))).filter((x) => x.tableId !== null);
      expect(dealt.length).toBeGreaterThanOrEqual(1);
    } finally {
      await cleanup();
    }
  }, 30000);

  it('LIV-007 AC2: finishing while the queue lock is held elsewhere answers 503 SERVER_BUSY and writes nothing', async () => {
    const { db, cleanup } = await createTestDatabase();
    let holder: PoolClient | undefined;
    try {
      const w = await world(db);
      const m = await addMatch(w, { ...WON });
      holder = await db.$client.connect();
      await holder.query('BEGIN');
      await holder.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`deal-table-queues:${w.tournamentId}`]);
      const res = await send(w, m.id, 'finish', finishBody());
      expect(res.status).toBe(503);
      expect(await res.json()).toMatchObject({ code: 'SERVER_BUSY' });
      expect(res.headers.get('Retry-After')).toBe('1');
      await holder.query('ROLLBACK');
      holder.release();
      holder = undefined;
      expect((await matchRow(db, m.id)).status).toBe('in_play');
      expect(await liveRows(db, m.id)).toHaveLength(1);
    } finally {
      if (holder) {
        await holder.query('ROLLBACK').catch(() => undefined);
        holder.release();
      }
      await cleanup();
    }
  }, 30000);

  it('LIV-007 AC2: a finish whose audit write fails rolls back everything: the match, the live row, the table and the games stay as they were', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, { ...WON });
      const original = auditService.record.bind(auditService);
      vi.spyOn(auditService, 'record').mockImplementation(async (tx, entry) => {
        if (entry.what === 'match.finish') throw new Error('test-audit-failure');
        return original(tx, entry);
      });
      const seqBefore = (await tableRow(db, 't1')).eventSeq;
      const listener = await listen(db, 't1');
      const res = await send(w, m.id, 'finish', finishBody());
      expect(res.status).toBe(500);
      expect(await matchRow(db, m.id)).toMatchObject({ status: 'in_play', version: 1, winnerId: null, lockDeviceId: 'device-1' });
      expect(await liveRows(db, m.id)).toHaveLength(1);
      expect(await gameRows(db, m.id)).toHaveLength(2);
      expect((await tableRow(db, 't1')).status).toBe('in_play');
      // Nothing was sent and the table's event sequence did not move: the events were rolled back with the rest.
      expect((await tableRow(db, 't1')).eventSeq).toBe(seqBefore);
      await settle();
      expect(listener.notes).toEqual([]);
      listener.release();
    } finally {
      await cleanup();
    }
  });

  it('LIV-007 AC2: a finish whose match event fails rolls back everything, the audit entry included', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, { ...WON });
      const original = events.emit.bind(events);
      vi.spyOn(events, 'emit').mockImplementation(async (tx, table, event) => {
        if (event.kind === 'refresh' && event.what === 'match') throw new Error('test-event-failure');
        return original(tx, table, event);
      });
      const seqBefore = (await tableRow(db, 't1')).eventSeq;
      const listener = await listen(db, 't1');
      const res = await send(w, m.id, 'finish', finishBody());
      expect(res.status).toBe(500);
      expect((await tableRow(db, 't1')).eventSeq).toBe(seqBefore);
      await settle();
      expect(listener.notes).toEqual([]);
      listener.release();
      expect((await matchRow(db, m.id)).status).toBe('in_play');
      expect(await liveRows(db, m.id)).toHaveLength(1);
      expect((await tableRow(db, 't1')).status).toBe('in_play');
      expect(await finishAudits(db, m.id)).toHaveLength(0);
    } finally {
      await cleanup();
    }
  });

  it('TAB-001 item 2 & LIV-007 AC2: a table that is out of service stays out of service after its match is finished', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, { ...WON });
      await db.update(tables).set({ status: 'out_of_service' }).where(eq(tables.id, 't1'));
      const res = await send(w, m.id, 'finish', finishBody());
      expect(res.status).toBe(200);
      expect((await tableRow(db, 't1')).status).toBe('out_of_service');
      expect((await matchRow(db, m.id)).status).toBe('completed');
    } finally {
      await cleanup();
    }
  });

  it('TAB-003 AC2 & LIV-007 AC2: the next queued match on the table is called when the finish frees it', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, { ...WON });
      const next = await addMatch(w, { tableId: 't1', status: 'scheduled', queuePosition: 0, currentSet: 1, points: [0, 0] });
      const listener = await listen(db, 't1');
      const res = await send(w, m.id, 'finish', finishBody());
      expect(res.status).toBe(200);
      expect((await matchRow(db, next.id)).status).toBe('called');
      await until(() => listener.notes.length >= 4);
      // The table is freed, the next match is called (its match event comes from the refill), then the finish sends its match and standings.
      expect(listener.notes).toEqual([
        { kind: 'refresh', tournament: expect.any(String), what: 'table', table: 't1', seq: 1 },
        { kind: 'refresh', tournament: expect.any(String), what: 'match', table: 't1', seq: 2 },
        { kind: 'refresh', tournament: expect.any(String), what: 'match', table: 't1', seq: 3 },
        { kind: 'refresh', tournament: expect.any(String), what: 'standings', table: 't1', seq: 4 },
      ]);
      listener.release();
    } finally {
      await cleanup();
    }
  });

  it('SCO-007 AC2: a playoff match gets its winner and status (its progression is not part of this change)', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, { ...WON, stage: 'playoff' });
      const listener = await listen(db, 't1');
      try {
        const res = await send(w, m.id, 'finish', finishBody());
        expect(res.status).toBe(200);
        expect(await matchRow(db, m.id)).toMatchObject({ status: 'completed', winnerId: m.a });
        await until(() => listener.notes.length >= 3);
        // A playoff match changes the bracket; the group standings are not sent for it.
        expect(listener.notes).toEqual([
          { kind: 'refresh', tournament: expect.any(String), what: 'table', table: 't1', seq: 1 },
          { kind: 'refresh', tournament: expect.any(String), what: 'match', table: 't1', seq: 2 },
          { kind: 'refresh', tournament: expect.any(String), what: 'bracket', table: 't1', seq: 3 },
        ]);
      } finally {
        listener.release();
      }
    } finally {
      await cleanup();
    }
  });

  it('SCO-008 AC1 & LIV-007 AC2: after the finish a tap and an undo are refused with 409 INVALID_STATE', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, { ...WON });
      expect((await send(w, m.id, 'finish', finishBody())).status).toBe(200);
      const tap = await send(w, m.id, 'tap', tapBody());
      expect(tap.status).toBe(409);
      expect(await tap.json()).toMatchObject({ code: 'INVALID_STATE' });
      const undo = await send(w, m.id, 'undo', undoBody());
      expect(undo.status).toBe(409);
      expect(await undo.json()).toMatchObject({ code: 'INVALID_STATE' });
      expect((await matchRow(db, m.id)).status).toBe('completed');
    } finally {
      await cleanup();
    }
  });

  it('DSH-004 & PLT-002: the public finished matches show the result after the finish, with public fields only', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, { ...WON });
      expect((await send(w, m.id, 'finish', finishBody())).status).toBe(200);
      const res = await w.app.request('/api/public/matches?filter=finished');
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(text).not.toContain('device-1');
      const body = JSON.parse(text) as { matches: { id: string; status: string; winnerId: string | null }[] };
      expect(body.matches.find((x) => x.id === m.id)).toMatchObject({ status: 'completed', winnerId: m.a });
    } finally {
      await cleanup();
    }
  });
});
