import { randomUUID } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { tournaments } from '../../tournament/schema.js';
import { divisions } from '../../divisions/schema.js';
import { players } from '../../registration/schema.js';
import { matches, games } from '../../scoring/schema.js';

type Db = Awaited<ReturnType<typeof createTestDatabase>>['db'];

const t = new Date('2026-12-29T10:00:00Z');

async function seed(db: Db) {
  await db.insert(tournaments).values({ id: 'current',
    name: 'Rally', date: '2026-12-29', venue: 'Bratislava', status: 'Running', settings: '{}',
    registrationKeyHash: 'h', refereePinHash: 'h', pinVersion: 1,
  });
  await db.insert(divisions).values({ id: 'd-m', tournamentId: 'current', name: 'Muži', stage: 'group_stage' });
  const [jan, zofia] = await db.insert(players).values([
    { tournamentId: 'current', name: 'Ján Mrkvička', age: 31, sex: 'M', phone: '+421900111222', email: 'jan@example.test', personalTokenHash: 'tj' },
    { tournamentId: 'current', name: 'Žofia Kováčová', age: 29, sex: 'F', phone: '+421900333444', email: 'zofia@example.test', personalTokenHash: 'tz' },
  ]).returning();
  return { jan: jan!, zofia: zofia! };
}

async function addMatch(db: Db, m: {
  a: string | null; b: string | null; status: 'walkover' | 'retired' | 'cancelled' | 'completed';
  winner: string | null; sets?: Array<[number, number]>; bestOf?: number;
}) {
  const id = randomUUID();
  await db.insert(matches).values({
    id, divisionId: 'd-m', groupId: null, stage: 'group', round: 1, playerAId: m.a, playerBId: m.b,
    status: m.status, winnerId: m.winner, bestOf: m.bestOf ?? 3,
  });
  if (m.sets?.length) {
    await db.insert(games).values(m.sets.map(([pointsA, pointsB], i) => ({
      id: randomUUID(), matchId: id, index: i + 1, pointsA, pointsB, endedAt: t,
    })));
  }
  return id;
}

async function publicSets(db: Db, id: string) {
  const res = await createApp({ db }).request('/api/public/matches');
  expect(res.status).toBe(200);
  const body = (await res.json()) as { matches: Array<{ id: string; setsWonA: number | null; setsWonB: number | null }> };
  const row = body.matches.find((m) => m.id === id);
  expect(row).toBeDefined();
  return { a: row!.setsWonA, b: row!.setsWonB };
}

describe('DSH-003 / RUL-014: public set counts when a player is gone', () => {
  it('RUL-014 AC1 / DSH-003 AC1: a walkover with a deleted loser counts the sets needed for the winner, from the winner side only', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { jan } = await seed(db);
      const id = await addMatch(db, { a: jan.id, b: null, status: 'walkover', winner: jan.id, bestOf: 5 });
      expect(await publicSets(db, id)).toEqual({ a: 3, b: 0 });
    } finally {
      await cleanup();
    }
  });

  it('RUL-014 AC2 / DSH-003 AC1: a retirement with a deleted retired player counts its sets for the remaining side', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { jan } = await seed(db);
      const id = await addMatch(db, {
        a: jan.id, b: null, status: 'retired', winner: null, sets: [[11, 6], [4, 7]],
      });
      expect(await publicSets(db, id)).toEqual({ a: 1, b: 1 });
    } finally {
      await cleanup();
    }
  });

  it('RUL-014 AC2 / DSH-003 AC1: a retirement needs no winner to count its sets, the unfinished set for the one who led', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { jan, zofia } = await seed(db);
      const id = await addMatch(db, {
        a: jan.id, b: zofia.id, status: 'retired', winner: null, sets: [[11, 6], [4, 7], [5, 3]],
      });
      expect(await publicSets(db, id)).toEqual({ a: 2, b: 1 });
    } finally {
      await cleanup();
    }
  });

  it('DSH-003 AC1: a cancelled match with a finished set counts no sets for either side', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { jan, zofia } = await seed(db);
      const id = await addMatch(db, { a: jan.id, b: zofia.id, status: 'cancelled', winner: null, sets: [[11, 5]] });
      expect(await publicSets(db, id)).toEqual({ a: null, b: null });
    } finally {
      await cleanup();
    }
  });
});
