import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { createTestDatabase } from '../../lib/test-db.js';
import { registerErrorHandlers } from '../../lib/errors.js';
import { tournaments } from '../tournament/schema.js';
import { players } from '../registration/schema.js';
import { auditEntries } from '../audit/schema.js';
import { divisions } from './schema.js';
import { groups, groupMemberships } from './group-schema.js';
import { createDivisionsService } from './service.js';
import { createDivisionsRoutes } from './routes.js';

/**
 * DIV-005 items 3, 5 and 7 (#1498): one group under 6 players, and the organiser's choice whether one group is followed
 * by a bracket (`divisions.one_group_playoff`). What the choice does to the bracket is in ../playoffs/one-group-playoff.test.ts.
 */
async function setup(playerCount: number) {
  const { db, cleanup } = await createTestDatabase();
  await db.insert(tournaments).values({
    id: 'current',
    name: 'Slovak Open 2026',
    date: '2026-12-29',
    venue: 'Bratislava',
    status: 'Running',
    refereePinHash: 'dummyhash',
  });
  const divId = randomUUID();
  await createDivisionsService().createDivision(db, {
    id: divId,
    tournamentId: 'current',
    name: 'Malá divízia',
    minAge: 0,
    maxAge: 120,
    sexRule: 'any',
    groupSize: 4,
    qualifiersCount: 2,
    bracketMode: 'byes',
    tieDecider: 'head_to_head',
    bestOfOverrides: '{}',
    stage: 'pool',
  });
  for (let i = 1; i <= playerCount; i++) {
    await db.insert(players).values({ tournamentId: 'current',
      id: randomUUID(),
      name: `Hráč ${i}`,
      age: 30,
      sex: 'M',
      divisionId: divId,
      personalTokenHash: `token-${divId}-${i}`, arrivedAt: new Date(),
    });
  }
  const app = registerErrorHandlers(new Hono().route('/api/divisions', createDivisionsRoutes(db)));
  return { db, cleanup, divId, app };
}

function patch(app: { request: (p: string, i?: RequestInit) => Response | Promise<Response> }, divId: string, requestId: string, body: unknown) {
  return app.request(`/api/divisions/${divId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', 'x-request-id': requestId },
    body: JSON.stringify(body),
  });
}

const choiceOf = async (db: Awaited<ReturnType<typeof setup>>['db'], divId: string) =>
  (await db.select().from(divisions).where(eq(divisions.id, divId)))[0]!.oneGroupPlayoff;

/** The audit entries of an edit that changed the choice, as [before, after]. */
const choiceAudits = async (db: Awaited<ReturnType<typeof setup>>['db']) =>
  (await db.select().from(auditEntries))
    .filter((a) => a.what === 'division.update')
    .map((a) => [(a.before as { oneGroupPlayoff: unknown }).oneGroupPlayoff, (a.after as { oneGroupPlayoff: unknown }).oneGroupPlayoff])
    .filter(([before, after]) => before !== after);

describe('DIV-005 items 5 and 7: the one-group playoff choice', () => {
  it('DIV-005 AC5, AC7: starts automatic (null); on, off and null are stored, listed and each change is audited', async () => {
    const { db, cleanup, divId, app } = await setup(5);
    try {
      expect(await choiceOf(db, divId)).toBeNull();
      for (const value of ['on', 'off', null] as const) {
        const res = await patch(app, divId, `req-choice-${value}`, { oneGroupPlayoff: value });
        expect(res.status).toBe(200);
        expect(((await res.json()) as { oneGroupPlayoff: string | null }).oneGroupPlayoff).toBe(value);
        expect(await choiceOf(db, divId)).toBe(value);
        const list = (await (await app.request('/api/divisions')).json()) as Array<{ id: string; oneGroupPlayoff: string | null }>;
        expect(list.find((d) => d.id === divId)?.oneGroupPlayoff).toBe(value);
      }
      expect(await choiceAudits(db)).toEqual(expect.arrayContaining([[null, 'on'], ['on', 'off'], ['off', null]]));
      expect(await choiceAudits(db)).toHaveLength(3);
    } finally {
      await cleanup();
    }
  });

  it('DIV-005 AC7: the retired values and any other text are refused (400) and nothing is stored', async () => {
    const { db, cleanup, divId, app } = await setup(5);
    try {
      for (const value of ['one_group', 'straight_to_bracket', '', true]) {
        const res = await patch(app, divId, `req-bad-${String(value)}`, { oneGroupPlayoff: value });
        expect(res.status).toBe(400);
        expect(await res.json()).toMatchObject({ code: 'VALIDATION_ERROR', field: 'oneGroupPlayoff' });
      }
      expect(await choiceOf(db, divId)).toBeNull();
      expect(await choiceAudits(db)).toHaveLength(0);
    } finally {
      await cleanup();
    }
  });

  it('DIV-005 AC5: it can still be changed after the groups are locked, when the other rules are closed', async () => {
    const { db, cleanup, divId, app } = await setup(6);
    try {
      await db.insert(groups).values({ id: randomUUID(), divisionId: divId, name: 'Skupina A', pinned: false, locked: true });
      for (const stage of ['started', 'group_stage'] as const) {
        await db.update(divisions).set({ stage, oneGroupPlayoff: null }).where(eq(divisions.id, divId));
        const res = await patch(app, divId, `req-locked-${stage}`, { oneGroupPlayoff: 'on' });
        expect(res.status).toBe(200);
        expect(await choiceOf(db, divId)).toBe('on');
        // Another rule stays closed, alone or together with the choice, and then the choice is not stored either.
        for (const body of [{ groupSize: 5 }, { groupSize: 5, oneGroupPlayoff: 'off' }, {}]) {
          const refused = await patch(app, divId, `req-locked-${stage}-${JSON.stringify(body)}`, body);
          expect(refused.status).toBe(409);
          expect(await refused.json()).toMatchObject({ code: 'MATCH_LOCKED' });
        }
        expect(await choiceOf(db, divId)).toBe('on');
      }
    } finally {
      await cleanup();
    }
  });

  it('DIV-005 AC5: once the bracket is confirmed or the division is completed the change is refused (409 INVALID_STATE, oneGroupPlayoff)', async () => {
    const { db, cleanup, divId, app } = await setup(6);
    try {
      for (const stage of ['playoffs', 'completed'] as const) {
        await db.update(divisions).set({ stage }).where(eq(divisions.id, divId));
        const res = await patch(app, divId, `req-late-${stage}`, { oneGroupPlayoff: 'off' });
        expect(res.status).toBe(409);
        expect(await res.json()).toMatchObject({ code: 'INVALID_STATE', field: 'oneGroupPlayoff' });
        expect(await choiceOf(db, divId)).toBeNull();
      }
    } finally {
      await cleanup();
    }
  });

  it('DIV-005 AC5 & PLT-001 AC2: a repeated request id replays the first answer and writes no second audit entry', async () => {
    const { db, cleanup, divId, app } = await setup(5);
    try {
      const first = await patch(app, divId, 'req-replay', { oneGroupPlayoff: 'on' });
      const second = await patch(app, divId, 'req-replay', { oneGroupPlayoff: 'on' });
      expect(first.status).toBe(200);
      expect(second.status).toBe(200);
      expect((await db.select().from(auditEntries)).filter((a) => a.what === 'division.update')).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });
});

describe('DIV-005 item 3: under 6 players always one group', () => {
  it.each([null, 'on', 'off'] as const)('DIV-005 AC3 (#1321): 5 players start into one group whatever the group count, with the choice %s kept', async (choice) => {
    const { db, cleanup, divId } = await setup(5);
    try {
      await db.update(divisions).set({ oneGroupPlayoff: choice, groupCount: 2 }).where(eq(divisions.id, divId));
      const started = await createDivisionsService().startDivision(db, divId, {}, 'admin@example.test');
      expect(started.groups).toHaveLength(1);
      expect(started.memberships).toHaveLength(5);
      const [row] = await db.select().from(divisions).where(eq(divisions.id, divId));
      expect(row).toMatchObject({ stage: 'started', oneGroupPlayoff: choice });
      expect(row!.startTime).not.toBeNull();
    } finally {
      await cleanup();
    }
  });

  it('DIV-005 AC3: the draw puts every active player into one group and the size preview says so', async () => {
    const { db, cleanup, divId, app } = await setup(5);
    try {
      const sizes = (await (await app.request(`/api/divisions/${divId}/group-sizes`)).json()) as { groupSizes: number[] };
      expect(sizes.groupSizes).toEqual([5]);
      await createDivisionsService().runDivisionDraw(db, divId, {}, 'admin@example.test');
      const divGroups = await db.select().from(groups).where(eq(groups.divisionId, divId));
      expect(divGroups).toHaveLength(1);
      expect(await db.select().from(groupMemberships).where(eq(groupMemberships.groupId, divGroups[0]!.id))).toHaveLength(5);
    } finally {
      await cleanup();
    }
  });

  it('DIV-005 AC3: a player placed before the draw keeps the one group', async () => {
    const { db, cleanup, divId } = await setup(5);
    try {
      const [player] = await db.select().from(players).where(eq(players.divisionId, divId)).limit(1);
      await createDivisionsService().placePlayerInGroup(db, divId, { playerId: player!.id, groupNumber: 1 }, 'admin@example.test');
      expect(await db.select().from(groups).where(eq(groups.divisionId, divId))).toHaveLength(1);
      await createDivisionsService().runDivisionDraw(db, divId, {}, 'admin@example.test');
      const afterDraw = await db.select().from(groups).where(eq(groups.divisionId, divId));
      expect(afterDraw).toHaveLength(1);
      expect(await db.select().from(groupMemberships).where(eq(groupMemberships.groupId, afterDraw[0]!.id))).toHaveLength(5);
    } finally {
      await cleanup();
    }
  });

  it('BRK-001 AC4 (#1321): the stage route never moves a started division of one group without a bracket to its playoffs', async () => {
    const { db, cleanup, divId } = await setup(4);
    try {
      await createDivisionsService().startDivision(db, divId, {}, 'admin@example.test');
      await expect(createDivisionsService().updateDivisionStage(db, divId, { stage: 'playoffs' }, 'admin@example.test')).rejects.toMatchObject({
        status: 409,
        code: 'INVALID_STATE',
        field: 'stage',
      });
      expect((await db.select().from(divisions).where(eq(divisions.id, divId)))[0]!.stage).toBe('started');
    } finally {
      await cleanup();
    }
  });
});
