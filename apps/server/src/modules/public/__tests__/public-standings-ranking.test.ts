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
  if (memberIds.length > 0) await db.insert(groupMemberships).values(memberIds.map((playerId, i) => ({ id: `${id}-m${i}`, groupId: id, playerId, position: i + 1 })));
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

type Row = { name: string; position: number; tied: boolean };
async function standingsOf(db: Db) {
  const { res, body } = await get(db, '/api/public/standings');
  expect(res.status).toBe(200);
  const division = body.divisions.find((x: { id: string }) => x.id === 'd-m');
  return { rows: division.groups[0].standings as Row[], qualifiers: division.qualifiers as { status: string; qualified: string[]; tied: string[] } };
}

// Synthetic Slovak names only (docs/05-slovak.md).
const NAMES = ['Jozef Hruška', 'Martin Tomčík', 'Ján Vlček', 'Peter Novák'];

describe('RUL-008: the public group table and its cut line follow one ranking (owner revised order of 2026-12-19)', () => {
  it('RUL-008 AC1 / AC2 / AC5: win percentage first, head-to-head for the level pair, and the cut line takes the first two of the table', async () => {
    // The earlier default order, stored before 2026-12-19, reads as today's default (item 2 Default).
    for (const settings of ['{}', JSON.stringify({ tiebreakOrder: ['matches_won', 'set_diff', 'point_diff', 'head_to_head'] })]) {
      const { db, cleanup } = await createTestDatabase();
      try {
        await seedBase(db, settings);
        const id = await addPlayers(db, NAMES);
        const [a, b, c, d] = NAMES.map((n) => id.get(n)!);
        await addGroup(db, 'g-a', 'd-m', 'Skupina A', [a!, b!, c!, d!]);
        // A second (empty) group: a division of one group this small has no bracket and so no cut line (DIV-005 item 5).
        await addGroup(db, 'g-b', 'd-m', 'Skupina B', []);
        // a beat c and d (2 of 2); b beat d 2-0 but lost to c 1-2 (1 of 2, +0 sets); c beat b, lost to a (1 of 2, -1 set).
        // b has the better set difference, but c beat b: head-to-head comes first, so c is second.
        await addMatch(db, { divisionId: 'd-m', groupId: 'g-a', a: a!, b: c!, winner: a!, sets: [[11, 5], [11, 5]] });
        await addMatch(db, { divisionId: 'd-m', groupId: 'g-a', a: a!, b: d!, winner: a!, sets: [[11, 5], [11, 5]] });
        await addMatch(db, { divisionId: 'd-m', groupId: 'g-a', a: b!, b: d!, winner: b!, sets: [[11, 5], [11, 5]] });
        await addMatch(db, { divisionId: 'd-m', groupId: 'g-a', a: c!, b: b!, winner: c!, sets: [[11, 9], [9, 11], [11, 9]] });
        await addMatch(db, { divisionId: 'd-m', groupId: 'g-a', a: a!, b: b!, status: 'scheduled' }); // still to play
        await addMatch(db, { divisionId: 'd-m', groupId: 'g-a', a: c!, b: d!, status: 'scheduled' });
        const { rows, qualifiers } = await standingsOf(db);
        expect(rows.map((r) => [r.name, r.position, r.tied]), settings).toEqual([
          ['Jozef Hruška', 1, false],
          ['Ján Vlček', 2, false],
          ['Martin Tomčík', 3, false],
          ['Peter Novák', 4, false],
        ]);
        expect(qualifiers.status).toBe('provisional');
        expect(qualifiers.qualified.sort()).toEqual([a, c].sort());
        expect(qualifiers.tied).toEqual([]);
      } finally {
        await cleanup();
      }
    }
  });

  it('RUL-008 AC3 / AC5: three level on win percentage: the mini-table puts one first, and their own match separates the two it leaves level', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedBase(db);
      const id = await addPlayers(db, NAMES);
      const [a, b, c, d] = NAMES.map((n) => id.get(n)!);
      await addGroup(db, 'g-a', 'd-m', 'Skupina A', [a!, b!, c!, d!]);
      const match = (w: string, l: string, sets: Array<[number, number]>) =>
        addMatch(db, { divisionId: 'd-m', groupId: 'g-a', a: w, b: l, winner: w, bestOf: 5, sets });
      // a > b 3-1, b > c 3-2, c > a 3-0; each beats d 3-0: all three 2 of 3. Among them c is +2 on sets; a and b are both -1 on
      // sets and -3 on points, and a beat b.
      await match(a!, b!, [[11, 9], [11, 9], [7, 11], [11, 6]]);
      await match(b!, c!, [[11, 9], [11, 9], [9, 11], [8, 11], [11, 8]]);
      await match(c!, a!, [[11, 8], [11, 8], [11, 9]]);
      await match(a!, d!, [[11, 9], [11, 9], [11, 9]]);
      await match(b!, d!, [[11, 9], [11, 9], [11, 9]]);
      await match(c!, d!, [[11, 9], [11, 9], [11, 9]]);
      const { rows } = await standingsOf(db);
      expect(rows.map((r) => [r.name, r.position, r.tied])).toEqual([
        ['Ján Vlček', 1, false],
        ['Jozef Hruška', 2, false],
        ['Martin Tomčík', 3, false],
        ['Peter Novák', 4, false],
      ]);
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
      // A second (empty) group: a division of one group this small has no bracket and so no cut line (DIV-005 item 5).
      await addGroup(db, 'g-b', 'd-m', 'Skupina B', []);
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

describe('DSH-004 AC5: the matches the group table counts', () => {
  it('DSH-004 AC5: a walkover is played by both players and a cancelled match by nobody, so played = won + lost', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedBase(db);
      const id = await addPlayers(db, NAMES);
      const [a, b, c] = NAMES.map((n) => id.get(n)!);
      await addGroup(db, 'g-a', 'd-m', 'Skupina A', [a!, b!, c!]);
      await addMatch(db, { divisionId: 'd-m', groupId: 'g-a', a: a!, b: b!, status: 'walkover', winner: a! });
      await addMatch(db, { divisionId: 'd-m', groupId: 'g-a', a: a!, b: c!, status: 'cancelled' });
      await addMatch(db, { divisionId: 'd-m', groupId: 'g-a', a: b!, b: c!, winner: c!, sets: [[5, 11], [5, 11]] });
      const { rows } = await standingsOf(db);
      const counts = Object.fromEntries(
        (rows as unknown as Array<{ name: string; played: number; lost: number; won: number }>).map((r) => [r.name, [r.played, r.won, r.lost]]),
      );
      expect(counts).toEqual({ 'Jozef Hruška': [1, 1, 0], 'Martin Tomčík': [2, 0, 2], 'Ján Vlček': [1, 1, 0] });
    } finally {
      await cleanup();
    }
  });
});
