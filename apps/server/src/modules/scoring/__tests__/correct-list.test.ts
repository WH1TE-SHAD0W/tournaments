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

async function completedMatch(db: TestDb, stage: 'group' | 'playoff', sets: [number, number][]): Promise<{ id: string; a: string; b: string }> {
  const [pa] = await db.insert(players).values({ name: 'Jozef Horváth', age: 30, sex: 'M', email: `a${randomUUID()}@example.test`, personalTokenHash: `h-${randomUUID()}` }).returning();
  const [pb] = await db.insert(players).values({ name: 'Mária Kováčová', age: 30, sex: 'F', email: `b${randomUUID()}@example.test`, personalTokenHash: `h-${randomUUID()}` }).returning();
  const id = randomUUID();
  await db.insert(matches).values({
    id,
    divisionId: 'div-a',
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

describe('SCO-012 AC2: the reason of a correction is kept in its audit entry', () => {
  it('SCO-012 AC2: a correction with a reason records it in the match.correct audit entry', async () => {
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
          reason: 'Skóre bolo zapísané na nesprávnu stranu',
          sets: [{ pointsA: 11, pointsB: 9 }, { pointsA: 11, pointsB: 5 }],
        }),
      });
      expect(res.status).toBe(200);
      const audits = (await db.select().from(auditEntries).where(eq(auditEntries.matchId, m.id))).filter((e) => e.what === 'match.correct');
      expect(audits).toHaveLength(1);
      expect(audits[0].after).toMatchObject({ reason: 'Skóre bolo zapísané na nesprávnu stranu', winner: 'A' });
    } finally {
      await cleanup();
    }
  });
});
