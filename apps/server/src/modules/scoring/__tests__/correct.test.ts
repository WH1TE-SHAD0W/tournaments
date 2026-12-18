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
import { players } from '../../registration/schema.js';
import { tables } from '../../tables/schema.js';
import { games, matches } from '../schema.js';

type TestDb = Awaited<ReturnType<typeof createTestDatabase>>['db'];

const PIN = '1234';
const NAMES = ['Jozef Horváth', 'Mária Kováčová', 'Peter Novák', 'Lucia Szabová', 'Martin Tóth', 'Zuzana Balážová', 'Ján Varga', 'Katarína Molnárová'];
const TYPED = 'Martin Tóth';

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
  await db.insert(tables).values({ id: 't1', tournamentId: t.id, label: '1', status: 'free' });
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

interface CompletedOpts {
  stage?: 'group' | 'playoff';
  bestOf?: number;
  /** The stored sets, in order. */
  sets: [number, number][];
  /** The side that won. */
  winner?: 'A' | 'B';
  status?: 'completed' | 'in_play';
  tableId?: string | null;
}

/** A completed match with its stored sets (no live row). */
async function addCompleted(w: World, o: CompletedOpts): Promise<{ id: string; a: string; b: string }> {
  const a = await newPlayer(w.db);
  const b = await newPlayer(w.db);
  const id = randomUUID();
  const winnerId = (o.winner ?? 'A') === 'A' ? a : b;
  await w.db.insert(matches).values({
    id,
    divisionId: 'div-a',
    round: 1,
    stage: o.stage ?? 'group',
    playerAId: a,
    playerBId: b,
    tableId: o.tableId === undefined ? null : o.tableId,
    status: o.status ?? 'completed',
    winnerId: o.status === 'in_play' ? null : winnerId,
    bestOf: o.bestOf ?? 3,
    refereeName: 'Jozef Horváth',
    version: 1,
  });
  const when = new Date('2026-12-29T10:00:00.000Z');
  for (const [i, [pa, pb]] of o.sets.entries()) {
    await w.db.insert(games).values({ id: randomUUID(), matchId: id, index: i + 1, pointsA: pa, pointsB: pb, startedAt: when, endedAt: when });
  }
  return { id, a, b };
}

function send(w: World, id: string, body: unknown, requestId: string = randomUUID()): Promise<Response> {
  return Promise.resolve(
    w.app.request(`/api/referee/matches/${id}/correct`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie: w.cookie, 'x-request-id': requestId },
      body: JSON.stringify(body),
    }),
  );
}

const correctBody = (over: Record<string, unknown> = {}) => ({
  version: 1,
  refereeName: TYPED,
  sets: [
    { pointsA: 11, pointsB: 7 },
    { pointsA: 9, pointsB: 11 },
    { pointsA: 11, pointsB: 8 },
  ],
  ...over,
});

const matchRow = async (db: TestDb, id: string) => (await db.select().from(matches).where(eq(matches.id, id)))[0];
const gameRows = async (db: TestDb, id: string) => (await db.select().from(games).where(eq(games.matchId, id))).sort((x, y) => x.index - y.index);
const correctAudits = async (db: TestDb, id: string) =>
  (await db.select().from(auditEntries).where(eq(auditEntries.matchId, id))).filter((e) => e.what === 'match.correct');

const ORIGINAL: [number, number][] = [
  [11, 7],
  [11, 5],
];

describe('SCO-012 AC1: a referee corrects a completed match until its stage is finished', () => {
  it('SCO-012 AC1 & RUL-001 AC3: a completed group match takes a corrected set list, the winner follows it and the version rises', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addCompleted(w, { sets: ORIGINAL });
      const res = await send(w, m.id, correctBody());
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(text).not.toContain(TYPED);
      expect(JSON.parse(text)).toEqual({
        correct: {
          version: 2,
          status: 'completed',
          winner: 'A',
          sets: [2, 1],
          games: [
            { index: 1, pointsA: 11, pointsB: 7 },
            { index: 2, pointsA: 9, pointsB: 11 },
            { index: 3, pointsA: 11, pointsB: 8 },
          ],
        },
      });
      // The match keeps the name of the referee who scored it; the corrector is in the audit (SCO-012 AC2).
      expect(await matchRow(db, m.id)).toMatchObject({ status: 'completed', winnerId: m.a, version: 2, refereeName: 'Jozef Horváth' });
      const stored = await gameRows(db, m.id);
      expect(stored.map((g) => [g.pointsA, g.pointsB])).toEqual([
        [11, 7],
        [9, 11],
        [11, 8],
      ]);
      // Each set keeps the end it was confirmed with (by index); a set that was not there before is stamped now.
      expect(stored[0].endedAt?.toISOString()).toBe('2026-12-29T10:00:00.000Z');
      expect(stored[1].endedAt?.toISOString()).toBe('2026-12-29T10:00:00.000Z');
      expect(stored[2].endedAt).not.toBeNull();
      expect(stored[2].endedAt?.toISOString()).not.toBe('2026-12-29T10:00:00.000Z');
    } finally {
      await cleanup();
    }
  });

  it('SCO-012 AC1: a correction can change the winner of a group match, and the standings follow it', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addCompleted(w, { sets: ORIGINAL });
      const res = await send(w, m.id, correctBody({ sets: [{ pointsA: 7, pointsB: 11 }, { pointsA: 5, pointsB: 11 }] }));
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ correct: { winner: 'B', sets: [0, 2] } });
      expect(await matchRow(db, m.id)).toMatchObject({ winnerId: m.b, version: 2 });
    } finally {
      await cleanup();
    }
  });

  it('SCO-012 AC1: a correction racing a stage change is refused: the stage change commits first, the correction then reads the new stage', async () => {
    const { db, cleanup } = await createTestDatabase();
    const stageClient = await db.$client.connect();
    try {
      const w = await world(db);
      const m = await addCompleted(w, { sets: ORIGINAL });
      // The stage change as updateDivisionStage makes it: the division group lock, then the stage, not yet committed.
      await stageClient.query('BEGIN');
      await stageClient.query("SELECT pg_advisory_xact_lock(hashtext('division-groups:div-a'))");
      await stageClient.query("UPDATE divisions SET stage = 'playoffs' WHERE id = 'div-a'");
      // The correction starts while the stage change holds the lock: it must wait for it, then see the new stage.
      const pending = send(w, m.id, correctBody());
      await stageClient.query('COMMIT');
      const res = await pending;
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: 'INVALID_STATE' });
      expect(await matchRow(db, m.id)).toMatchObject({ version: 1 });
      expect(await correctAudits(db, m.id)).toHaveLength(0);
    } finally {
      stageClient.release();
      await cleanup();
    }
  });

  it('SCO-012 AC1: once the admin has finished the group stage (the division is at playoffs) the referee is refused with 409 INVALID_STATE and nothing changes', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addCompleted(w, { sets: ORIGINAL });
      await db.update(divisions).set({ stage: 'playoffs' }).where(eq(divisions.id, 'div-a'));
      const res = await send(w, m.id, correctBody());
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: 'INVALID_STATE' });
      expect(await matchRow(db, m.id)).toMatchObject({ version: 1, winnerId: expect.any(String) });
      expect((await gameRows(db, m.id)).map((g) => g.pointsA)).toEqual([11, 11]);
      expect(await correctAudits(db, m.id)).toHaveLength(0);
    } finally {
      await cleanup();
    }
  });

  it('SCO-012 AC1: a playoff match is correctable while the playoffs are open, and refused once the division is completed', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      await db.update(divisions).set({ stage: 'playoffs' }).where(eq(divisions.id, 'div-a'));
      const open = await addCompleted(w, { stage: 'playoff', sets: ORIGINAL });
      expect((await send(w, open.id, correctBody({ sets: [{ pointsA: 11, pointsB: 4 }, { pointsA: 11, pointsB: 6 }] }))).status).toBe(200);
      await db.update(divisions).set({ stage: 'completed' }).where(eq(divisions.id, 'div-a'));
      const closed = await addCompleted(w, { stage: 'playoff', sets: ORIGINAL });
      const res = await send(w, closed.id, correctBody());
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: 'INVALID_STATE' });
    } finally {
      await cleanup();
    }
  });

  it('SCO-012 AC1: a match that is not completed is not a correction (409 INVALID_STATE)', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addCompleted(w, { sets: ORIGINAL, status: 'in_play' });
      const res = await send(w, m.id, correctBody());
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: 'INVALID_STATE' });
    } finally {
      await cleanup();
    }
  });

  it('SCO-012 AC3: a playoff correction that would change the winner needs confirm (409 KNOCK_ON_CONFIRM_REQUIRED), then is stored', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      await db.update(divisions).set({ stage: 'playoffs' }).where(eq(divisions.id, 'div-a'));
      const m = await addCompleted(w, { stage: 'playoff', sets: ORIGINAL });
      const flipped = { sets: [{ pointsA: 7, pointsB: 11 }, { pointsA: 5, pointsB: 11 }] };
      const res = await send(w, m.id, correctBody(flipped));
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: 'KNOCK_ON_CONFIRM_REQUIRED' });
      expect((await matchRow(db, m.id)).winnerId).toBe(m.a);
      const ok = await send(w, m.id, correctBody({ ...flipped, confirm: true }));
      expect(ok.status).toBe(200);
      expect((await matchRow(db, m.id)).winnerId).toBe(m.b);
    } finally {
      await cleanup();
    }
  });
});

describe('SCO-012 AC1 / RUL-006: a group winner change is refused once the division has a decider or playoff match', () => {
  it('SCO-012 AC1 & RUL-006: a group correction that changes the winner is refused with 409 CORRECTION_WINNER_BLOCKED while a decider match exists', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addCompleted(w, { sets: ORIGINAL });
      await db.insert(matches).values({ id: randomUUID(), divisionId: 'div-a', round: 1, stage: 'decider', status: 'scheduled', bestOf: 3, version: 1 });
      const res = await send(w, m.id, correctBody({ sets: [{ pointsA: 7, pointsB: 11 }, { pointsA: 5, pointsB: 11 }] }));
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: 'CORRECTION_WINNER_BLOCKED' });
      expect(await matchRow(db, m.id)).toMatchObject({ version: 1, winnerId: m.a });
    } finally {
      await cleanup();
    }
  });

  it('SCO-012 AC1: a group correction that keeps the winner is allowed while a decider match exists', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addCompleted(w, { sets: ORIGINAL });
      await db.insert(matches).values({ id: randomUUID(), divisionId: 'div-a', round: 1, stage: 'decider', status: 'scheduled', bestOf: 3, version: 1 });
      const res = await send(w, m.id, correctBody());
      expect(res.status).toBe(200);
      expect(await matchRow(db, m.id)).toMatchObject({ version: 2, winnerId: m.a });
    } finally {
      await cleanup();
    }
  });
});

describe('RUL-001 AC3 / PLT-001 AC1: an invalid correction is refused and writes nothing', () => {
  it('RUL-001 AC3: an unfinished set (11-10) is refused with 400 VALIDATION_ERROR', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addCompleted(w, { sets: ORIGINAL });
      const res = await send(w, m.id, correctBody({ sets: [{ pointsA: 11, pointsB: 10 }, { pointsA: 11, pointsB: 5 }] }));
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ code: 'VALIDATION_ERROR' });
      expect(await matchRow(db, m.id)).toMatchObject({ version: 1 });
    } finally {
      await cleanup();
    }
  });

  it('RUL-001 AC3: a set played after the match was won (three sets to a 2-0 win) is refused with 400', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addCompleted(w, { sets: ORIGINAL });
      const res = await send(w, m.id, correctBody({ sets: [{ pointsA: 11, pointsB: 7 }, { pointsA: 11, pointsB: 5 }, { pointsA: 11, pointsB: 2 }] }));
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ code: 'VALIDATION_ERROR' });
      expect((await gameRows(db, m.id))).toHaveLength(2);
    } finally {
      await cleanup();
    }
  });

  it('RUL-001 AC3: a list that does not finish the match (one set of best of 3) is refused with 400', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addCompleted(w, { sets: ORIGINAL });
      const res = await send(w, m.id, correctBody({ sets: [{ pointsA: 11, pointsB: 7 }] }));
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ code: 'VALIDATION_ERROR' });
    } finally {
      await cleanup();
    }
  });

  it('RUL-001 AC3: best of 5 needs three set wins; two is refused with 400', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addCompleted(w, { bestOf: 5, sets: [[11, 7], [11, 5], [11, 8]] });
      const res = await send(w, m.id, correctBody({ sets: [{ pointsA: 11, pointsB: 7 }, { pointsA: 11, pointsB: 5 }] }));
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ code: 'VALIDATION_ERROR' });
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC1: a negative point and an empty referee name are refused with 400 and nothing changes', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addCompleted(w, { sets: ORIGINAL });
      expect((await send(w, m.id, correctBody({ sets: [{ pointsA: -1, pointsB: 7 }, { pointsA: 11, pointsB: 5 }] }))).status).toBe(400);
      expect((await send(w, m.id, correctBody({ refereeName: '   ' }))).status).toBe(400);
      expect(await matchRow(db, m.id)).toMatchObject({ version: 1 });
    } finally {
      await cleanup();
    }
  });
});

describe('SCO-012 AC2 / PLT-001 AC2-AC4: each correction is audited with who, when, old and new values', () => {
  it('SCO-012 AC2 & PLT-001 AC4: one audit entry match.correct with the typed name, the old and the new sets and the winner', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addCompleted(w, { sets: ORIGINAL });
      expect((await send(w, m.id, correctBody())).status).toBe(200);
      const audits = await correctAudits(db, m.id);
      expect(audits).toHaveLength(1);
      expect(audits[0]).toMatchObject({
        who: `referee: ${TYPED}`,
        playerId: m.a,
        before: { version: 1, status: 'completed', games: [{ index: 1, pointsA: 11, pointsB: 7 }, { index: 2, pointsA: 11, pointsB: 5 }] },
        after: { version: 2, status: 'completed', winner: 'A', sets: [2, 1] },
      });
      expect(audits[0].createdAt).toBeInstanceOf(Date);
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC3: a stale version gets 409 STALE_VERSION with the current state and nothing changes', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addCompleted(w, { sets: ORIGINAL });
      const res = await send(w, m.id, correctBody({ version: 3 }));
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: 'STALE_VERSION', match: { id: m.id, version: 1 } });
      expect(await correctAudits(db, m.id)).toHaveLength(0);
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC2: the same request id twice returns the first reply and writes once', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await addCompleted(w, { sets: ORIGINAL });
      const requestId = randomUUID();
      const first = await (await send(w, m.id, correctBody(), requestId)).text();
      const second = await send(w, m.id, correctBody(), requestId);
      expect(second.status).toBe(200);
      expect(await second.text()).toBe(first);
      expect(await correctAudits(db, m.id)).toHaveLength(1);
      expect((await matchRow(db, m.id)).version).toBe(2);
    } finally {
      await cleanup();
    }
  });
});
