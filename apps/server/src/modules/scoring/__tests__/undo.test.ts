import { theTournamentId } from '../../../lib/test-tournament.js';
import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { updateTournamentDetails, hashPin } from '../../tournament/service.js';
import { divisions } from '../../divisions/schema.js';
import { players } from '../../registration/schema.js';
import { tables } from '../../tables/schema.js';
import { tournaments } from '../../tournament/schema.js';
import { auditEntries } from '../../audit/schema.js';
import { games, matches } from '../schema.js';
import { getPublicMatches } from '../../public/matches.js';
import { matchesQuerySchema } from '../../public/queries.js';
import { auditEntries as audit } from '../../audit/schema.js';
import { liveMatchStates } from '../live-schema.js';

/** The reply bodies this file reads: a conflict (code, match), an applied undo, a confirmed set. */
interface Reply {
  code?: string;
  match?: { version: number };
  undo?: { seq: number; version: number; points: [number, number]; sets: [number, number]; reopened: boolean; setFinished: boolean; server: string; currentSet: number };
  confirm?: { version: number; matchWon: boolean };
}

async function reply(res: Response): Promise<Reply> {
  return (await res.json()) as Reply;
}

type TestDb = Awaited<ReturnType<typeof createTestDatabase>>['db'];
type App = ReturnType<typeof createApp>;

interface Fx {
  app: App;
  cookie: string;
  id: string;
  db: TestDb;
}

/** A best-of-3 match in play on table t1, held by device-1, version 1, set 1 open at 0:0 (through createApp). */
async function setup(db: TestDb, over: Partial<typeof matches.$inferInsert> = {}, liveOver: Partial<typeof liveMatchStates.$inferInsert> = {}): Promise<Fx> {
  await updateTournamentDetails(db, { refereePinHash: await hashPin('1234'), pinVersion: 1 }, 'admin@tournaments.sk');
  const app = createApp({ db });
  const signin = await app.request('/api/referee/signin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: '1234' }),
  });
  const cookie = signin.headers.get('set-cookie')!.split(';')[0];
  const [t] = await db.select().from(tournaments).limit(1);
  await db.insert(divisions).values({ id: 'div-a', tournamentId: t.id, name: 'Muži', stage: 'group_stage' });
  await db.insert(tables).values({ id: 't1', tournamentId: t.id, label: '1', status: 'in_play' });
  const ps = await db.insert(players).values(
    ['Jozef Horváth', 'Mária Kováčová'].map((name, i) => ({ tournamentId: theTournamentId, name, age: 20, sex: 'M', email: `p${i}@example.test`, personalTokenHash: `test-hash-not-real-${i}` })),
  ).returning();
  const id = randomUUID();
  await db.insert(matches).values({
    id, divisionId: 'div-a', round: 1, playerAId: ps[0].id, playerBId: ps[1].id, tableId: 't1', status: 'in_play',
    bestOf: 3, refereeName: 'Dušan', lockDeviceId: 'device-1', lockExpiry: new Date(Date.now() + 60_000), ...over,
  });
  await db.insert(liveMatchStates).values({ matchId: id, currentSet: 1, firstServer: 'A', ...liveOver });
  await db.insert(games).values({ id: randomUUID(), matchId: id, index: 1, startedAt: new Date() });
  return { app, cookie, id, db };
}

function send(f: Fx, path: string, payload: Record<string, unknown>, requestId: string = randomUUID()): Promise<Response> {
  return Promise.resolve(
    f.app.request(`/api/referee/matches/${f.id}/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie: f.cookie, 'x-request-id': requestId },
      body: JSON.stringify(payload),
    }),
  );
}

const tap = (f: Fx, seq: number, player: 'A' | 'B', over: Record<string, unknown> = {}, rid?: string) =>
  send(f, 'tap', { version: 1, seq, player, deviceId: 'device-1', ...over }, rid);
const undo = (f: Fx, seq: number, over: Record<string, unknown> = {}, rid?: string) =>
  send(f, 'undo', { version: 1, seq, deviceId: 'device-1', ...over }, rid);

/** Taps `n` points for `player` from `seq` on, each one must be accepted; returns the next seq. */
async function points(f: Fx, version: number, seq: number, player: 'A' | 'B', n: number): Promise<number> {
  for (let i = 0; i < n; i++) {
    const res = await tap(f, seq, player, { version });
    expect(res.status).toBe(200);
    seq++;
  }
  return seq;
}

async function live(f: Fx) {
  return (await f.db.select().from(liveMatchStates).where(eq(liveMatchStates.matchId, f.id)))[0];
}

async function matchRow(f: Fx) {
  return (await f.db.select().from(matches).where(eq(matches.id, f.id)))[0];
}

async function gameRows(f: Fx) {
  return f.db.select().from(games).where(eq(games.matchId, f.id)).orderBy(games.index);
}

/** Plays set 1 (11:0 for A) and confirms it; returns the next seq and the version after the confirm (2). */
async function playAndConfirmFirstSet(f: Fx): Promise<{ seq: number; version: number }> {
  const seq = await points(f, 1, 1, 'A', 11);
  const res = await send(f, 'confirm-set', { version: 1, seq, deviceId: 'device-1' });
  expect(res.status).toBe(200);
  return { seq: seq + 1, version: (await reply(res)).confirm?.version ?? 0 };
}

describe('SCO-008 AC1 & RUL-003 AC1: undo of a point', () => {
  it('SCO-008 AC1 & LIV-001 AC1: an undo takes the last point back, keeps the version, and sends the score event with the next table seq', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const listener = await db.$client.connect();
      await listener.query('LISTEN table_t1');
      const notes: { seq?: number }[] = [];
      listener.on('notification', (n) => notes.push(JSON.parse(n.payload ?? '{}')));
      expect((await tap(f, 1, 'A')).status).toBe(200);
      expect((await tap(f, 2, 'B')).status).toBe(200);
      const res = await undo(f, 3);
      expect(res.status).toBe(200);
      const body = (await reply(res)).undo;
      expect(body).toMatchObject({ seq: 3, version: 1, points: [1, 0], reopened: false });
      expect(await live(f)).toMatchObject({ pointsA: 1, pointsB: 0, lastTapSeq: 3 });
      expect((await matchRow(f)).version).toBe(1);
      await new Promise((r) => setTimeout(r, 0));
      await waitFor(() => notes.length >= 3);
      expect(notes.map((n) => n.seq)).toEqual([notes[0].seq, (notes[0].seq ?? 0) + 1, (notes[0].seq ?? 0) + 2]);
      listener.release();
    } finally {
      await cleanup();
    }
  });

  it('SCO-008 AC2: every undo writes one audit entry with the match id', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      await tap(f, 1, 'A');
      expect((await undo(f, 2)).status).toBe(200);
      const entries = (await db.select().from(auditEntries)).filter((a) => a.what === 'undo');
      expect(entries).toHaveLength(1);
      expect(entries[0].matchId).toBe(f.id);
      expect(entries[0].who).toMatch(/^referee: Dušan \(device-1\)$/);
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC2: the same request id twice changes the state once and answers the first reply', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      await tap(f, 1, 'A');
      await tap(f, 2, 'B');
      const first = await undo(f, 3, {}, 'rid-undo-once');
      const firstBody = await first.json();
      const second = await undo(f, 3, {}, 'rid-undo-once');
      expect(second.status).toBe(first.status);
      expect(await reply(second)).toEqual(firstBody);
      expect(await live(f)).toMatchObject({ pointsA: 1, pointsB: 0, lastTapSeq: 3 });
      expect((await db.select().from(auditEntries)).filter((a) => a.what === 'undo')).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC3: a stale version is refused with 409 STALE_VERSION and the current state, and nothing changes', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      await tap(f, 1, 'A');
      const res = await undo(f, 2, { version: 2 });
      expect(res.status).toBe(409);
      const body = await reply(res);
      expect(body.code).toBe('STALE_VERSION');
      expect(body.match?.version).toBe(1);
      expect(await live(f)).toMatchObject({ pointsA: 1 });
    } finally {
      await cleanup();
    }
  });

  it('SCO-004 AC1: another device does not hold the lock, so it is refused with MATCH_LOCKED', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      await tap(f, 1, 'A');
      const res = await undo(f, 2, { deviceId: 'device-2' });
      expect(res.status).toBe(409);
      expect((await reply(res)).code).toBe('MATCH_LOCKED');
      expect(await live(f)).toMatchObject({ pointsA: 1 });
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC2 & LIV-003: two undos at once with the same seq: exactly one applies, the other is refused with CONFLICT', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      await tap(f, 1, 'A');
      await tap(f, 2, 'B');
      const [a, b] = await Promise.all([undo(f, 3, {}, 'rid-a'), undo(f, 3, {}, 'rid-b')]);
      expect([a.status, b.status].sort()).toEqual([200, 409]);
      const loser = a.status === 409 ? a : b;
      expect((await reply(loser)).code).toBe('CONFLICT');
      expect(await live(f)).toMatchObject({ pointsA: 1, pointsB: 0, lastTapSeq: 3 });
    } finally {
      await cleanup();
    }
  });

  it('LIV-003 AC1 & SCO-008: undo racing a tap with the same seq: exactly one wins', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      await tap(f, 1, 'A');
      const [t, u] = await Promise.all([tap(f, 2, 'B'), undo(f, 2)]);
      expect([t.status, u.status].sort()).toEqual([200, 409]);
      const row = await live(f);
      if (t.status === 200) expect([row.pointsA, row.pointsB]).toEqual([1, 1]);
      else expect([row.pointsA, row.pointsB]).toEqual([0, 0]);
    } finally {
      await cleanup();
    }
  });

  it('RUL-003 AC1 & RUL-002 AC4: tap then undo leaves the live state as if the tap never happened (score, serve, timeout)', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const timeoutEnd = new Date(Date.now() + 60_000);
      const f = await setup(db, {}, { timeoutEnd });
      const before = await live(f);
      expect((await tap(f, 1, 'A')).status).toBe(200);
      const res = await undo(f, 2);
      expect(res.status).toBe(200);
      expect((await reply(res)).undo).toMatchObject({ points: [0, 0], sets: [0, 0], server: 'A', currentSet: 1 });
      const after = await live(f);
      expect([after.pointsA, after.pointsB, after.currentSet]).toEqual([before.pointsA, before.pointsB, before.currentSet]);
      expect(after.timeoutEnd?.toISOString()).toBe(timeoutEnd.toISOString());
      expect(after.undoHistory).toEqual({ pointHistory: [], setPointHistory: [] });
    } finally {
      await cleanup();
    }
  });

  it('RUL-003 AC3 & PLT-001 AC1: at 0-0 of the first set nothing is undone: 409 NOTHING_TO_UNDO; an order that is not known is 409 ORDER_UNKNOWN', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const res = await undo(f, 1);
      expect(res.status).toBe(409);
      expect((await reply(res)).code).toBe('NOTHING_TO_UNDO');
      expect(await live(f)).toMatchObject({ pointsA: 0, pointsB: 0, lastTapSeq: 0 });
    } finally {
      await cleanup();
    }
    const other = await createTestDatabase();
    try {
      const f = await setup(other.db, {}, { pointsA: 5, pointsB: 4 });
      const res = await undo(f, 1);
      expect(res.status).toBe(409);
      expect((await reply(res)).code).toBe('ORDER_UNKNOWN');
      expect(await live(f)).toMatchObject({ pointsA: 5, pointsB: 4, lastTapSeq: 0 });
    } finally {
      await other.cleanup();
    }
  });

  it('SCO-008 AC1: a finished match is refused with INVALID_STATE', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db, { status: 'completed' }, { pointsA: 1, pointsB: 0 });
      const res = await undo(f, 1);
      expect(res.status).toBe(409);
      expect((await reply(res)).code).toBe('INVALID_STATE');
    } finally {
      await cleanup();
    }
  });
});

describe('SCO-008 AC1 & RUL-003 AC2: undo across sets and after the deciding set', () => {
  it('RUL-003 AC2 & SCO-008 item 1: undo at 0-0 after a confirmed set reopens it, opens its game row again, removes the next set row and raises the version', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const { seq, version } = await playAndConfirmFirstSet(f);
      expect(version).toBe(2);
      const res = await undo(f, seq, { version });
      expect(res.status).toBe(200);
      expect((await reply(res)).undo).toMatchObject({ reopened: true, version: 3, points: [11, 0], sets: [0, 0] });
      const rows = await gameRows(f);
      expect(rows.map((r) => [r.index, r.endedAt === null, r.pointsA, r.pointsB])).toEqual([[1, true, 0, 0]]);
      expect(await live(f)).toMatchObject({ currentSet: 1, pointsA: 11, pointsB: 0 });
      // The next undo takes the last point of the reopened set, not a guessed one (its order was kept).
      const again = await undo(f, seq + 1, { version: 3 });
      expect((await reply(again)).undo).toMatchObject({ reopened: false, version: 3, points: [10, 0] });
    } finally {
      await cleanup();
    }
  });

  it('SCO-008 item 1: undo after the deciding set was confirmed, while the match is not finished, reopens it at its final score', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      let seq = 1;
      // Set 1: A 11:0. Set 2: B 11:0. Set 3 (deciding): alternating to 5:5, then A to 11:5.
      let version = 1;
      seq = await points(f, version, seq, 'A', 11);
      expect((await send(f, 'confirm-set', { version, seq, deviceId: 'device-1' })).status).toBe(200);
      seq++; version++;
      seq = await points(f, version, seq, 'B', 11);
      expect((await send(f, 'confirm-set', { version, seq, deviceId: 'device-1' })).status).toBe(200);
      seq++; version++;
      for (let i = 0; i < 5; i++) {
        seq = await points(f, version, seq, 'A', 1);
        seq = await points(f, version, seq, 'B', 1);
      }
      seq = await points(f, version, seq, 'A', 6);
      const won = await send(f, 'confirm-set', { version, seq, deviceId: 'device-1' });
      expect((await reply(won)).confirm).toMatchObject({ matchWon: true });
      seq++; version++;
      expect(version).toBe(4);

      const res = await undo(f, seq, { version });
      expect(res.status).toBe(200);
      expect((await reply(res)).undo).toMatchObject({ reopened: true, version: 5, points: [11, 5], sets: [1, 1], setFinished: true });
      expect((await gameRows(f)).map((r) => r.endedAt === null)).toEqual([false, false, true]);
      expect((await matchRow(f)).status).toBe('in_play');

      // The point order of the deciding set came back: its last point was A's, so the next undo gives 10:5.
      const next = await undo(f, seq + 1, { version: 5 });
      expect((await reply(next)).undo).toMatchObject({ reopened: false, version: 5, points: [10, 5] });
    } finally {
      await cleanup();
    }
  });

  it('RUL-003 AC1: undo twice in a row takes back two points, and a third undo at 0-0 of the first set is refused', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      await tap(f, 1, 'A');
      await tap(f, 2, 'A');
      expect((await undo(f, 3)).status).toBe(200);
      expect((await undo(f, 4)).status).toBe(200);
      expect(await live(f)).toMatchObject({ pointsA: 0, pointsB: 0, lastTapSeq: 4 });
      const third = await undo(f, 5);
      expect(third.status).toBe(409);
      expect((await reply(third)).code).toBe('NOTHING_TO_UNDO');
    } finally {
      await cleanup();
    }
  });
});

/** Plays set 1 (A 11:0), set 2 (B 11:0) and the deciding set to 11:5 (alternating to 5:5, then A) and confirms it. */
async function playToWonMatch(f: Fx): Promise<{ seq: number; version: number }> {
  let seq = 1;
  let version = 1;
  for (const who of ['A', 'B'] as const) {
    seq = await points(f, version, seq, who, 11);
    expect((await send(f, 'confirm-set', { version, seq, deviceId: 'device-1' })).status).toBe(200);
    seq++;
    version++;
  }
  for (let i = 0; i < 5; i++) {
    seq = await points(f, version, seq, 'A', 1);
    seq = await points(f, version, seq, 'B', 1);
  }
  seq = await points(f, version, seq, 'A', 6);
  const won = await send(f, 'confirm-set', { version, seq, deviceId: 'device-1' });
  expect((await reply(won)).confirm).toMatchObject({ matchWon: true });
  return { seq: seq + 1, version: version + 1 };
}

async function publicWon(f: Fx): Promise<[number | null, number | null] | undefined> {
  const page = await getPublicMatches(f.db, matchesQuerySchema.parse({}));
  const m = page?.matches.find((x) => x.id === f.id);
  return m ? [m.setsWonA, m.setsWonB] : undefined;
}

describe('SCO-008 AC1 & RUL-003 AC2: a reopened set after the server path', () => {
  it('RUL-003 AC2: the reopened set shows 0:0 publicly (not won), and confirming it again writes the real score', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const { seq, version } = await playAndConfirmFirstSet(f);
      expect(await publicWon(f)).toEqual([1, 0]);
      expect((await undo(f, seq, { version })).status).toBe(200);
      expect(await publicWon(f)).toEqual([0, 0]);
      const again = await send(f, 'confirm-set', { version: version + 1, seq: seq + 1, deviceId: 'device-1' });
      expect(again.status).toBe(200);
      const rows = await gameRows(f);
      expect(rows.map((r) => [r.index, r.endedAt !== null, r.pointsA, r.pointsB])).toEqual([[1, true, 11, 0], [2, false, 0, 0]]);
      expect(await publicWon(f)).toEqual([1, 0]);
    } finally {
      await cleanup();
    }
  });

  it('RUL-003 AC2 & SCO-008 item 1: the deciding set reopened shows as not won publicly, and confirming it again writes 11:5 and wins', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const { seq, version } = await playToWonMatch(f);
      expect(await publicWon(f)).toEqual([2, 1]);
      expect((await undo(f, seq, { version })).status).toBe(200);
      expect(await publicWon(f)).toEqual([1, 1]);
      expect((await gameRows(f))[2]).toMatchObject({ index: 3, pointsA: 0, pointsB: 0 });
      const again = await send(f, 'confirm-set', { version: version + 1, seq: seq + 1, deviceId: 'device-1' });
      expect((await reply(again)).confirm).toMatchObject({ matchWon: true, sets: [2, 1] });
      const row = (await gameRows(f))[2];
      expect([row.pointsA, row.pointsB, row.endedAt !== null]).toEqual([11, 5, true]);
    } finally {
      await cleanup();
    }
  });

  it('RUL-003 AC1: the restored order of the deciding set is exact: six undos take 11:5 to 5:5, the seventh gives 5:4 (a forced score would not)', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const { seq, version } = await playToWonMatch(f);
      expect((await undo(f, seq, { version })).status).toBe(200);
      let s = seq + 1;
      for (let i = 0; i < 6; i++) {
        const res = await undo(f, s, { version: version + 1 });
        expect(res.status).toBe(200);
        s++;
      }
      expect(await live(f)).toMatchObject({ pointsA: 5, pointsB: 5 });
      const last = await undo(f, s, { version: version + 1 });
      expect((await reply(last)).undo).toMatchObject({ points: [5, 4], reopened: false });
    } finally {
      await cleanup();
    }
  });

  it('SCO-004 AC1: an undo renews the lock; a refusal writes no audit entry and sends no event', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const listener = await db.$client.connect();
      await listener.query('LISTEN table_t1');
      const notes: { seq?: number }[] = [];
      listener.on('notification', (n) => notes.push(JSON.parse(n.payload ?? '{}')));
      const before = (await matchRow(f)).lockExpiry!;
      expect((await tap(f, 1, 'A')).status).toBe(200);
      expect((await undo(f, 2)).status).toBe(200);
      expect((await matchRow(f)).lockExpiry!.getTime()).toBeGreaterThan(before.getTime());
      const refused = await undo(f, 3);
      expect((await reply(refused)).code).toBe('NOTHING_TO_UNDO');
      expect((await db.select().from(audit)).filter((a) => a.what === 'undo')).toHaveLength(1);
      // The next event on the table is the next tap, so the refused undo sent none.
      expect((await tap(f, 3, 'B')).status).toBe(200);
      await waitFor(() => notes.length >= 3);
      expect(notes.map((n) => n.seq)).toEqual([notes[0].seq, (notes[0].seq ?? 0) + 1, (notes[0].seq ?? 0) + 2]);
      expect(notes).toHaveLength(3);
      listener.release();
    } finally {
      await cleanup();
    }
  });

  it('SCO-008 item 1 & LIV-001: the event after a reopen carries the sets, the set index and the server of the restored state', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const { seq, version } = await playToWonMatch(f);
      const listener = await db.$client.connect();
      await listener.query('LISTEN table_t1');
      const notes: { kind?: string; sets?: number[]; setIndex?: number; server?: string; points?: number[] }[] = [];
      listener.on('notification', (n) => notes.push(JSON.parse(n.payload ?? '{}')));
      const res = await undo(f, seq, { version });
      const body = (await reply(res)).undo!;
      await waitFor(() => notes.length >= 1);
      expect(notes[0]).toMatchObject({ kind: 'score', sets: [1, 1], setIndex: 2, points: [11, 5] });
      expect(notes[0].server).toBe(body.server);
      listener.release();
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC3: after a reopen a tap and an undo with the old version get STALE_VERSION', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const { seq, version } = await playAndConfirmFirstSet(f);
      expect((await undo(f, seq, { version })).status).toBe(200);
      const t = await tap(f, seq + 1, 'B', { version });
      expect((await reply(t)).code).toBe('STALE_VERSION');
      const u = await undo(f, seq + 1, { version });
      expect((await reply(u)).code).toBe('STALE_VERSION');
    } finally {
      await cleanup();
    }
  });

  it('SCO-006 AC2 & PLT-001 AC1: confirming again after a reopen leaves one Game row per index', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const { seq, version } = await playAndConfirmFirstSet(f);
      expect((await undo(f, seq, { version })).status).toBe(200);
      expect((await send(f, 'confirm-set', { version: version + 1, seq: seq + 1, deviceId: 'device-1' })).status).toBe(200);
      const indexes = (await gameRows(f)).map((r) => r.index);
      expect(indexes).toEqual([...new Set(indexes)]);
      expect(indexes).toEqual([1, 2]);
    } finally {
      await cleanup();
    }
  });

  it('RUL-003 AC1: undo at deuce through the server takes back the last two points (10:10 to 10:9, then 9:9)', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      let seq = 1;
      for (let i = 0; i < 10; i++) {
        seq = await points(f, 1, seq, 'A', 1);
        seq = await points(f, 1, seq, 'B', 1);
      }
      expect(await live(f)).toMatchObject({ pointsA: 10, pointsB: 10 });
      expect((await reply(await undo(f, seq))).undo).toMatchObject({ points: [10, 9] });
      expect((await reply(await undo(f, seq + 1))).undo).toMatchObject({ points: [9, 9] });
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC1: an invalid body is refused with 400 and changes nothing', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const res = await send(f, 'undo', { version: 1, deviceId: 'device-1' });
      expect(res.status).toBe(400);
      expect((await reply(res)).code).toBe('VALIDATION_ERROR');
      expect(await live(f)).toMatchObject({ lastTapSeq: 0 });
    } finally {
      await cleanup();
    }
  });
});

async function waitFor(check: () => boolean, ms = 2000): Promise<void> {
  const until = Date.now() + ms;
  while (!check() && Date.now() < until) await new Promise((r) => setTimeout(r, 10));
}
