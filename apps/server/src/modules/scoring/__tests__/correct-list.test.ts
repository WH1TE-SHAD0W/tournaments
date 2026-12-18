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
import { games, matches } from '../schema.js';

type TestDb = Awaited<ReturnType<typeof createTestDatabase>>['db'];

const PIN = '1234';

async function setup(db: TestDb) {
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
  return { app, cookie };
}

async function completedMatch(db: TestDb, stage: 'group' | 'playoff', sets: [number, number][], divisionId = 'div-a'): Promise<{ id: string; a: string; b: string }> {
  const [pa] = await db.insert(players).values({ tournamentId: theTournamentId, name: 'Jozef Horváth', age: 30, sex: 'M', email: `a${randomUUID()}@example.test`, personalTokenHash: `h-${randomUUID()}` }).returning();
  const [pb] = await db.insert(players).values({ tournamentId: theTournamentId, name: 'Mária Kováčová', age: 30, sex: 'F', email: `b${randomUUID()}@example.test`, personalTokenHash: `h-${randomUUID()}` }).returning();
  const id = randomUUID();
  await db.insert(matches).values({
    id,
    divisionId,
    round: 1,
    stage,
    playerAId: pa.id,
    playerBId: pb.id,
    status: 'completed',
    winnerId: pa.id,
    bestOf: 3,
    refereeName: 'Jozef Horváth',
    version: 1,
  });
  const when = new Date('2026-12-29T10:00:00.000Z');
  for (const [i, [x, y]] of sets.entries()) {
    await db.insert(games).values({ id: randomUUID(), matchId: id, index: i + 1, pointsA: x, pointsB: y, startedAt: when, endedAt: when });
  }
  return { id, a: pa.id, b: pb.id };
}

async function getList(app: ReturnType<typeof createApp>, cookie: string) {
  const r = await app.request('/api/referee/matches', { headers: { cookie, 'x-device-id': 'dev-1' } });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the list's shape is asserted field by field below
  const body: any = await r.json();
  return { status: r.status, body };
}

describe('SCO-012 AC1: the referee list offers the completed matches whose stage is open', () => {
  it('SCO-012 AC1: a completed group match is listed under completed while the division is at group_stage, with its sets', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { app, cookie } = await setup(db);
      const m = await completedMatch(db, 'group', [[11, 7], [11, 5]]);
      const { status, body } = await getList(app, cookie);
      expect(status).toBe(200);
      expect(body.completed).toHaveLength(1);
      expect(body.completed[0]).toMatchObject({
        id: m.id,
        version: 1,
        stage: 'group',
        bestOf: 3,
        playerA: { id: m.a, name: 'Jozef Horváth' },
        playerB: { id: m.b, name: 'Mária Kováčová' },
        winner: 'A',
        sets: [{ index: 1, pointsA: 11, pointsB: 7 }, { index: 2, pointsA: 11, pointsB: 5 }],
      });
      expect(body.rest).toEqual([]);
    } finally {
      await cleanup();
    }
  });

  it('SCO-012 AC1: once the admin has moved the division on, its completed matches are no longer offered', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { app, cookie } = await setup(db);
      await completedMatch(db, 'group', [[11, 7], [11, 5]]);
      await db.update(divisions).set({ stage: 'playoffs' }).where(eq(divisions.id, 'div-a'));
      const { body } = await getList(app, cookie);
      expect(body.completed).toEqual([]);
    } finally {
      await cleanup();
    }
  });

  it('SCO-012 AC1: a completed playoff match is offered while the playoffs are open, not while the group stage is', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { app, cookie } = await setup(db);
      await completedMatch(db, 'playoff', [[11, 7], [11, 5]]);
      expect((await getList(app, cookie)).body.completed).toEqual([]);
      await db.update(divisions).set({ stage: 'playoffs' }).where(eq(divisions.id, 'div-a'));
      expect((await getList(app, cookie)).body.completed).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });
});

describe('SCO-012 AC2: every correction records who, when, the old value and the new value', () => {
  it('SCO-012 AC2: the match.correct audit entry holds the typed name, the time, the old and the new sets with the winner and versions', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { app, cookie } = await setup(db);
      const m = await completedMatch(db, 'group', [[11, 7], [11, 5]]);
      const res = await app.request(`/api/referee/matches/${m.id}/correct`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie, 'x-request-id': randomUUID() },
        body: JSON.stringify({
          version: 1,
          refereeName: 'Martin Tóth',
          sets: [{ pointsA: 11, pointsB: 9 }, { pointsA: 11, pointsB: 5 }],
        }),
      });
      expect(res.status).toBe(200);
      const audits = (await db.select().from(auditEntries).where(eq(auditEntries.matchId, m.id))).filter((e) => e.what === 'match.correct');
      expect(audits).toHaveLength(1);
      expect(audits[0]).toMatchObject({
        who: 'referee: Martin Tóth',
        before: { version: 1, status: 'completed', games: [{ index: 1, pointsA: 11, pointsB: 7 }, { index: 2, pointsA: 11, pointsB: 5 }] },
        after: { version: 2, status: 'completed', winner: 'A', sets: [2, 0], games: [{ index: 1, pointsA: 11, pointsB: 9 }, { index: 2, pointsA: 11, pointsB: 5 }] },
      });
      expect(audits[0].createdAt).toBeInstanceOf(Date);
      expect(JSON.stringify(audits[0].after)).not.toContain('reason');
    } finally {
      await cleanup();
    }
  });

  it('SCO-012 AC1: a winner change blocked by a later decider match is refused with its own code, CORRECTION_WINNER_BLOCKED', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { app, cookie } = await setup(db);
      const m = await completedMatch(db, 'group', [[11, 7], [11, 5]]);
      await db.insert(matches).values({ id: randomUUID(), divisionId: 'div-a', round: 1, stage: 'decider', status: 'scheduled', bestOf: 3, version: 1 });
      const res = await app.request(`/api/referee/matches/${m.id}/correct`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie, 'x-request-id': randomUUID() },
        body: JSON.stringify({ version: 1, refereeName: 'Martin Tóth', sets: [{ pointsA: 7, pointsB: 11 }, { pointsA: 5, pointsB: 11 }] }),
      });
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: 'CORRECTION_WINNER_BLOCKED' });
    } finally {
      await cleanup();
    }
  });
});

describe('SCO-012 AC1: the completed list is named and ordered by division (Slovak collation), then round', () => {
  it('SCO-012 AC1: each row names its division and group; divisions sort with the Slovak collator', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { app, cookie } = await setup(db);
      const [t] = await db.select().from(tournaments).limit(1);
      await db.insert(divisions).values({ id: 'div-z', tournamentId: t.id, name: 'Ženy', stage: 'group_stage' });
      await completedMatch(db, 'group', [[11, 7], [11, 5]], 'div-z');
      await completedMatch(db, 'group', [[11, 7], [11, 5]], 'div-a');
      const res = await app.request('/api/referee/matches', { headers: { cookie, 'x-device-id': 'dev-1' } });
      const body = (await res.json()) as { completed: { divisionName: string; groupName: string | null }[] };
      expect(body.completed.map((c) => c.divisionName)).toEqual(['Muži', 'Ženy']);
      expect(body.completed.every((c) => 'groupName' in c)).toBe(true);
    } finally {
      await cleanup();
    }
  });
});
