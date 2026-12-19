import { randomUUID } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { tournaments } from '../../tournament/schema.js';
import { divisions } from '../../divisions/schema.js';
import { groups, groupMemberships } from '../../divisions/group-schema.js';
import { players } from '../../registration/schema.js';
import { matches, games } from '../../scoring/schema.js';

type Db = Awaited<ReturnType<typeof createTestDatabase>>['db'];

async function seedBase(db: Db, settings = '{}') {
  await db.insert(tournaments).values({ id: 'current',
    name: 'Rally', date: '2026-12-29', venue: 'Bratislava', status: 'Running', settings,
    registrationKeyHash: 'h', refereePinHash: 'h', pinVersion: 1,
  });
  await db.insert(divisions).values([
    { id: 'd-m', tournamentId: 'current', name: 'Muži', stage: 'group_stage' },
    { id: 'd-h', tournamentId: 'current', name: 'Hudáci', stage: 'group_stage' },
  ]);
}

async function addPlayers(db: Db, names: string[]) {
  const rows = await db.insert(players).values(names.map((name) => ({ tournamentId: 'current',
    name, age: 31, sex: 'M', phone: '+421900111222', email: 'x@example.test', personalTokenHash: `token-${name}`,
  }))).returning();
  return new Map(rows.map((r) => [r.name, r.id]));
}

async function addGroup(db: Db, id: string, divisionId: string, name: string, memberIds: string[], locked = true) {
  await db.insert(groups).values({ id, divisionId, name, locked });
  await db.insert(groupMemberships).values(memberIds.map((playerId, i) => ({ id: `${id}-m${i}`, groupId: id, playerId, position: i + 1 })));
}

const t = new Date('2026-12-29T10:00:00Z');
async function addMatch(db: Db, m: {
  divisionId: string; groupId?: string | null; round?: number; a: string | null; b: string | null;
  status?: 'scheduled' | 'called' | 'in_play' | 'completed' | 'walkover' | 'retired' | 'cancelled';
  winner?: string | null; sets?: Array<[number, number]>; bestOf?: number; tableId?: string | null; refereeName?: string;
}) {
  const id = randomUUID();
  await db.insert(matches).values({
    id, divisionId: m.divisionId, groupId: m.groupId ?? null, round: m.round ?? 1, playerAId: m.a, playerBId: m.b,
    status: m.status ?? 'completed', winnerId: m.winner ?? null, bestOf: m.bestOf ?? 3, tableId: m.tableId ?? null,
    refereeName: m.refereeName ?? null, lockDeviceId: m.refereeName ? 'device-secret' : null,
  });
  if (m.sets?.length) {
    await db.insert(games).values(m.sets.map(([pointsA, pointsB], i) => ({ id: randomUUID(), matchId: id, index: i + 1, pointsA, pointsB, endedAt: t })));
  }
  return id;
}

const get = async (db: Db, path: string) => {
  const res = await createApp({ db }).request(path);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- a JSON body read in a test
  return { res, body: (await res.json()) as any };
};

type Row = { name: string; position: number; tied: boolean; points: number };
async function standingsOf(db: Db) {
  const { res, body } = await get(db, '/api/public/standings');
  expect(res.status).toBe(200);
  const division = body.divisions.find((x: { id: string }) => x.id === 'd-m');
  return { rows: division.groups[0].standings as Row[], qualifiers: division.qualifiers as { status: string; qualified: string[]; tied: string[] } };
}

// Synthetic Slovak names only (docs/05-slovak.md).
const NAMES = ['Ján Mrkvička', 'Žofia Kováčová', 'Eva Hudáková', 'Peter Novák'];

describe('RUL-008: the public group table and its cut line follow one ranking (owner order of 2026-12-19)', () => {
  it('RUL-008 AC1 / AC5: standings points come first while the group is played, and the cut line takes the first two of the table', async () => {
    // The earlier default order, stored before 2026-12-19, reads as today's default (item 2 Default).
    for (const settings of ['{}', JSON.stringify({ tiebreakOrder: ['matches_won', 'set_diff', 'point_diff', 'head_to_head'] })]) {
      const { db, cleanup } = await createTestDatabase();
      try {
        await seedBase(db, settings);
        const id = await addPlayers(db, NAMES);
        const [a, b, c, d] = NAMES.map((n) => id.get(n)!);
        await addGroup(db, 'g-a', 'd-m', 'Skupina A', [a!, b!, c!, d!]);
        // a beat c; b beat d; c beat b. One win each for a, b and c, but b and c also have a played loss (3 points) and a has 2.
        await addMatch(db, { divisionId: 'd-m', groupId: 'g-a', a: a!, b: c!, winner: a!, sets: [[11, 5], [11, 5]] });
        await addMatch(db, { divisionId: 'd-m', groupId: 'g-a', a: b!, b: d!, winner: b!, sets: [[11, 5], [11, 5]] });
        await addMatch(db, { divisionId: 'd-m', groupId: 'g-a', a: c!, b: b!, winner: c!, sets: [[11, 5], [11, 5]] });
        await addMatch(db, { divisionId: 'd-m', groupId: 'g-a', a: a!, b: d!, status: 'scheduled' }); // still to play
        const { rows, qualifiers } = await standingsOf(db);
        // b and c are level on points, sets and points; c beat b (head-to-head). Matches won first would have put a on top.
        expect(rows.map((r) => [r.name, r.points, r.position, r.tied]), settings).toEqual([
          ['Eva Hudáková', 3, 1, false],
          ['Žofia Kováčová', 3, 2, false],
          ['Ján Mrkvička', 2, 3, false],
          ['Peter Novák', 1, 4, false],
        ]);
        expect(qualifiers.status).toBe('provisional');
        expect(qualifiers.qualified.sort()).toEqual([b, c].sort());
        expect(qualifiers.tied).toEqual([]);
      } finally {
        await cleanup();
      }
    }
  });

  it('RUL-008 AC1 / AC5: equal points, sets and point difference are separated by the points ratio, not shown as a tie', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedBase(db);
      const id = await addPlayers(db, NAMES);
      const [a, b, c, d] = NAMES.map((n) => id.get(n)!);
      await addGroup(db, 'g-a', 'd-m', 'Skupina A', [a!, b!, c!, d!]);
      // a beat c 24:20, b beat d 22:18: both +4 on points, 2-0 on sets; ratio b 1.22 > a 1.2, and c 0.83 > d 0.82.
      await addMatch(db, { divisionId: 'd-m', groupId: 'g-a', a: a!, b: c!, winner: a!, sets: [[13, 11], [11, 9]] });
      await addMatch(db, { divisionId: 'd-m', groupId: 'g-a', a: b!, b: d!, winner: b!, sets: [[11, 9], [11, 9]] });
      const { rows, qualifiers } = await standingsOf(db);
      expect(rows.map((r) => [r.name, r.position, r.tied])).toEqual([
        ['Žofia Kováčová', 1, false],
        ['Ján Mrkvička', 2, false],
        ['Eva Hudáková', 3, false],
        ['Peter Novák', 4, false],
      ]);
      expect(qualifiers.qualified.sort()).toEqual([a, b].sort());
      expect(qualifiers.tied).toEqual([]);
    } finally {
      await cleanup();
    }
  });

  it('RUL-008 AC4 / AC5: a cycle level on every criterion shares one position in the table, and the cut line holds it back', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedBase(db);
      const id = await addPlayers(db, NAMES.slice(0, 3));
      const [a, b, c] = NAMES.slice(0, 3).map((n) => id.get(n)!);
      await addGroup(db, 'g-a', 'd-m', 'Skupina A', [a!, b!, c!]);
      await addMatch(db, { divisionId: 'd-m', groupId: 'g-a', a: a!, b: b!, winner: a!, sets: [[11, 5], [11, 5]] });
      await addMatch(db, { divisionId: 'd-m', groupId: 'g-a', a: b!, b: c!, winner: b!, sets: [[11, 5], [11, 5]] });
      await addMatch(db, { divisionId: 'd-m', groupId: 'g-a', a: c!, b: a!, winner: c!, sets: [[11, 5], [11, 5]] });
      const { rows, qualifiers } = await standingsOf(db);
      expect(rows.map((r) => [r.position, r.tied])).toEqual([[1, true], [1, true], [1, true]]);
      expect(qualifiers.status).toBe('tie');
      expect(qualifiers.qualified).toEqual([]);
      expect(qualifiers.tied.sort()).toEqual([a, b, c].sort());
    } finally {
      await cleanup();
    }
  });
});
