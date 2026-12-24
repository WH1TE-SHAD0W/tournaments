import { randomUUID } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { tournaments } from '../../tournament/schema.js';
import { divisions } from '../../divisions/schema.js';
import { groups, groupMemberships } from '../../divisions/group-schema.js';
import { players } from '../../registration/schema.js';
import { matches, games } from '../../scoring/schema.js';
import { publicStandingsSchema } from '../schemas.js';
import { expectPublicResponse } from './public-fields.js';

type Db = Awaited<ReturnType<typeof createTestDatabase>>['db'];
type Rule = { qualifiersMode?: 'per_group' | 'total'; qualifiersCount?: number; stage?: 'group_stage' | 'playoffs' };

const NAMES = ['Jozef Horváth', 'Mária Kováčová', 'Peter Novák', 'Lucia Szabová', 'Martin Tóth', 'Zuzana Balážová', 'Ján Varga', 'Katarína Molnárová'];

async function seed(db: Db, rule: Rule) {
  await db.insert(tournaments).values({ id: 'current',
    name: 'Rally', date: '2026-12-29', venue: 'Bratislava', status: 'Running', settings: '{}',
    registrationKeyHash: 'h', refereePinHash: 'h', pinVersion: 1,
  });
  await db.insert(divisions).values({
    id: 'd-1', tournamentId: 'current', name: 'Muži', stage: rule.stage ?? 'group_stage',
    qualifiersMode: rule.qualifiersMode ?? 'per_group', qualifiersCount: rule.qualifiersCount ?? 2,
  });
}

/** `count` players per group, named from the sample names with the group's letter (synthetic). */
async function addGroups(db: Db, groupCount: number, size: number): Promise<string[][]> {
  const out: string[][] = [];
  for (let g = 0; g < groupCount; g++) {
    const letter = String.fromCharCode(65 + g);
    const rows = await db.insert(players).values(Array.from({ length: size }, (_, i) => ({ tournamentId: 'current',
      name: `${NAMES[i % NAMES.length]} ${letter}`, age: 30, sex: 'M', personalTokenHash: `token-${letter}-${i}`,
    }))).returning();
    const ids = rows.map((r) => r.id);
    await db.insert(groups).values({ id: `g-${letter}`, divisionId: 'd-1', name: `Skupina ${letter}`, locked: true });
    await db.insert(groupMemberships).values(ids.map((playerId, i) => ({ id: `g-${letter}-m${i}`, groupId: `g-${letter}`, playerId, position: i + 1 })));
    out.push(ids);
  }
  return out;
}

/** Player i beats player j when i < j, 2-0; `loserPoints(i, j)` sets the loser's points in both sets. */
async function playRoundRobin(db: Db, groupId: string, ids: string[], loserPoints: (i: number, j: number) => number, skip = 0) {
  let n = 0;
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const id = randomUUID();
      const unfinished = n++ < skip;
      await db.insert(matches).values({
        id, divisionId: 'd-1', groupId, round: 1, playerAId: ids[i]!, playerBId: ids[j]!, bestOf: 3,
        status: unfinished ? 'scheduled' : 'completed', winnerId: unfinished ? null : ids[i]!,
      });
      if (unfinished) continue;
      const p = loserPoints(i, j);
      await db.insert(games).values([1, 2].map((index) => ({ id: randomUUID(), matchId: id, index, pointsA: 11, pointsB: p, endedAt: new Date('2026-12-29T10:00:00Z') })));
    }
  }
}

async function standings(db: Db) {
  const res = await createApp({ db }).request('/api/public/standings');
  const text = await res.text();
  const body = JSON.parse(text);
  expect(res.status).toBe(200);
  expectPublicResponse(body, publicStandingsSchema);
  return { body, text, division: body.divisions[0] as { qualifiers: { mode: string; count: number; status: string; qualified: string[]; tied: string[] } } };
}

describe('DSH-004 AC2 / BRK-002 item 2: the public standings carry the cut line', () => {
  it('DSH-004 AC2: per group, the top two of each group go through, with the rule and a final status', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db, {});
      const [a, b] = await addGroups(db, 2, 4);
      await playRoundRobin(db, 'g-A', a!, () => 5);
      await playRoundRobin(db, 'g-B', b!, () => 5);
      const { division } = await standings(db);
      expect(division.qualifiers).toMatchObject({ mode: 'per_group', count: 2, status: 'final', tied: [] });
      expect([...division.qualifiers.qualified].sort()).toEqual([a![0], a![1], b![0], b![1]].sort());
    } finally {
      await cleanup();
    }
  });

  it('DSH-004 AC2: while group matches are unfinished the line follows the table and is marked provisional', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db, {});
      const [a] = await addGroups(db, 1, 4);
      // A second (empty) group: a division of one group this small has no bracket and so no cut line (DIV-005 item 5).
      await db.insert(groups).values({ id: 'g-B', divisionId: 'd-1', name: 'Skupina B', locked: true });
      await playRoundRobin(db, 'g-A', a!, () => 5, 2);
      const { division } = await standings(db);
      expect(division.qualifiers.status).toBe('provisional');
      expect(division.qualifiers.qualified).toHaveLength(2);
    } finally {
      await cleanup();
    }
  });

  it('BRK-002 item 2 / RUL-009: 15 players in 3 groups of 5 with a total of 8 send 3, 3 and 2 (owner example, 2026-12-18)', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db, { qualifiersMode: 'total', qualifiersCount: 8 });
      const groupIds = await addGroups(db, 3, 5);
      // The third-placed players (index 2) differ only on point difference: their wins are 11-1, 11-2, 11-3 by group.
      for (const [g, ids] of groupIds.entries()) {
        await playRoundRobin(db, `g-${String.fromCharCode(65 + g)}`, ids, (i) => (i === 2 ? g + 1 : 5));
      }
      const { division } = await standings(db);
      expect(division.qualifiers).toMatchObject({ mode: 'total', count: 8, status: 'final', tied: [] });
      const q = new Set(division.qualifiers.qualified);
      expect(q.size).toBe(8);
      expect(groupIds.map((ids) => ids.filter((id) => q.has(id)).length)).toEqual([3, 3, 2]);
      expect(q.has(groupIds[2]![2]!)).toBe(false);
    } finally {
      await cleanup();
    }
  });

  it('BRK-002 item 2 / BRK-003: a tie for the last spot is returned as tied players, not as qualifiers, with status tie', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db, { qualifiersMode: 'total', qualifiersCount: 3 });
      const [a, b] = await addGroups(db, 2, 3);
      // identical groups: the two second-placed players are level on everything and have not met
      await playRoundRobin(db, 'g-A', a!, () => 5);
      await playRoundRobin(db, 'g-B', b!, () => 5);
      const { division } = await standings(db);
      expect(division.qualifiers.status).toBe('tie');
      expect([...division.qualifiers.qualified].sort()).toEqual([a![0], b![0]].sort());
      expect([...division.qualifiers.tied].sort()).toEqual([a![1], b![1]].sort());
    } finally {
      await cleanup();
    }
  });

  it('BRK-002 item 2: after the bracket is confirmed the qualifiers are the players of the playoff matches', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db, { stage: 'playoffs' });
      const [a] = await addGroups(db, 1, 4);
      await playRoundRobin(db, 'g-A', a!, () => 5);
      await db.insert(matches).values({ id: randomUUID(), divisionId: 'd-1', stage: 'playoff', round: 1, playerAId: a![0]!, playerBId: a![1]!, bestOf: 3, status: 'scheduled' });
      const { division } = await standings(db);
      expect(division.qualifiers.status).toBe('final');
      expect([...division.qualifiers.qualified].sort()).toEqual([a![0], a![1]].sort());
    } finally {
      await cleanup();
    }
  });

  it('DSH-004 AC2: a division with no locked group has no line, and the standings still answer', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db, {});
      const { body, division } = await standings(db);
      expect(division.qualifiers).toMatchObject({ status: 'none', qualified: [], tied: [] });
      expect(body.divisions[0].groups).toEqual([]);
    } finally {
      await cleanup();
    }
  });

  it('PRV-001: the cut line adds no seed, draw, decider, status of a player or private field', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db, { qualifiersMode: 'total', qualifiersCount: 3 });
      const [a, b] = await addGroups(db, 2, 3);
      await playRoundRobin(db, 'g-A', a!, () => 5);
      await playRoundRobin(db, 'g-B', b!, () => 5);
      const { text, division } = await standings(db);
      expect(Object.keys(division.qualifiers).sort()).toEqual(['count', 'everyone', 'mode', 'qualified', 'status', 'tied']);
      for (const word of ['"seed', 'draw', 'decider', 'withdrawn', 'token-', '"age"', '"sex"']) expect(text).not.toContain(word);
    } finally {
      await cleanup();
    }
  });
});
