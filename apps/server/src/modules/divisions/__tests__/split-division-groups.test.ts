import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import type { Db } from '../../../lib/db.js';
import { tournaments } from '../../tournament/schema.js';
import { players } from '../../registration/schema.js';
import { auditEntries } from '../../audit/schema.js';
import { matches } from '../../scoring/schema.js';
import { divisions } from '../schema.js';
import { groups, groupMemberships } from '../group-schema.js';
import { createDivisionsService } from '../service.js';

// Synthetic players only (docs/05-slovak.md).
const NAMES = ['Ján Novák', 'Peter Horváth', 'Martin Kováč', 'Jozef Varga', 'Michal Tóth', 'Tomáš Nagy', 'Lukáš Baláž', 'Marek Szabó', 'Andrej Molnár', 'Filip Lukáč', 'Adam Kollár', 'Samuel Hudák'];

async function setup(playerCount: number) {
  const { db, cleanup } = await createTestDatabase();
  await db.insert(tournaments).values({ id: 'current', name: 'Slovenský pohár', date: '2026-12-29', venue: 'Bratislava', refereePinHash: 'dummy-hash' });
  await db.insert(divisions).values({ id: 'div-a', tournamentId: 'current', name: 'div-a', groupSize: 4 });
  const ids: string[] = [];
  for (let i = 0; i < playerCount; i++) ids.push(await addPlayer(db, i));
  return { db, cleanup, ids, service: createDivisionsService() };
}

async function addPlayer(db: Db, i: number) {
  const id = randomUUID();
  await db.insert(players).values({ tournamentId: 'current', id, name: NAMES[i % NAMES.length], age: 25, sex: 'male', divisionId: 'div-a', status: 'active', source: 'admin', personalTokenHash: `hash-${id}`, arrivedAt: new Date() });
  return id;
}

/** Membership rows of the division's groups, keyed by player. */
async function membershipsOf(db: Db, divisionId: string) {
  const gs = await db.select().from(groups).where(eq(groups.divisionId, divisionId));
  const ms = (await db.select().from(groupMemberships)).filter((m) => gs.some((g) => g.id === m.groupId));
  return new Map(ms.map((m) => [m.playerId, m]));
}

function splitInput(sourceDivisionId: string, playerIds: string[]) {
  return {
    sourceDivisionId,
    newDivision: { id: 'div-n', tournamentId: 'current', name: 'div-n', minAge: 0, maxAge: 120, sexRule: 'any' as const, groupSize: 4, qualifiersCount: 2, bracketMode: 'byes' as const, tieDecider: 'head_to_head' as const, bestOfOverrides: '{}' },
    playerIds,
  };
}

describe('DIV-003 AC1: a split takes the moved players out of the old division groups', () => {
  it('DIV-003 AC1: moved players leave their groups in the same transaction; the others stay placed', async () => {
    const { db, cleanup, ids, service } = await setup(10);
    try {
      await service.runDivisionDraw(db, 'div-a', { seed: 1 });
      const before = await membershipsOf(db, 'div-a');
      expect(before.size).toBe(10);

      await service.splitDivision(db, splitInput('div-a', [ids[0], ids[1]]));

      const after = await membershipsOf(db, 'div-a');
      expect(after.has(ids[0])).toBe(false);
      expect(after.has(ids[1])).toBe(false);
      expect(after.size).toBe(8);
      for (const id of ids.slice(2)) expect(after.get(id)?.groupId).toBe(before.get(id)?.groupId);

      const moved = await db.select().from(players).where(eq(players.id, ids[0]));
      expect(moved[0].divisionId).toBe('div-n');
    } finally {
      await cleanup();
    }
  });

  it('DIV-003 AC1: a pinned player is removed from the old group too', async () => {
    const { db, cleanup, ids, service } = await setup(10);
    try {
      await service.runDivisionDraw(db, 'div-a', { seed: 1 });
      await service.setPlayerPin(db, 'div-a', { playerId: ids[0], pinned: true });
      expect((await membershipsOf(db, 'div-a')).get(ids[0])?.pinned).toBe(true);

      await service.splitDivision(db, splitInput('div-a', [ids[0]]));

      expect((await membershipsOf(db, 'div-a')).has(ids[0])).toBe(false);
    } finally {
      await cleanup();
    }
  });

  it('DIV-003 AC1: a pre-assigned player is removed from the old group too', async () => {
    const { db, cleanup, ids, service } = await setup(10);
    try {
      await service.placePlayerInGroup(db, 'div-a', { playerId: ids[1], groupNumber: 1 });
      await service.runDivisionDraw(db, 'div-a', { seed: 1 });
      expect((await membershipsOf(db, 'div-a')).get(ids[1])?.preAssigned).toBe(true);

      await service.splitDivision(db, splitInput('div-a', [ids[1]]));

      expect((await membershipsOf(db, 'div-a')).has(ids[1])).toBe(false);
    } finally {
      await cleanup();
    }
  });

  it('DIV-003 AC1: a player in no group is moved without touching any membership', async () => {
    const { db, cleanup, ids, service } = await setup(10);
    try {
      await service.runDivisionDraw(db, 'div-a', { seed: 1 });
      const unplaced = await addPlayer(db, 10);
      const before = await membershipsOf(db, 'div-a');

      await service.splitDivision(db, splitInput('div-a', [unplaced]));

      const after = await membershipsOf(db, 'div-a');
      expect(after.size).toBe(before.size);
      for (const id of ids) expect(after.get(id)?.groupId).toBe(before.get(id)?.groupId);
      const [moved] = await db.select().from(players).where(eq(players.id, unplaced));
      expect(moved.divisionId).toBe('div-n');
    } finally {
      await cleanup();
    }
  });

  it('DIV-003 AC1: a split before the draw moves players that have no groups yet and creates no matches', async () => {
    const { db, cleanup, ids, service } = await setup(10);
    try {
      await service.splitDivision(db, splitInput('div-a', [ids[0]]));

      expect((await membershipsOf(db, 'div-a')).size).toBe(0);
      expect((await db.select().from(matches)).length).toBe(0);
      const [moved] = await db.select().from(players).where(eq(players.id, ids[0]));
      expect(moved.divisionId).toBe('div-n');
    } finally {
      await cleanup();
    }
  });
});

describe('DIV-003 AC3: the split writes an audit entry that names the moved players', () => {
  it('DIV-003 AC3: division.split records the moved player ids and how many group places were removed', async () => {
    const { db, cleanup, ids, service } = await setup(10);
    try {
      await service.runDivisionDraw(db, 'div-a', { seed: 1 });
      await service.setPlayerPin(db, 'div-a', { playerId: ids[0], pinned: true });

      await service.splitDivision(db, splitInput('div-a', [ids[0], ids[2]]), 'admin@example.test');

      const entry = (await db.select().from(auditEntries)).find((a) => a.what === 'division.split');
      expect(entry).toBeDefined();
      expect(entry?.who).toBe('admin@example.test');
      const after = entry?.after as { movedPlayerIds: string[]; removedGroupMemberships: number };
      expect(after.movedPlayerIds).toEqual([ids[0], ids[2]]);
      expect(after.removedGroupMemberships).toBe(2);
    } finally {
      await cleanup();
    }
  });
});
