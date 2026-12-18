import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { createTestDatabase } from '../../../lib/test-db.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import { tournaments } from '../../tournament/schema.js';
import { players } from '../../registration/schema.js';
import { matches } from '../../scoring/schema.js';
import { auditEntries } from '../../audit/schema.js';
import { divisions } from '../schema.js';
import { groups, groupMemberships } from '../group-schema.js';
import { createDivisionsRoutes } from '../routes.js';

/** #821: the lock is refused while a group holds 0 or 1 players (DIV-008 Default). */

const NAMES = ['Jozef Horváth', 'Mária Kováčová', 'Peter Novák', 'Lucia Szabová', 'Martin Tóth', 'Zuzana Balážová'];

/** A started division whose groups hold `sizes` players each (unlocked), every active player placed. */
async function seed(sizes: number[]) {
  const t = await createTestDatabase();
  const { db } = t;
  await db.insert(tournaments).values({
    id: 'current', name: 'Rally', date: '2026-12-29', venue: 'Bratislava', status: 'Running', refereePinHash: 'h',
  });
  await db.insert(divisions).values({ id: 'd1', tournamentId: 'current', name: 'Muži', stage: 'started' });
  let n = 0;
  for (const [gi, size] of sizes.entries()) {
    const gid = `g${gi + 1}`;
    await db.insert(groups).values({ id: gid, divisionId: 'd1', name: `Skupina ${String.fromCharCode(65 + gi)}`, locked: false });
    for (let i = 0; i < size; i++) {
      const id = randomUUID();
      await db.insert(players).values({
        tournamentId: 'current', id, name: `${NAMES[n % NAMES.length]} ${n}`, age: 30, sex: 'M', divisionId: 'd1', personalTokenHash: `test-token-not-real-${n}`,
      });
      await db.insert(groupMemberships).values({ id: randomUUID(), groupId: gid, playerId: id, position: i + 1 });
      n++;
    }
  }
  const app = new Hono();
  app.route('/api/divisions', createDivisionsRoutes(db));
  registerErrorHandlers(app);
  const lock = async () => {
    const res = await app.request('/api/divisions/d1/lock', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-request-id': randomUUID() },
      body: JSON.stringify({}),
    });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  return { ...t, lock };
}

async function expectNothingLocked(db: Awaited<ReturnType<typeof seed>>['db']) {
  const [div] = await db.select().from(divisions).where(eq(divisions.id, 'd1'));
  expect(div!.stage).toBe('started');
  expect((await db.select().from(groups).where(eq(groups.divisionId, 'd1'))).every((g) => !g.locked)).toBe(true);
  expect(await db.select().from(matches).where(eq(matches.divisionId, 'd1'))).toHaveLength(0);
  expect(await db.select().from(auditEntries).where(eq(auditEntries.what, 'division.lock_groups'))).toHaveLength(0);
}

describe('DIV-008 Default (#821): the groups do not lock while a group holds 0 or 1 players', () => {
  it('DIV-008 AC1 Default: a group of one player refuses the lock with 409 INVALID_STATE field groupSize; nothing is locked or created', async () => {
    const t = await seed([3, 1]);
    try {
      const res = await t.lock();
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({ code: 'INVALID_STATE', field: 'groupSize' });
      expect(JSON.stringify(res.body)).not.toMatch(/Skupina|Horváth|Kováčová/);
      await expectNothingLocked(t.db);
    } finally {
      await t.cleanup();
    }
  });

  it('DIV-008 AC1 Default: an empty group refuses the lock with 409 field groupSize', async () => {
    const t = await seed([3, 3, 0]);
    try {
      const res = await t.lock();
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({ code: 'INVALID_STATE', field: 'groupSize' });
      await expectNothingLocked(t.db);
    } finally {
      await t.cleanup();
    }
  });

  it('DIV-008 AC1 Default: groups of exactly two players lock and each gets its one match (boundary)', async () => {
    const t = await seed([2, 2]);
    try {
      const res = await t.lock();
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ matchesCount: 2 });
      const [div] = await t.db.select().from(divisions).where(eq(divisions.id, 'd1'));
      expect(div!.stage).toBe('group_stage');
    } finally {
      await t.cleanup();
    }
  });
});
