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
      personalTokenHash: `token-${divId}-${i}`,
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

describe('DIV-005 item 3: small-division choice', () => {
  it('DIV-005 AC3: stores the choice on a division under 6 players, lists it, and audits it', async () => {
    const { db, cleanup, divId, app } = await setup(5);
    try {
      const res = await patch(app, divId, 'req-small-1', { smallDivisionChoice: 'one_group' });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { smallDivisionChoice: string | null };
      expect(body.smallDivisionChoice).toBe('one_group');

      const [row] = await db.select().from(divisions).where(eq(divisions.id, divId));
      expect(row.smallDivisionChoice).toBe('one_group');

      const list = (await (await app.request('/api/divisions')).json()) as Array<{ id: string; smallDivisionChoice: string | null }>;
      expect(list.find((d) => d.id === divId)?.smallDivisionChoice).toBe('one_group');

      const audits = await db.select().from(auditEntries);
      expect(audits.filter((a) => a.what === 'division.small_choice')).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });

  it('DIV-005 AC3 (#1321): straight_to_bracket is no longer offered: the PATCH answers 400 and stores nothing', async () => {
    const { db, cleanup, divId, app } = await setup(5);
    try {
      const res = await patch(app, divId, 'req-small-straight', { smallDivisionChoice: 'straight_to_bracket' });
      expect(res.status).toBe(400);
      expect((await res.json()) as { code: string; field?: string }).toMatchObject({ code: 'VALIDATION_ERROR', field: 'smallDivisionChoice' });
      const [row] = await db.select().from(divisions).where(eq(divisions.id, divId));
      expect(row.smallDivisionChoice).toBeNull();
      expect((await db.select().from(auditEntries)).filter((a) => a.what === 'division.small_choice')).toHaveLength(0);
    } finally {
      await cleanup();
    }
  });

  it('DIV-005 AC3: refuses the choice with 6 or more active players and stores nothing', async () => {
    const { db, cleanup, divId, app } = await setup(6);
    try {
      const res = await patch(app, divId, 'req-small-6', { smallDivisionChoice: 'one_group' });
      expect(res.status).toBe(409);
      const body = (await res.json()) as { code: string; field?: string };
      expect(body.code).toBe('INVALID_STATE');
      expect(body.field).toBe('smallDivisionChoice');
      const [row] = await db.select().from(divisions).where(eq(divisions.id, divId));
      expect(row.smallDivisionChoice).toBeNull();
    } finally {
      await cleanup();
    }
  });

  it('DIV-005 AC3: refuses the choice once the division has locked groups', async () => {
    const { db, cleanup, divId, app } = await setup(4);
    try {
      await db.insert(groups).values({ id: randomUUID(), divisionId: divId, name: 'Skupina A', pinned: false, locked: true });
      const res = await patch(app, divId, 'req-small-locked', { smallDivisionChoice: 'one_group' });
      expect(res.status).toBe(409);
      expect(((await res.json()) as { code: string }).code).toBe('MATCH_LOCKED');
    } finally {
      await cleanup();
    }
  });

  it('DIV-005 AC3: one_group draws every active player into one group', async () => {
    const { db, cleanup, divId, app } = await setup(5);
    try {
      await patch(app, divId, 'req-small-one', { smallDivisionChoice: 'one_group' });
      await createDivisionsService().runDivisionDraw(db, divId, {}, 'admin@example.test');
      const divGroups = await db.select().from(groups).where(eq(groups.divisionId, divId));
      expect(divGroups).toHaveLength(1);
      const members = await db.select().from(groupMemberships).where(eq(groupMemberships.groupId, divGroups[0].id));
      expect(members).toHaveLength(5);
    } finally {
      await cleanup();
    }
  });

  it('DIV-005 AC3 (#1321): a stored straight_to_bracket is ignored; the draw makes one group with every player', async () => {
    const { db, cleanup, divId } = await setup(5);
    try {
      await db.update(divisions).set({ smallDivisionChoice: 'straight_to_bracket' }).where(eq(divisions.id, divId));
      await createDivisionsService().runDivisionDraw(db, divId, {}, 'admin@example.test');
      const divGroups = await db.select().from(groups).where(eq(groups.divisionId, divId));
      expect(divGroups).toHaveLength(1);
      expect(await db.select().from(groupMemberships).where(eq(groupMemberships.groupId, divGroups[0].id))).toHaveLength(5);
    } finally {
      await cleanup();
    }
  });
  it('DIV-005 AC3 & PLT-001 AC2: a repeated request id replays the first answer and writes no second audit entry', async () => {
    const { db, cleanup, divId, app } = await setup(5);
    try {
      const first = await patch(app, divId, 'req-small-replay', { smallDivisionChoice: 'one_group' });
      const second = await patch(app, divId, 'req-small-replay', { smallDivisionChoice: 'one_group' });
      expect(first.status).toBe(200);
      expect(second.status).toBe(200);
      const audits = await db.select().from(auditEntries);
      expect(audits.filter((a) => a.what === 'division.small_choice')).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });

  it('DIV-005 AC3: null clears the saved choice and the clear is audited', async () => {
    const { db, cleanup, divId, app } = await setup(5);
    try {
      await patch(app, divId, 'req-small-set', { smallDivisionChoice: 'one_group' });
      const cleared = await patch(app, divId, 'req-small-clear', { smallDivisionChoice: null });
      expect(cleared.status).toBe(200);
      expect(((await cleared.json()) as { smallDivisionChoice: string | null }).smallDivisionChoice).toBeNull();
      const [row] = await db.select().from(divisions).where(eq(divisions.id, divId));
      expect(row.smallDivisionChoice).toBeNull();
      const audits = await db.select().from(auditEntries);
      expect(audits.filter((a) => a.what === 'division.small_choice')).toHaveLength(2);
    } finally {
      await cleanup();
    }
  });

  it('DIV-005 AC3 (#1321): a division under 6 players always starts into one group, whatever its group count or stored choice', async () => {
    const { db, cleanup, divId } = await setup(5);
    try {
      await db.update(divisions).set({ smallDivisionChoice: 'straight_to_bracket', groupCount: 2 }).where(eq(divisions.id, divId));
      const started = await createDivisionsService().startDivision(db, divId, {}, 'admin@example.test');
      expect(started.groups).toHaveLength(1);
      expect(started.memberships).toHaveLength(5);
      const [row] = await db.select().from(divisions).where(eq(divisions.id, divId));
      expect(row.stage).toBe('started');
      expect(row.startTime).not.toBeNull();
    } finally {
      await cleanup();
    }
  });
  it('DIV-005 AC3 (#1321): a division of 6 players with a stored legacy straight_to_bracket starts into groups and the start clears it', async () => {
    const { db, cleanup, divId } = await setup(6);
    try {
      // The choice was saved under 6 players; the PATCH refuses it from 6 on, so it is set here directly.
      await db.update(divisions).set({ smallDivisionChoice: 'straight_to_bracket' }).where(eq(divisions.id, divId));
      const started = await createDivisionsService().startDivision(db, divId, {}, 'admin@example.test');
      expect(started.groups.length).toBeGreaterThan(0);
      const [row] = await db.select().from(divisions).where(eq(divisions.id, divId));
      expect(row.stage).toBe('started');
      // The choice no longer applies, so the start clears it (the screens follow the groups).
      expect(row.smallDivisionChoice).toBeNull();
    } finally {
      await cleanup();
    }
  });

  it('BRK-001 AC4 (#1321): the stage route never moves a small division with a stored straight_to_bracket to its playoffs', async () => {
    const { db, cleanup, divId } = await setup(4);
    try {
      // A legacy stored choice (the PATCH no longer accepts it, #1321) is set directly.
      await db.update(divisions).set({ smallDivisionChoice: 'straight_to_bracket' }).where(eq(divisions.id, divId));
      await createDivisionsService().startDivision(db, divId, {}, 'admin@example.test');
      await expect(createDivisionsService().updateDivisionStage(db, divId, { stage: 'playoffs' }, 'admin@example.test')).rejects.toMatchObject({
        status: 409,
        code: 'INVALID_STATE',
        field: 'stage',
      });
      const [row] = await db.select().from(divisions).where(eq(divisions.id, divId));
      expect(row.stage).toBe('started');
    } finally {
      await cleanup();
    }
  });


  it('DIV-005 AC3 (#1321): a stored straight_to_bracket no longer refuses placing a player before the draw', async () => {
    const { db, cleanup, divId } = await setup(5);
    try {
      await db.update(divisions).set({ smallDivisionChoice: 'straight_to_bracket' }).where(eq(divisions.id, divId));
      const [player] = await db.select().from(players).where(eq(players.divisionId, divId)).limit(1);
      await createDivisionsService().placePlayerInGroup(db, divId, { playerId: player.id, groupNumber: 1 }, 'admin@example.test');
      expect(await db.select().from(groups).where(eq(groups.divisionId, divId))).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });
  it('DIV-005 AC3: the size preview shows one group for one_group', async () => {
    const { cleanup, divId, app } = await setup(5);
    try {
      // Rules give one group for 3 to 5 players at any target (no group under 3), so the preview is one group with or without the choice.
      await patch(app, divId, 'req-small-size-choice', { smallDivisionChoice: 'one_group' });
      const after = (await (await app.request(`/api/divisions/${divId}/group-sizes`)).json()) as { groupSizes: number[]; smallDivisionChoice: string };
      expect(after.groupSizes).toEqual([5]);
      expect(after.smallDivisionChoice).toBe('one_group');
    } finally {
      await cleanup();
    }
  });

  it('DIV-005 AC3: a placement made before the choice is kept as one group when one_group is drawn', async () => {
    const { db, cleanup, divId, app } = await setup(5);
    try {
      const [player] = await db.select().from(players).where(eq(players.divisionId, divId)).limit(1);
      await createDivisionsService().placePlayerInGroup(db, divId, { playerId: player.id, groupNumber: 1 }, 'admin@example.test');
      const beforeChoice = await db.select().from(groups).where(eq(groups.divisionId, divId));
      expect(beforeChoice.length).toBeGreaterThan(0);
      await patch(app, divId, 'req-small-placed-first', { smallDivisionChoice: 'one_group' });
      await createDivisionsService().runDivisionDraw(db, divId, {}, 'admin@example.test');
      const afterDraw = await db.select().from(groups).where(eq(groups.divisionId, divId));
      expect(afterDraw).toHaveLength(1);
      const members = await db.select().from(groupMemberships).where(eq(groupMemberships.groupId, afterDraw[0].id));
      expect(members).toHaveLength(5);
    } finally {
      await cleanup();
    }
  });
});
