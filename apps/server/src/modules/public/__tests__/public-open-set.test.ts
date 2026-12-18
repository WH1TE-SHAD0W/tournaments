import { randomUUID } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { tournaments } from '../../tournament/schema.js';
import { divisions } from '../../divisions/schema.js';
import { groups, groupMemberships } from '../../divisions/group-schema.js';
import { players } from '../../registration/schema.js';
import { matches, games } from '../../scoring/schema.js';
import { getPlayerFixtures } from '../matches.js';
import { setsToShow, setsWon, type GameRow, type MatchRow } from '../results.js';

// #999: starting a match or a set stores the set's open `games` row (no `endedAt`). The public answers list only
// finished sets, so the set in play is not a 0:0 set on the Matches tab and its live points can be merged (DSH-001
// AC2, DSH-003, DSH-004 AC1). A retirement keeps its unfinished set, which is part of its result (RUL-014 AC2).
// Synthetic names (docs/05-slovak.md).

type Db = Awaited<ReturnType<typeof createTestDatabase>>['db'];

const ended = new Date('2026-12-29T10:00:00Z');

async function seed(db: Db) {
  await db.insert(tournaments).values({ id: 'current',
    name: 'Rally', date: '2026-12-29', venue: 'Športová hala', status: 'Running', settings: '{}',
    registrationKeyHash: 'h', refereePinHash: 'h', pinVersion: 1,
  });
  await db.insert(divisions).values({ id: 'd-z', tournamentId: 'current', name: 'Ženy', stage: 'group_stage' });
  const rows = await db.insert(players).values(
    ['Mária Kováčová', 'Lucia Szabová'].map((name, i) => ({ tournamentId: 'current', name, age: 30 + i, sex: 'F', personalTokenHash: `token-${i}` })),
  ).returning();
  const [maria, lucia] = [rows[0]!, rows[1]!];
  await db.insert(groups).values({ id: 'g-a', divisionId: 'd-z', name: 'A', locked: true });
  await db.insert(groupMemberships).values([maria, lucia].map((p, i) => ({ id: `g-a-m${i}`, groupId: 'g-a', playerId: p.id, position: i + 1 })));
  return { maria, lucia };
}

/** A match with its stored sets; `null` points mean the open set (stored with no end, as start-match.ts does). */
async function addMatch(
  db: Db,
  m: { a: string; b: string; status: 'in_play' | 'retired' | 'completed'; winner?: string | null; sets: Array<[number, number, 'open' | 'ended']> },
) {
  const id = randomUUID();
  await db.insert(matches).values({
    id, divisionId: 'd-z', groupId: 'g-a', stage: 'group', round: 1, playerAId: m.a, playerBId: m.b,
    status: m.status, winnerId: m.winner ?? null, bestOf: 3,
  });
  await db.insert(games).values(m.sets.map(([pointsA, pointsB, state], i) => ({
    id: randomUUID(), matchId: id, index: i + 1, pointsA, pointsB, startedAt: ended, endedAt: state === 'ended' ? ended : null,
  })));
  return id;
}

interface Fixture { id: string; sets: Array<{ pointsA: number; pointsB: number }>; setsWonA: number | null; setsWonB: number | null }

async function publicMatch(db: Db, id: string): Promise<Fixture> {
  const res = await createApp({ db }).request('/api/public/matches');
  expect(res.status).toBe(200);
  const body = (await res.json()) as { matches: Fixture[] };
  const row = body.matches.find((m) => m.id === id);
  expect(row).toBeDefined();
  return row!;
}

async function standingsFixture(db: Db, id: string): Promise<Fixture> {
  const res = await createApp({ db }).request('/api/public/standings');
  expect(res.status).toBe(200);
  const body = (await res.json()) as { divisions: Array<{ groups: Array<{ fixtures: Fixture[] }> }> };
  const row = body.divisions.flatMap((d) => d.groups).flatMap((g) => g.fixtures).find((f) => f.id === id);
  expect(row).toBeDefined();
  return row!;
}

describe('#999: the open set of a match in play is not a public set', () => {
  it('DSH-001 AC2 / DSH-003 AC1: a match in play lists only its finished sets on Matches, so the set in play is not a 0:0 set', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { maria, lucia } = await seed(db);
      const justStarted = await addMatch(db, { a: maria.id, b: lucia.id, status: 'in_play', sets: [[0, 0, 'open']] });
      const secondSet = await addMatch(db, { a: lucia.id, b: maria.id, status: 'in_play', sets: [[11, 5, 'ended'], [0, 0, 'open']] });

      expect(await publicMatch(db, justStarted)).toMatchObject({ sets: [], setsWonA: 0, setsWonB: 0 });
      expect(await publicMatch(db, secondSet)).toMatchObject({ sets: [{ pointsA: 11, pointsB: 5 }], setsWonA: 1, setsWonB: 0 });
    } finally {
      await cleanup();
    }
  });

  it('DSH-004 AC1: the group card fixtures list only the finished sets of a match in play', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { maria, lucia } = await seed(db);
      const id = await addMatch(db, { a: maria.id, b: lucia.id, status: 'in_play', sets: [[11, 9, 'ended'], [0, 0, 'open']] });

      expect(await standingsFixture(db, id)).toMatchObject({ sets: [{ pointsA: 11, pointsB: 9 }], setsWonA: 1, setsWonB: 0 });
    } finally {
      await cleanup();
    }
  });

  it('DSH-006 AC1: the player view lists only the finished sets of the player\'s match in play', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { maria, lucia } = await seed(db);
      const id = await addMatch(db, { a: maria.id, b: lucia.id, status: 'in_play', sets: [[0, 0, 'open']] });

      const row = (await getPlayerFixtures(db, maria.id)).find((f) => f.fixture.id === id);
      expect(row?.fixture.sets).toEqual([]);
    } finally {
      await cleanup();
    }
  });

  it('RUL-014 AC2 / DSH-003 AC1: a retirement keeps its unfinished set, stored with no end', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { maria, lucia } = await seed(db);
      const id = await addMatch(db, {
        a: maria.id, b: lucia.id, status: 'retired', winner: maria.id, sets: [[11, 6, 'ended'], [4, 7, 'open']],
      });

      expect(await publicMatch(db, id)).toMatchObject({ sets: [{ pointsA: 11, pointsB: 6 }, { pointsA: 4, pointsB: 7 }] });
    } finally {
      await cleanup();
    }
  });

  it('DSH-005 AC2: the shared fixture rules (bracket, matches, standings) drop the open set unless the match was retired', () => {
    const match = (status: MatchRow['status']): MatchRow => ({ id: 'm', status, bestOf: 3, playerAId: 'a', playerBId: 'b', winnerId: null });
    const rows: GameRow[] = [
      { matchId: 'm', index: 1, pointsA: 11, pointsB: 3, endedAt: ended },
      { matchId: 'm', index: 2, pointsA: 2, pointsB: 0, endedAt: null },
    ];
    expect(setsToShow(match('in_play'), rows)).toEqual([{ pointsA: 11, pointsB: 3 }]);
    expect(setsWon(match('in_play'), rows)).toEqual({ a: 1, b: 0 });
    expect(setsToShow(match('retired'), rows)).toEqual([{ pointsA: 11, pointsB: 3 }, { pointsA: 2, pointsB: 0 }]);
    // A reader of final matches only may leave `endedAt` out: such rows count as finished.
    expect(setsToShow(match('completed'), [{ matchId: 'm', index: 1, pointsA: 11, pointsB: 4 }])).toEqual([{ pointsA: 11, pointsB: 4 }]);
  });
});
