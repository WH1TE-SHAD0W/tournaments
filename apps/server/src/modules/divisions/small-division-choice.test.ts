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
    await db.insert(players).values({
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
      const res = await patch(app, divId, 'req-small-1', { smallDivisionChoice: 'straight_to_bracket' });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { smallDivisionChoice: string | null };
      expect(body.smallDivisionChoice).toBe('straight_to_bracket');

      const [row] = await db.select().from(divisions).where(eq(divisions.id, divId));
      expect(row.smallDivisionChoice).toBe('straight_to_bracket');

      const list = (await (await app.request('/api/divisions')).json()) as Array<{ id: string; smallDivisionChoice: string | null }>;
      expect(list.find((d) => d.id === divId)?.smallDivisionChoice).toBe('straight_to_bracket');

      const audits = await db.select().from(auditEntries);
      expect(audits.filter((a) => a.what === 'division.small_choice')).toHaveLength(1);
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

  it('DIV-005 AC3: straight_to_bracket refuses group generation cleanly and creates no groups', async () => {
    const { db, cleanup, divId, app } = await setup(5);
    try {
      await patch(app, divId, 'req-small-straight', { smallDivisionChoice: 'straight_to_bracket' });
      await expect(createDivisionsService().runDivisionDraw(db, divId, {}, 'admin@example.test')).rejects.toMatchObject({
        status: 409,
        code: 'INVALID_STATE',
      });
      const divGroups = await db.select().from(groups).where(eq(groups.divisionId, divId));
      expect(divGroups).toHaveLength(0);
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
});
