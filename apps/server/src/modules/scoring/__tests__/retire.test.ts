import { theTournamentId } from '../../../lib/test-tournament.js';
import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { createApp } from '../../../app.js';
import { createTestDatabase } from '../../../lib/test-db.js';
import { auditEntries } from '../../audit/schema.js';
import { updateTournamentDetails, hashPin } from '../../tournament/service.js';
import { tournaments } from '../../tournament/schema.js';
import { divisions } from '../../divisions/schema.js';
import { groupMemberships, groups } from '../../divisions/group-schema.js';
import { players } from '../../registration/schema.js';
import { tables } from '../../tables/schema.js';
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
  groupId?: string | null;
  bestOf?: number;
  /** Finished and CONFIRMED sets, in order. */
  confirmed?: [number, number][];
  /** The set in play and its live points. */
  currentSet?: number;
  points?: [number, number];
  status?: 'in_play' | 'scheduled';
  queuePosition?: number | null;
}

async function addMatch(w: World, o: MatchOpts = {}): Promise<{ id: string; a: string; b: string }> {
  const a = await newPlayer(w.db);
  const b = await newPlayer(w.db);
  const id = randomUUID();
  const status = o.status ?? 'in_play';
  const inPlay = status === 'in_play';
  await w.db.insert(matches).values({
    id,
    divisionId: 'div-a',
    round: 1,
    stage: 'group',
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
    const currentSet = o.currentSet ?? confirmed.length + 1;
    const points = o.points ?? [0, 0];
    await w.db.insert(games).values({ id: randomUUID(), matchId: id, index: currentSet, startedAt: when });
    await w.db.insert(liveMatchStates).values({
      matchId: id,
      currentSet,
      pointsA: points[0],
      pointsB: points[1],
      firstServer: 'A',
      lastTapSeq: 30,
    });
  }
  return { id, a, b };
}

async function addGroup(w: World): Promise<string> {
  const id = randomUUID();
  await w.db.insert(groups).values({ id, divisionId: 'div-a', name: 'A', locked: true });
  return id;
}

function send(w: World, id: string, path: string, body: unknown, requestId: string = randomUUID()): Promise<Response> {
  return Promise.resolve(
    w.app.request(`/api/referee/matches/${id}/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie: w.cookie, 'x-request-id': requestId },
      body: JSON.stringify(body),
    }),
  );
}

const retireBody = (over: Record<string, unknown> = {}) => ({ version: 1, seq: 31, deviceId: 'device-1', retiringSide: 'A', ...over });

const matchRow = async (db: TestDb, id: string) => (await db.select().from(matches).where(eq(matches.id, id)))[0];
const liveRows = (db: TestDb, id: string) => db.select().from(liveMatchStates).where(eq(liveMatchStates.matchId, id));
const gameRows = (db: TestDb, id: string) => db.select().from(games).where(eq(games.matchId, id));
const retireAudits = async (db: TestDb, id: string) =>
  (await db.select().from(auditEntries).where(eq(auditEntries.matchId, id))).filter((e) => e.what === 'match.retire');

/** Two confirmed sets to 11-7 and 11-9 for A is not needed: a retirement keeps whatever was played. */
const MID = { confirmed: [[11, 7]] as [number, number][], currentSet: 2, points: [4, 6] as [number, number] };

describe('SCO-010 AC2 / RUL-014 AC2: recording a retirement mid-match', () => {
  it('SCO-010 AC2 & RUL-014 AC2: the retiring side loses, the sets and points played are kept, the match is retired with the opponent as winner', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, MID);
      const res = await send(w, m.id, 'retire', retireBody());
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(text).not.toContain('Martin Tóth');
      expect(text).not.toContain('device-1');
      // The unfinished set of the one who led (B, 4:6) counts, as retirementResult keeps it.
      expect(JSON.parse(text)).toEqual({
        retire: { seq: 31, version: 2, status: 'retired', winner: 'B', sets: [1, 1] },
      });
      expect(await matchRow(db, m.id)).toMatchObject({ status: 'retired', winnerId: m.b, version: 2, lockDeviceId: null, lockExpiry: null });
      expect(await liveRows(db, m.id)).toHaveLength(0);
      const kept = (await gameRows(db, m.id)).sort((x, y) => x.index - y.index);
      expect(kept.map((g) => [g.index, g.pointsA, g.pointsB])).toEqual([
        [1, 11, 7],
        [2, 4, 6],
      ]);
      // The stored sets keep the start stamps they had (game 1 is the match's start).
      expect(kept[0].startedAt?.toISOString()).toBe('2026-12-29T10:00:00.000Z');
      expect(kept[0].endedAt).not.toBeNull();
      expect(kept[1].endedAt).toBeNull();
    } finally {
      await cleanup();
    }
  });

  it('RUL-014 AC2: a retirement with no points in the set in play keeps only the finished sets', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, { confirmed: [[11, 7]], currentSet: 2, points: [0, 0] });
      const res = await send(w, m.id, 'retire', retireBody({ retiringSide: 'B' }));
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ retire: { winner: 'A', sets: [1, 0] } });
      expect((await gameRows(db, m.id)).map((g) => g.index)).toEqual([1]);
    } finally {
      await cleanup();
    }
  });

  it('SCO-010 AC2: a match that is not in play cannot be retired (409 INVALID_STATE), nothing is written', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, { status: 'scheduled', tableId: null });
      const res = await send(w, m.id, 'retire', retireBody());
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: 'INVALID_STATE' });
      expect((await matchRow(db, m.id)).status).toBe('scheduled');
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC1: an invalid side gets 400 and nothing changes', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, MID);
      const res = await send(w, m.id, 'retire', retireBody({ retiringSide: 'C' }));
      expect(res.status).toBe(400);
      expect((await matchRow(db, m.id)).status).toBe('in_play');
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC1: an unknown match gets 404', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const res = await send(w, randomUUID(), 'retire', retireBody());
      expect(res.status).toBe(404);
    } finally {
      await cleanup();
    }
  });
});

describe('SCO-010 AC2 / RUL-007 AC3: the retirement ends the match for the table and the standings', () => {
  it('RUL-007 AC3: in the public standings the retiree has a played loss, the opponent a played win', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const group = await addGroup(w);
      const m = await addMatch(w, { ...MID, groupId: group });
      await db.insert(groupMemberships).values([
        { id: randomUUID(), groupId: group, playerId: m.a, position: 1 },
        { id: randomUUID(), groupId: group, playerId: m.b, position: 2 },
      ]);
      expect((await send(w, m.id, 'retire', retireBody())).status).toBe(200);
      const standings = (await (await w.app.request('/api/public/standings')).json()) as {
        divisions: { id: string; groups: { standings: { playerId: string; won: number; lost: number; played: number }[] }[] }[];
      };
      const rows = standings.divisions.find((d) => d.id === 'div-a')!.groups[0].standings;
      expect(rows.find((r) => r.playerId === m.a)).toMatchObject({ won: 0, lost: 1, played: 1 });
      expect(rows.find((r) => r.playerId === m.b)).toMatchObject({ won: 1, lost: 0, played: 1 });
    } finally {
      await cleanup();
    }
  });

  it('SCO-010 AC2 & TAB-003 AC2: the retired match leaves its table and the next queued match on it is called', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, MID);
      const next = await addMatch(w, { tableId: 't1', status: 'scheduled', queuePosition: 0 });
      expect((await send(w, m.id, 'retire', retireBody())).status).toBe(200);
      expect((await matchRow(db, next.id)).status).toBe('called');
    } finally {
      await cleanup();
    }
  });

  it('SCO-010 AC2 & LIV-007 AC2: the table gets its match and standings refresh events after the retirement', async () => {
    const { db, cleanup } = await createTestDatabase();
    const client = await db.$client.connect();
    const notes: Record<string, unknown>[] = [];
    client.on('notification', (n) => notes.push(JSON.parse(n.payload ?? '{}')));
    try {
      const w = await world(db);
      const m = await addMatch(w, MID);
      await client.query('LISTEN table_t1');
      expect((await send(w, m.id, 'retire', retireBody())).status).toBe(200);
      const deadline = Date.now() + 5000;
      while (notes.length < 3 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
      expect(notes).toEqual([
        { kind: 'refresh', tournament: expect.any(String), what: 'table', table: 't1', seq: 1 },
        { kind: 'refresh', tournament: expect.any(String), what: 'match', table: 't1', seq: 2 },
        { kind: 'refresh', tournament: expect.any(String), what: 'standings', table: 't1', seq: 3 },
      ]);
    } finally {
      client.release();
      await cleanup();
    }
  });
});

describe('PLT-001 AC2-AC4 / SCO-010 AC4: the retirement is idempotent, guarded and audited', () => {
  it('SCO-010 AC4 & PLT-001 AC4: one audit entry match.retire with the winner and before/after', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, MID);
      expect((await send(w, m.id, 'retire', retireBody())).status).toBe(200);
      const audits = await retireAudits(db, m.id);
      expect(audits).toHaveLength(1);
      expect(audits[0]).toMatchObject({
        matchId: m.id,
        playerId: m.b,
        after: { winner: 'B', sets: [1, 1], status: 'retired' },
      });
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC3: a stale version gets 409 STALE_VERSION with the current state and nothing changes', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, MID);
      const res = await send(w, m.id, 'retire', retireBody({ version: 9 }));
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: 'STALE_VERSION', match: { id: m.id, version: 1 } });
      expect((await matchRow(db, m.id)).status).toBe('in_play');
      expect(await liveRows(db, m.id)).toHaveLength(1);
      expect(await retireAudits(db, m.id)).toHaveLength(0);
    } finally {
      await cleanup();
    }
  });

  it('SCO-004 AC1 / PLT-001 AC3: another device gets 409 MATCH_LOCKED and nothing changes', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, MID);
      const res = await send(w, m.id, 'retire', retireBody({ deviceId: 'device-2' }));
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: 'MATCH_LOCKED' });
      expect((await matchRow(db, m.id)).status).toBe('in_play');
    } finally {
      await cleanup();
    }
  });

  it('LIV-007 AC2: a wrong sequence number gets 409 CONFLICT and nothing changes', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, MID);
      const res = await send(w, m.id, 'retire', retireBody({ seq: 5 }));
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
      const m = await addMatch(w, MID);
      const requestId = randomUUID();
      const first = await send(w, m.id, 'retire', retireBody(), requestId);
      const firstText = await first.text();
      const second = await send(w, m.id, 'retire', retireBody(), requestId);
      expect(second.status).toBe(200);
      expect(await second.text()).toBe(firstText);
      expect(await retireAudits(db, m.id)).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC3 & SCO-010 AC2: a new request on a retired match is refused with 409 INVALID_STATE, not a 500', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, MID);
      expect((await send(w, m.id, 'retire', retireBody())).status).toBe(200);
      const res = await send(w, m.id, 'retire', retireBody({ version: 2, seq: 31 }));
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: 'INVALID_STATE' });
      expect(await retireAudits(db, m.id)).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });
});
