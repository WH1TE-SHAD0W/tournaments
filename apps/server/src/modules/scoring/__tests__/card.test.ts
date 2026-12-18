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


const matchRow = async (db: TestDb, id: string) => (await db.select().from(matches).where(eq(matches.id, id)))[0];
const liveRows = (db: TestDb, id: string) => db.select().from(liveMatchStates).where(eq(liveMatchStates.matchId, id));
const gameRows = (db: TestDb, id: string) => db.select().from(games).where(eq(games.matchId, id));

const cardBody = (over: Record<string, unknown> = {}) => ({ version: 1, seq: 31, deviceId: 'device-1', player: 'A', color: 'yellow', ...over });
const audits = async (db: TestDb, id: string) =>
  (await db.select().from(auditEntries).where(eq(auditEntries.matchId, id))).filter((e) => e.what.startsWith('card.') || e.what === 'match.red_card');
const cardCols = async (db: TestDb, id: string) => {
  const r = await matchRow(db, id);
  return { yA: r.yellowCardA, yB: r.yellowCardB, rA: r.redCardA, rB: r.redCardB };
};

/** A match in its second set: A won the first 11-7, the live score is 4:6. */
const MID: MatchOpts = { confirmed: [[11, 7]], points: [4, 6] };

describe('SCO-016: yellow and red cards', () => {
  it('SCO-016 AC1 & AC2: a yellow card is only recorded: no point, set, version or status changes, and the reply carries the cards', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, MID);
      const res = await send(w, m.id, 'card', cardBody());
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        card: { seq: 31, version: 1, status: 'in_play', cards: { A: { yellow: true, red: false }, B: { yellow: false, red: false } } },
      });
      expect(await cardCols(db, m.id)).toEqual({ yA: true, yB: false, rA: false, rB: false });
      const row = await matchRow(db, m.id);
      expect(row).toMatchObject({ status: 'in_play', version: 1 });
      expect((await liveRows(db, m.id))[0]).toMatchObject({ pointsA: 4, pointsB: 6, currentSet: 2, lastTapSeq: 31 });
      expect(await gameRows(db, m.id)).toHaveLength(2);
    } finally {
      await cleanup();
    }
  });

  it('SCO-016 AC5: a second yellow card for the same player is 409 INVALID_STATE; the other player can still get one', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, MID);
      expect((await send(w, m.id, 'card', cardBody())).status).toBe(200);
      const again = await send(w, m.id, 'card', cardBody({ seq: 32 }));
      expect(again.status).toBe(409);
      expect(await again.json()).toMatchObject({ code: 'INVALID_STATE' });
      expect((await send(w, m.id, 'card', cardBody({ seq: 32, player: 'B' }))).status).toBe(200);
      expect(await cardCols(db, m.id)).toEqual({ yA: true, yB: true, rA: false, rB: false });
    } finally {
      await cleanup();
    }
  });

  it('SCO-016 AC4: a given yellow card can be taken back; taking back one not given is 409 INVALID_STATE', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, MID);
      const none = await send(w, m.id, 'card/remove', { version: 1, seq: 31, deviceId: 'device-1', player: 'A' });
      expect(none.status).toBe(409);
      expect((await send(w, m.id, 'card', cardBody())).status).toBe(200);
      const res = await send(w, m.id, 'card/remove', { version: 1, seq: 32, deviceId: 'device-1', player: 'A' });
      expect(res.status).toBe(200);
      expect(await cardCols(db, m.id)).toEqual({ yA: false, yB: false, rA: false, rB: false });
    } finally {
      await cleanup();
    }
  });

  it('SCO-016 AC5 & SCO-003: a card from a device that does not hold the lock, or on a match not in play, is refused and changes nothing', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, MID);
      const locked = await send(w, m.id, 'card', cardBody({ deviceId: 'device-2' }));
      expect(locked.status).toBe(409);
      expect(await locked.json()).toMatchObject({ code: 'MATCH_LOCKED' });
      const waiting = await addMatch(w, { status: 'scheduled', tableId: 't2' });
      const notInPlay = await send(w, waiting.id, 'card', cardBody({ color: 'red' }));
      expect(notInPlay.status).toBe(409);
      expect(await notInPlay.json()).toMatchObject({ code: 'INVALID_STATE' });
      expect(await cardCols(db, m.id)).toEqual({ yA: false, yB: false, rA: false, rB: false });
      expect(await cardCols(db, waiting.id)).toEqual({ yA: false, yB: false, rA: false, rB: false });
      expect((await send(w, m.id, 'card', cardBody({ color: 'blue' }))).status).toBe(400);
    } finally {
      await cleanup();
    }
  });

  it('SCO-016 AC3 & RUL-014 AC4: a red card ends the match: the opponent wins with the sets needed and no points, status walkover, version raised', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      // A leads, but A's red card gives the match to B: the sets played do not count.
      const m = await addMatch(w, MID);
      const res = await send(w, m.id, 'card', cardBody({ color: 'red' }));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        card: { seq: 31, version: 2, status: 'walkover', winner: 'B', sets: [0, 2], cards: { A: { yellow: false, red: true }, B: { yellow: false, red: false } } },
      });
      expect(await matchRow(db, m.id)).toMatchObject({ status: 'walkover', winnerId: m.b, version: 2, redCardA: true, lockDeviceId: null });
      expect(await gameRows(db, m.id)).toHaveLength(0);
      expect(await liveRows(db, m.id)).toHaveLength(0);
      // The match is over: no further card is accepted.
      expect((await send(w, m.id, 'card', cardBody({ version: 2, seq: 32, player: 'B', color: 'red' }))).status).toBe(409);
    } finally {
      await cleanup();
    }
  });

  it('SCO-016 AC3 & RUL-007 AC3: after a red card the standings count a walkover win for the opponent', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const group = await addGroup(w);
      const m = await addMatch(w, { ...MID, groupId: group });
      await db.insert(groupMemberships).values([
        { id: randomUUID(), groupId: group, playerId: m.a, position: 1 },
        { id: randomUUID(), groupId: group, playerId: m.b, position: 2 },
      ]);
      expect((await send(w, m.id, 'card', cardBody({ color: 'red' }))).status).toBe(200);
      const standings = (await (await w.app.request('/api/public/standings')).json()) as {
        divisions: { id: string; groups: { standings: { playerId: string; won: number; lost: number }[] }[] }[];
      };
      const rows = standings.divisions.find((d) => d.id === 'div-a')!.groups[0].standings;
      expect(rows.find((r) => r.playerId === m.a)).toMatchObject({ won: 0, lost: 1 });
      expect(rows.find((r) => r.playerId === m.b)).toMatchObject({ won: 1, lost: 0 });
    } finally {
      await cleanup();
    }
  });

  it('SCO-016 AC3 & TAB-003 AC2: after a red card the table is freed and the next queued match is called', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, MID);
      const next = await addMatch(w, { tableId: 't1', status: 'scheduled', queuePosition: 0 });
      expect((await send(w, m.id, 'card', cardBody({ color: 'red' }))).status).toBe(200);
      expect((await matchRow(db, next.id)).status).toBe('called');
    } finally {
      await cleanup();
    }
  });

  it('SCO-016 AC6: giving, taking back and a red-card result each write an audit entry with the side and colour and no names', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, MID);
      await send(w, m.id, 'card', cardBody());
      await send(w, m.id, 'card/remove', { version: 1, seq: 32, deviceId: 'device-1', player: 'A' });
      await send(w, m.id, 'card', cardBody({ seq: 33, player: 'B', color: 'red' }));
      const entries = await audits(db, m.id);
      expect(entries.map((e) => e.what)).toEqual(['card.give', 'card.remove', 'card.give', 'match.red_card']);
      expect(entries[0].after).toEqual({ player: 'A', color: 'yellow' });
      expect(entries[2].after).toEqual({ player: 'B', color: 'red' });
      expect(entries[3].after).toMatchObject({ status: 'walkover', winner: 'A', redCard: 'B' });
      expect(JSON.stringify(entries.map((e) => [e.before, e.after]))).not.toMatch(/Jozef|Mária|Peter|Lucia/);
    } finally {
      await cleanup();
    }
  });

  it('SCO-016 AC7: a yellow card sends the table a match refresh, so public screens reload the cards', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, MID);
      const listener = await db.$client.connect();
      await listener.query('LISTEN table_t1');
      const notes: Record<string, unknown>[] = [];
      listener.on('notification', (n) => notes.push(JSON.parse(n.payload ?? '{}')));
      try {
        await send(w, m.id, 'card', cardBody());
        await new Promise((r) => setTimeout(r, 200));
        expect(notes).toEqual([expect.objectContaining({ kind: 'refresh', what: 'match' })]);
      } finally {
        listener.release();
      }
    } finally {
      await cleanup();
    }
  });

  it('SCO-016 AC8: Undo takes back points only; a given yellow card stays', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, MID);
      expect((await send(w, m.id, 'tap', { version: 1, seq: 31, deviceId: 'device-1', player: 'A' })).status).toBe(200);
      expect((await send(w, m.id, 'card', cardBody({ seq: 32 }))).status).toBe(200);
      expect((await send(w, m.id, 'undo', { version: 1, seq: 33, deviceId: 'device-1' })).status).toBe(200);
      expect(await cardCols(db, m.id)).toMatchObject({ yA: true });
      expect((await liveRows(db, m.id))[0]).toMatchObject({ pointsA: 4 });
    } finally {
      await cleanup();
    }
  });

  it('SCO-016 AC7 & SCO-009 AC6: the public table snapshots carry the cards and the used timeouts by side, and nothing else about the players', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addMatch(w, MID);
      expect((await send(w, m.id, 'card', cardBody({ player: 'B' }))).status).toBe(200);
      expect((await send(w, m.id, 'timeout/start', { version: 1, seq: 32, deviceId: 'device-1', player: 'A' })).status).toBe(200);
      const one = (await (await w.app.request('/api/public/tables/t1')).json()) as { current: Record<string, unknown> };
      const all = (await (await w.app.request('/api/public/tables')).json()) as { tables: { id: string; current: Record<string, unknown> | null }[] };
      for (const current of [one.current, all.tables.find((t) => t.id === 't1')!.current!]) {
        expect(current.cards).toEqual({ A: { yellow: false, red: false }, B: { yellow: true, red: false } });
        expect(current.timeoutUsed).toEqual({ A: true, B: false });
      }
      const text = JSON.stringify(one);
      expect(text).not.toMatch(/"(age|sex|email|phone)"/);
    } finally {
      await cleanup();
    }
  });
});
