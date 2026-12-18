import { theTournamentId } from '../../../lib/test-tournament.js';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { eq } from 'drizzle-orm';
import { createApp } from '../../../app.js';
import { createTestDatabase } from '../../../lib/test-db.js';
import { ERROR_CODES } from '../../../lib/errors.js';
import { auditService } from '../../audit/service.js';
import { auditEntries } from '../../audit/schema.js';
import { updateTournamentDetails, hashPin } from '../../tournament/service.js';
import { tournaments } from '../../tournament/schema.js';
import { divisions } from '../../divisions/schema.js';
import { groupMemberships, groups } from '../../divisions/group-schema.js';
import { players } from '../../registration/schema.js';
import { tables } from '../../tables/schema.js';
import { games, matches } from '../schema.js';
import { liveMatchStates } from '../live-schema.js';
import { recordWalkoverInTx } from '../walkover.js';
import { lockTableQueues } from '../../tables/service.js';
import type { DbTransaction } from '../../../lib/events.js';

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
  await db.insert(divisions).values([
    { id: 'div-a', tournamentId: t.id, name: 'Muži', stage: 'group_stage' },
    { id: 'div-p', tournamentId: t.id, name: 'Playoff', stage: 'playoffs' },
  ]);
  await db.insert(groups).values({ id: 'grp-a', divisionId: 'div-a', name: 'A', locked: true });
  await db.insert(tables).values([
    { id: 't1', tournamentId: t.id, label: '1', status: 'free' },
    { id: 't2', tournamentId: t.id, label: '2', status: 'free' },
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
  status?: 'scheduled' | 'called' | 'in_play' | 'completed' | 'walkover' | 'retired' | 'cancelled';
  tableId?: string | null;
  queuePosition?: number | null;
  stage?: 'group' | 'playoff';
  divisionId?: string;
  groupId?: string | null;
  bestOf?: number;
  playerA?: string | null;
  playerB?: string | null;
}

async function addMatch(w: World, o: MatchOpts = {}): Promise<{ id: string; a: string | null; b: string | null }> {
  const a = o.playerA === undefined ? await newPlayer(w.db) : o.playerA;
  const b = o.playerB === undefined ? await newPlayer(w.db) : o.playerB;
  const id = randomUUID();
  const status = o.status ?? 'called';
  const inPlay = status === 'in_play';
  const groupId = o.groupId === undefined ? (o.stage === 'playoff' ? null : 'grp-a') : o.groupId;
  await w.db.insert(matches).values({
    id,
    divisionId: o.divisionId ?? 'div-a',
    round: 1,
    stage: o.stage ?? 'group',
    groupId,
    playerAId: a,
    playerBId: b,
    tableId: o.tableId === undefined ? 't1' : o.tableId,
    queuePosition: o.queuePosition ?? null,
    status,
    bestOf: o.bestOf ?? 3,
    refereeName: inPlay ? REFEREE : null,
    lockDeviceId: inPlay ? 'device-1' : null,
    lockExpiry: inPlay ? new Date(Date.now() + 600_000) : null,
    version: 1,
  });
  return { id, a, b };
}

/** A walkover request. The request id is fresh unless given (a repeat). */
function send(w: World, id: string, body: unknown, requestId: string = randomUUID(), cookie: string | null = w.cookie): Promise<Response> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'x-request-id': requestId };
  if (cookie) headers.cookie = cookie;
  return Promise.resolve(w.app.request(`/api/referee/matches/${id}/walkover`, { method: 'POST', headers, body: JSON.stringify(body) }));
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (res: Response): Promise<any> => res.json();

const walkoverBody = (over: Record<string, unknown> = {}) => ({ version: 1, refereeName: REFEREE, deviceId: 'device-1', winner: 'A', ...over });

const matchRow = async (db: TestDb, id: string) => (await db.select().from(matches).where(eq(matches.id, id)))[0];
const gameRows = (db: TestDb, id: string) => db.select().from(games).where(eq(games.matchId, id));
const liveRows = (db: TestDb, id: string) => db.select().from(liveMatchStates).where(eq(liveMatchStates.matchId, id));
const tableRow = async (db: TestDb, id: string) => (await db.select().from(tables).where(eq(tables.id, id)))[0];
const walkoverAudits = async (db: TestDb, id: string) =>
  (await db.select().from(auditEntries).where(eq(auditEntries.matchId, id))).filter((e) => e.what === 'match.walkover');

interface Listener {
  notes: Record<string, unknown>[];
  release: () => void;
}

async function listen(db: TestDb, tableId: string): Promise<Listener> {
  const client: PoolClient = await db.$client.connect();
  const notes: Record<string, unknown>[] = [];
  client.on('notification', (n) => notes.push(JSON.parse(n.payload ?? '{}')));
  await client.query(`LISTEN table_${tableId}`);
  return { notes, release: () => client.release() };
}

const settle = () => new Promise((r) => setTimeout(r, 200));

afterEach(() => {
  vi.restoreAllMocks();
});

describe('SCO-010 item 1 / RUL-014 AC3: a walkover for either player', () => {
  it.each([
    [3, 'A', [2, 0]],
    [3, 'B', [0, 2]],
    [5, 'A', [3, 0]],
    [5, 'B', [0, 3]],
    [7, 'A', [4, 0]],
    [7, 'B', [0, 4]],
  ] as const)('RUL-014 AC3: best of %i, winner %s: status walkover, sets needed credited, no set rows, no points', async (bestOf, winner, sets) => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, { bestOf });
      const res = await send(w, m.id, walkoverBody({ winner }));
      expect(res.status).toBe(200);
      const body = await json(res);
      expect(body).toEqual({ walkover: { version: 2, status: 'walkover', winner, sets: [...sets] } });
      expect(await matchRow(db, m.id)).toMatchObject({ status: 'walkover', version: 2, winnerId: winner === 'A' ? m.a : m.b });
      expect(await gameRows(db, m.id)).toHaveLength(0);
    } finally {
      await cleanup();
    }
  });

  it('SCO-010 item 1 / RUL-014 AC3: a walkover loss gives 0 points and the win 2 in the public group standings', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const a = await newPlayer(db);
      const b = await newPlayer(db);
      await db.insert(groupMemberships).values([
        { id: 'gm-a', groupId: 'grp-a', playerId: a, position: 1 },
        { id: 'gm-b', groupId: 'grp-a', playerId: b, position: 2 },
      ]);
      const m = await addMatch(w, { playerA: a, playerB: b, status: 'scheduled', tableId: null });
      expect((await send(w, m.id, walkoverBody({ winner: 'B' }))).status).toBe(200);
      const res = await w.app.request('/api/public/standings');
      const body = (await json(res)) as { divisions: { id: string; groups: { name: string; standings: { name: string; points: number; position: number }[] }[] }[] };
      const group = body.divisions.find((d) => d.id === 'div-a')!.groups.find((g) => g.name === 'A')!;
      const byName = Object.fromEntries(group.standings.map((r) => [r.name, r.points]));
      expect(byName).toEqual({ [(await db.select().from(players).where(eq(players.id, a)))[0].name]: 0, [(await db.select().from(players).where(eq(players.id, b)))[0].name]: 2 });
    } finally {
      await cleanup();
    }
  });

  it('SCO-010 item 1: a called match and a queued (scheduled) match on a table are both walked over', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const called = await addMatch(w, { status: 'called', tableId: 't1', queuePosition: 1 });
      const queued = await addMatch(w, { status: 'scheduled', tableId: 't2', queuePosition: 1 });
      expect((await send(w, called.id, walkoverBody())).status).toBe(200);
      // Queuing the next match on a free table calls it (TAB-003), which raises its version: read it again.
      const queuedNow = await matchRow(db, queued.id);
      expect((await send(w, queued.id, walkoverBody({ winner: 'B', version: queuedNow.version }))).status).toBe(200);
      expect(await matchRow(db, called.id)).toMatchObject({ status: 'walkover' });
      expect(await matchRow(db, queued.id)).toMatchObject({ status: 'walkover' });
    } finally {
      await cleanup();
    }
  });

  it('SCO-010 item 1 / TAB-003 AC2 / TAB-004 AC1: another match in play at the table keeps the table in play; gaps in the queue stay and nothing is called', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      await db.update(tables).set({ status: 'in_play' }).where(eq(tables.id, 't1'));
      await addMatch(w, { status: 'in_play', queuePosition: null });
      const head = await addMatch(w, { status: 'called', queuePosition: 1 });
      const next = await addMatch(w, { status: 'scheduled', queuePosition: 2 });
      expect((await send(w, head.id, walkoverBody())).status).toBe(200);
      expect((await tableRow(db, 't1')).status).toBe('in_play');
      // Positions are kept as they are (TAB-004 AC1: gaps stay); the next match is still the head of the queue, not called.
      expect(await matchRow(db, next.id)).toMatchObject({ status: 'scheduled', queuePosition: 2 });
    } finally {
      await cleanup();
    }
  });

  it('SCO-010 item 1 / TAB-003 AC2: a walkover on the called head of a free table calls the next queued match and leaves the table free', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const head = await addMatch(w, { status: 'called', queuePosition: 1 });
      const next = await addMatch(w, { status: 'scheduled', queuePosition: 2 });
      expect((await send(w, head.id, walkoverBody())).status).toBe(200);
      expect((await tableRow(db, 't1')).status).toBe('free');
      expect(await matchRow(db, next.id)).toMatchObject({ status: 'called', queuePosition: 2 });
    } finally {
      await cleanup();
    }
  });

  it('SCO-010 item 1: a match with no table is walked over; no table is touched', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, { status: 'scheduled', tableId: null });
      expect((await send(w, m.id, walkoverBody({ winner: 'B' }))).status).toBe(200);
      expect(await matchRow(db, m.id)).toMatchObject({ status: 'walkover', tableId: null, winnerId: m.b });
      expect((await tableRow(db, 't1')).status).toBe('free');
      expect((await tableRow(db, 't2')).status).toBe('free');
    } finally {
      await cleanup();
    }
  });

  it('SCO-010 item 1: an out-of-service table does not block a walkover and stays out of service', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      await db.update(tables).set({ status: 'out_of_service' }).where(eq(tables.id, 't2'));
      const m = await addMatch(w, { status: 'called', tableId: 't2' });
      expect((await send(w, m.id, walkoverBody())).status).toBe(200);
      expect(await matchRow(db, m.id)).toMatchObject({ status: 'walkover' });
      expect((await tableRow(db, 't2')).status).toBe('out_of_service');
    } finally {
      await cleanup();
    }
  });

  it('SCO-010 item 1: the reply holds no names and no ids', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, { status: 'called' });
      const res = await send(w, m.id, walkoverBody());
      const text = await res.text();
      expect(text).not.toContain(m.a!);
      expect(text).not.toContain(m.id);
      expect(text).not.toContain(REFEREE);
      expect(text).not.toContain('device-1');
    } finally {
      await cleanup();
    }
  });
});

describe('SCO-010 item 1 / TAB-003: walkover events and audit', () => {
  it('SCO-010 item 4 / LIV-002 AC2: a walkover on a table sends exactly the match and standings refreshes on that table, in order', async () => {
    const { db, cleanup } = await createTestDatabase();
    let listener: Listener | undefined;
    try {
      const w = await world(db);
      const m = await addMatch(w, { status: 'called' });
      listener = await listen(db, 't1');
      expect((await send(w, m.id, walkoverBody())).status).toBe(200);
      await settle();
      expect(listener.notes).toEqual([
        { kind: 'refresh', tournament: expect.any(String), what: 'match', table: 't1', seq: 1 },
        { kind: 'refresh', tournament: expect.any(String), what: 'queue', table: 't1', seq: 2 },
        { kind: 'refresh', tournament: expect.any(String), what: 'standings', table: 't1', seq: 3 },
      ]);
    } finally {
      listener?.release();
      await cleanup();
    }
  });

  it('SCO-010 item 4 / LIV-002 AC2: a playoff walkover sends the match and bracket refreshes on the table', async () => {
    const { db, cleanup } = await createTestDatabase();
    let listener: Listener | undefined;
    try {
      const w = await world(db);
      const m = await addMatch(w, { status: 'called', stage: 'playoff', divisionId: 'div-p' });
      listener = await listen(db, 't1');
      expect((await send(w, m.id, walkoverBody())).status).toBe(200);
      await settle();
      expect(listener.notes).toEqual([
        { kind: 'refresh', tournament: expect.any(String), what: 'match', table: 't1', seq: 1 },
        { kind: 'refresh', tournament: expect.any(String), what: 'queue', table: 't1', seq: 2 },
        { kind: 'refresh', tournament: expect.any(String), what: 'bracket', table: 't1', seq: 3 },
      ]);
    } finally {
      listener?.release();
      await cleanup();
    }
  });

  it('SCO-010 item 4 / LIV-002 AC2: a walkover on a match with no table sends the standings refresh to every table of the tournament', async () => {
    const { db, cleanup } = await createTestDatabase();
    let l1: Listener | undefined;
    let l2: Listener | undefined;
    try {
      const w = await world(db);
      const m = await addMatch(w, { status: 'scheduled', tableId: null });
      l1 = await listen(db, 't1');
      l2 = await listen(db, 't2');
      expect((await send(w, m.id, walkoverBody())).status).toBe(200);
      await settle();
      expect(l1.notes).toEqual([{ kind: 'refresh', tournament: expect.any(String), what: 'standings', table: 't1', seq: 1 }]);
      expect(l2.notes).toEqual([{ kind: 'refresh', tournament: expect.any(String), what: 'standings', table: 't2', seq: 1 }]);
    } finally {
      l1?.release();
      l2?.release();
      await cleanup();
    }
  });

  it('SCO-010 item 4 / ADM-005: one match.walkover audit entry with the match, the winner player id and the states, no names', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, { status: 'called', bestOf: 5 });
      expect((await send(w, m.id, walkoverBody({ winner: 'B' }))).status).toBe(200);
      const audits = await walkoverAudits(db, m.id);
      expect(audits).toHaveLength(1);
      expect(audits[0]).toMatchObject({
        who: `referee: ${REFEREE} (device-1)`,
        matchId: m.id,
        playerId: m.b,
        before: { version: 1, status: 'called', games: [], live: null },
        after: { version: 2, status: 'walkover', winner: 'B', sets: [0, 3] },
      });
      expect(JSON.stringify(audits[0].after)).not.toContain(NAMES[0]);
    } finally {
      await cleanup();
    }
  });
});

describe('PLT-001 / SCO-010: refusals on the walkover route', () => {
  it('SCO-010 item 1 / PLT-001 AC3: a match in play is refused with INVALID_STATE and nothing changes (a retirement is another item)', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, { status: 'in_play' });
      const res = await send(w, m.id, walkoverBody());
      expect(res.status).toBe(409);
      expect((await json(res)).code).toBe(ERROR_CODES.INVALID_STATE);
      expect(await matchRow(db, m.id)).toMatchObject({ status: 'in_play', version: 1, lockDeviceId: 'device-1' });
      expect(await walkoverAudits(db, m.id)).toHaveLength(0);
    } finally {
      await cleanup();
    }
  });

  it('SCO-010 item 1 / PLT-001 AC3: a finished match is refused with INVALID_STATE', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, { status: 'completed' });
      const res = await send(w, m.id, walkoverBody());
      expect(res.status).toBe(409);
      expect((await json(res)).code).toBe(ERROR_CODES.INVALID_STATE);
      expect(await matchRow(db, m.id)).toMatchObject({ status: 'completed', version: 1 });
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC3: a stale version is refused with STALE_VERSION and the current state', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, { status: 'called' });
      const res = await send(w, m.id, walkoverBody({ version: 7 }));
      expect(res.status).toBe(409);
      const body = await json(res);
      expect(body.code).toBe(ERROR_CODES.STALE_VERSION);
      expect(body.match).toMatchObject({ id: m.id, version: 1, status: 'called' });
      expect(await matchRow(db, m.id)).toMatchObject({ status: 'called', version: 1 });
    } finally {
      await cleanup();
    }
  });

  it('SCO-010 item 1: a match with a missing player is refused with INVALID_STATE', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, { status: 'called', playerB: null });
      const res = await send(w, m.id, walkoverBody());
      expect(res.status).toBe(409);
      expect((await json(res)).code).toBe(ERROR_CODES.INVALID_STATE);
      expect(await matchRow(db, m.id)).toMatchObject({ status: 'called', version: 1 });
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC1: a bad body is 400 VALIDATION_ERROR and the input is not echoed', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, { status: 'called' });
      const res = await send(w, m.id, walkoverBody({ winner: 'C' }));
      expect(res.status).toBe(400);
      const text = await res.text();
      expect(JSON.parse(text)).toEqual({ code: ERROR_CODES.VALIDATION_ERROR, field: 'winner' });
      expect(text).not.toContain(REFEREE);
      expect(await matchRow(db, m.id)).toMatchObject({ status: 'called', version: 1 });
    } finally {
      await cleanup();
    }
  });

  it('SCO-010 item 1: no referee session is 401 and nothing changes', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, { status: 'called' });
      const res = await send(w, m.id, walkoverBody(), randomUUID(), null);
      expect(res.status).toBe(401);
      expect(await matchRow(db, m.id)).toMatchObject({ status: 'called', version: 1 });
      expect(await walkoverAudits(db, m.id)).toHaveLength(0);
    } finally {
      await cleanup();
    }
  });
});

describe('PLT-001 AC2 / AC4: request ids, races and rollback', () => {
  it('PLT-001 AC2: the same request id twice returns the first answer and writes one audit entry', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, { status: 'called' });
      const reqId = randomUUID();
      const first = await send(w, m.id, walkoverBody(), reqId);
      const second = await send(w, m.id, walkoverBody(), reqId);
      expect(first.status).toBe(200);
      expect(second.status).toBe(200);
      expect(await json(second)).toEqual(await json(first));
      expect(await walkoverAudits(db, m.id)).toHaveLength(1);
      expect(await matchRow(db, m.id)).toMatchObject({ version: 2, status: 'walkover' });
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC3: two walkovers at once on one match: exactly one wins, the other is refused', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, { status: 'called' });
      const [r1, r2] = await Promise.all([send(w, m.id, walkoverBody({ winner: 'A' })), send(w, m.id, walkoverBody({ winner: 'B' }))]);
      expect([r1.status, r2.status].sort()).toEqual([200, 409]);
      expect(await walkoverAudits(db, m.id)).toHaveLength(1);
      expect(await matchRow(db, m.id)).toMatchObject({ status: 'walkover', version: 2 });
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC3 / PLT-001 AC2: a walkover racing a start on one match: exactly one wins, no deadlock', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, { status: 'called' });
      const start = Promise.resolve(
        w.app.request(`/api/referee/matches/${m.id}/start`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', cookie: w.cookie, 'x-request-id': randomUUID() },
          body: JSON.stringify({ version: 1, refereeName: REFEREE, firstServer: 'A', deviceId: 'device-2' }),
        }),
      );
      const [walk, started] = await Promise.all([send(w, m.id, walkoverBody()), start]);
      expect([walk.status, started.status].sort()).toEqual([200, 409]);
      const row = await matchRow(db, m.id);
      expect(['walkover', 'in_play']).toContain(row.status);
      expect(row.status === 'walkover' ? walk.status : started.status).toBe(200);
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC4: a failing audit rolls back the walkover: status, sets, table, queue and events are unchanged', async () => {
    const { db, cleanup } = await createTestDatabase();
    let listener: Listener | undefined;
    try {
      const w = await world(db);
      const head = await addMatch(w, { status: 'called', queuePosition: 1 });
      const next = await addMatch(w, { status: 'scheduled', queuePosition: 2 });
      const original = auditService.record.bind(auditService);
      vi.spyOn(auditService, 'record').mockImplementation(async (tx, entry) => {
        if (entry.what === 'match.walkover') throw new Error('test-audit-failure');
        return original(tx, entry);
      });
      const seqBefore = (await tableRow(db, 't1')).eventSeq;
      listener = await listen(db, 't1');
      const res = await send(w, head.id, walkoverBody());
      expect(res.status).toBe(500);
      await settle();
      expect(await matchRow(db, head.id)).toMatchObject({ status: 'called', version: 1, winnerId: null });
      expect(await matchRow(db, next.id)).toMatchObject({ status: 'scheduled', queuePosition: 2 });
      expect((await tableRow(db, 't1')).eventSeq).toBe(seqBefore);
      expect(listener.notes).toEqual([]);
      expect(await walkoverAudits(db, head.id)).toHaveLength(0);
    } finally {
      listener?.release();
      await cleanup();
    }
  });
});

describe('SCO-010 item 1 / PLT-001: the checks, the writes and the locks', () => {
  it('SCO-010 item 1: set rows and the live row left on the match are removed, and the audit keeps their index and points', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, { status: 'scheduled' });
      await db.insert(games).values({ id: randomUUID(), matchId: m.id, index: 1, pointsA: 11, pointsB: 5, startedAt: new Date(), endedAt: new Date() });
      await db.insert(liveMatchStates).values({ matchId: m.id, currentSet: 1, pointsA: 3, pointsB: 2, firstServer: 'A', lastTapSeq: 4 });
      expect((await send(w, m.id, walkoverBody())).status).toBe(200);
      expect(await gameRows(db, m.id)).toHaveLength(0);
      expect(await liveRows(db, m.id)).toHaveLength(0);
      const [audit] = await walkoverAudits(db, m.id);
      expect(audit.before).toEqual({
        version: 1,
        status: 'scheduled',
        games: [{ index: 1, pointsA: 11, pointsB: 5 }],
        live: { currentSet: 1, pointsA: 3, pointsB: 2 },
      });
    } finally {
      await cleanup();
    }
  });

  it('SCO-010 item 1 / ADM-005: the referee name is written and the lock holder is cleared', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, { status: 'called' });
      await db.update(matches).set({ lockDeviceId: 'device-9', lockExpiry: new Date(Date.now() + 600_000) }).where(eq(matches.id, m.id));
      expect((await send(w, m.id, walkoverBody())).status).toBe(200);
      expect(await matchRow(db, m.id)).toMatchObject({ refereeName: REFEREE, lockDeviceId: null, lockExpiry: null });
    } finally {
      await cleanup();
    }
  });

  it('SCO-010 item 1 / SCO-003 AC1: a match in a division that is not started is refused with INVALID_STATE', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      await db.insert(divisions).values({ id: 'div-pool', tournamentId: w.tournamentId, name: 'Pool', stage: 'pool' });
      const m = await addMatch(w, { status: 'called', divisionId: 'div-pool', groupId: null });
      const res = await send(w, m.id, walkoverBody());
      expect(res.status).toBe(409);
      expect((await json(res)).code).toBe(ERROR_CODES.INVALID_STATE);
      expect(await matchRow(db, m.id)).toMatchObject({ status: 'called', version: 1 });
    } finally {
      await cleanup();
    }
  });

  it('SCO-010 item 1 / RUL-014: a match whose best-of is not 3, 5 or 7 is refused with INVALID_STATE', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, { status: 'called', bestOf: 4 });
      const res = await send(w, m.id, walkoverBody());
      expect(res.status).toBe(409);
      expect((await json(res)).code).toBe(ERROR_CODES.INVALID_STATE);
      expect(await matchRow(db, m.id)).toMatchObject({ status: 'called', version: 1 });
    } finally {
      await cleanup();
    }
  });

  it.each(['walkover', 'retired', 'cancelled', 'completed'] as const)(
    'SCO-010 item 1 / RUL-014: a %s match is refused with INVALID_STATE and nothing changes',
    async (status) => {
      const { db, cleanup } = await createTestDatabase();
      try {
        const w = await world(db);
        const m = await addMatch(w, { status });
        const res = await send(w, m.id, walkoverBody({ winner: 'B' }));
        expect(res.status).toBe(409);
        expect((await json(res)).code).toBe(ERROR_CODES.INVALID_STATE);
        expect(await matchRow(db, m.id)).toMatchObject({ status, version: 1, winnerId: null });
        expect(await walkoverAudits(db, m.id)).toHaveLength(0);
      } finally {
        await cleanup();
      }
    },
  );

  it('SCO-010 item 4 / LIV-002 AC2: a playoff walkover with no table sends bracket, not standings, to every table', async () => {
    const { db, cleanup } = await createTestDatabase();
    let l1: Listener | undefined;
    let l2: Listener | undefined;
    try {
      const w = await world(db);
      const m = await addMatch(w, { status: 'scheduled', tableId: null, stage: 'playoff', divisionId: 'div-p' });
      l1 = await listen(db, 't1');
      l2 = await listen(db, 't2');
      expect((await send(w, m.id, walkoverBody())).status).toBe(200);
      await settle();
      expect(l1.notes).toEqual([{ kind: 'refresh', tournament: expect.any(String), what: 'bracket', table: 't1', seq: 1 }]);
      expect(l2.notes).toEqual([{ kind: 'refresh', tournament: expect.any(String), what: 'bracket', table: 't2', seq: 1 }]);
    } finally {
      l1?.release();
      l2?.release();
      await cleanup();
    }
  });

  it('TAB-003 AC2 / TAB-003 AC3: the next queued match is not called while its player is busy at another table', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      await db.update(tables).set({ status: 'in_play' }).where(eq(tables.id, 't2'));
      const busy = await newPlayer(db);
      await addMatch(w, { status: 'in_play', tableId: 't2', playerA: busy });
      const head = await addMatch(w, { status: 'called', queuePosition: 1 });
      const next = await addMatch(w, { status: 'scheduled', queuePosition: 2, playerA: busy });
      expect((await send(w, head.id, walkoverBody())).status).toBe(200);
      expect(await matchRow(db, next.id)).toMatchObject({ status: 'scheduled' });
      expect((await tableRow(db, 't1')).status).toBe('free');
    } finally {
      await cleanup();
    }
  });

  it('TAB-003 AC2 / ADM-005: the next queued match is called once, with exactly one match.call audit entry', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const head = await addMatch(w, { status: 'called', queuePosition: 1 });
      const next = await addMatch(w, { status: 'scheduled', queuePosition: 2 });
      expect((await send(w, head.id, walkoverBody())).status).toBe(200);
      expect(await matchRow(db, next.id)).toMatchObject({ status: 'called' });
      const calls = (await db.select().from(auditEntries).where(eq(auditEntries.matchId, next.id))).filter((e) => e.what === 'match.call');
      expect(calls).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC3 / TAB-003 AC1: a queue lock held by another transaction gives 503 SERVER_BUSY and nothing is written', async () => {
    const { db, cleanup } = await createTestDatabase();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    let acquired: () => void = () => undefined;
    const isAcquired = new Promise<void>((r) => (acquired = r));
    let holder: Promise<void> | undefined;
    try {
      const w = await world(db);
      const m = await addMatch(w, { status: 'called' });
      holder = db.transaction(async (tx: DbTransaction) => {
        await lockTableQueues(tx, w.tournamentId);
        acquired();
        await gate;
      });
      await isAcquired;
      const res = await send(w, m.id, walkoverBody());
      expect(res.status).toBe(503);
      expect((await json(res)).code).toBe(ERROR_CODES.SERVER_BUSY);
      expect(res.headers.get('Retry-After')).toBe('1');
      expect(await matchRow(db, m.id)).toMatchObject({ status: 'called', version: 1 });
      expect(await walkoverAudits(db, m.id)).toHaveLength(0);
    } finally {
      release();
      await holder?.catch(() => undefined);
      await cleanup();
    }
  });

  it('SCO-010 item 1 / TAB-003 AC2: two core calls in one transaction, for two matches on one table, both written and audited, the second version read inside the transaction', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const first = await addMatch(w, { status: 'called', queuePosition: 1 });
      const second = await addMatch(w, { status: 'scheduled', queuePosition: 2 });
      await db.transaction(async (tx: DbTransaction) => {
        await lockTableQueues(tx, w.tournamentId);
        await recordWalkoverInTx(tx, first.id, { version: 1, winner: 'A', actor: 'test-actor' });
        // The refill of the first call may have called the second match (raising its version): read it just before.
        const [row] = await tx.select().from(matches).where(eq(matches.id, second.id));
        await recordWalkoverInTx(tx, second.id, { version: row.version, winner: 'B', actor: 'test-actor' });
      });
      expect(await matchRow(db, first.id)).toMatchObject({ status: 'walkover', winnerId: first.a });
      expect(await matchRow(db, second.id)).toMatchObject({ status: 'walkover', winnerId: second.b });
      expect(await walkoverAudits(db, first.id)).toHaveLength(1);
      expect(await walkoverAudits(db, second.id)).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });
});
