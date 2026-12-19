import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Hono, type MiddlewareHandler } from 'hono';
import { eq } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import { tournaments } from '../../tournament/schema.js';
import { auditEntries } from '../../audit/schema.js';
import { players } from '../../registration/schema.js';
import { divisions } from '../schema.js';
import { groups, groupMemberships } from '../group-schema.js';
import { createDivisionsRoutes } from '../routes.js';

// PLT-001 AC1 (#1208): the divisions routes read only the zod-validated body and query. An invalid
// body, malformed JSON, a form body and an empty body each answer 400 VALIDATION_ERROR (never 500),
// and nothing is written.

type Db = Awaited<ReturnType<typeof createTestDatabase>>['db'];

const D = '/api/admin/divisions';

const asAdmin: MiddlewareHandler = async (c, next) => {
  c.set('user' as never, { email: 'admin1@example.test' } as never);
  await next();
};

/** A tournament with one division `d1` (group size 3, 1 qualifier, play-in, sets difference) and three players. */
async function seed(db: Db): Promise<string[]> {
  await db.insert(tournaments).values({
    id: 'current', name: 'Rally — Slovenský pohár', date: '2026-12-29', venue: 'Bratislava', status: 'Draft', refereePinHash: 'test-hash',
  });
  await db.insert(divisions).values({
    id: 'd1', tournamentId: 'current', name: 'Muži', groupSize: 3, qualifiersCount: 1, bracketMode: 'play_in', tieDecider: 'sets_diff',
  });
  const rows = await db.insert(players).values(
    ['Jozef Horváth', 'Mária Kováčová', 'Peter Novák'].map((name, i) => ({
      tournamentId: 'current', name, age: 20 + i, sex: 'M', status: 'active' as const, source: 'admin' as const, divisionId: 'd1',
      personalTokenHash: `test-token-not-real-${randomUUID()}`,
    })),
  ).returning({ id: players.id });
  return rows.map((r) => r.id);
}

function appFor(db: Db) {
  return registerErrorHandlers(new Hono().use('*', asAdmin).route(D, createDivisionsRoutes(db)));
}

let n = 0;
function send(app: ReturnType<typeof appFor>, method: string, path: string, body?: string, contentType = 'application/json') {
  const headers: Record<string, string> = { 'x-request-id': `validated-input-${++n}` };
  if (body !== undefined) headers['content-type'] = contentType;
  return app.request(path, { method, headers, body });
}

async function expectValidationError(res: Response) {
  const text = await res.text();
  expect(res.status, text).toBe(400);
  expect(JSON.parse(text).code).toBe('VALIDATION_ERROR');
}

async function snapshot(db: Db) {
  return {
    divisions: await db.select().from(divisions),
    groups: (await db.select().from(groups)).length,
    memberships: (await db.select().from(groupMemberships)).length,
    players: await db.select().from(players),
    audit: (await db.select().from(auditEntries)).length,
  };
}

describe('PLT-001 AC1: the divisions routes read only validated input', () => {
  let db: Db;
  let cleanup: () => Promise<void>;
  let app: ReturnType<typeof appFor>;

  beforeAll(async () => {
    ({ db, cleanup } = await createTestDatabase());
    await seed(db);
    app = appFor(db);
  }, 60_000);
  afterAll(async () => { await cleanup(); });

  // [requirement IDs, method, path, a body that fails its schema]
  const routes: Array<[string, string, string, string]> = [
    ['DIV-003', 'POST', D, JSON.stringify({ id: '' })],
    ['DIV-005', 'PATCH', `${D}/d1`, JSON.stringify({ groupSize: 99 })],
    ['DIV-003', 'POST', `${D}/merge`, JSON.stringify({ sourceDivisionIds: [] })],
    ['DIV-003', 'POST', `${D}/move-players`, JSON.stringify({ targetDivisionId: 'd1' })],
    ['DIV-003', 'POST', `${D}/split`, JSON.stringify({ sourceDivisionId: 'd1', newDivision: { id: 'x', name: 'X', minAge: 50, maxAge: 10 }, playerIds: [] })],
    ['DIV-002', 'POST', `${D}/suggestion/accept`, JSON.stringify({ assignments: [{ playerId: 'no' }] })],
    ['DIV-006', 'POST', `${D}/d1/draw`, JSON.stringify({ seed: 'x' })],
    ['DIV-006', 'POST', `${D}/d1/place-player`, JSON.stringify({ playerId: 'no' })],
    ['DIV-006', 'POST', `${D}/d1/pin-player`, JSON.stringify({ pinned: 1 })],
    ['DIV-006', 'POST', `${D}/d1/pin-group`, JSON.stringify({ groupId: '' })],
    ['DIV-004, DIV-011', 'POST', `${D}/d1/start`, JSON.stringify({ seed: 1.5 })],
    ['DIV-004', 'PATCH', `${D}/d1/stage`, JSON.stringify({ stage: 'nope' })],
    ['DIV-007', 'POST', `${D}/swap`, JSON.stringify({ player1Id: 'a' })],
    ['DIV-007', 'POST', `${D}/move`, JSON.stringify({ playerId: 'a' })],
    ['DIV-008', 'POST', `${D}/d1/lock`, '[]'],
  ];

  for (const [ids, method, path, bad] of routes) {
    it(`PLT-001 AC1, ${ids}: ${method} ${path} answers 400 VALIDATION_ERROR to an invalid, malformed, form or empty body and writes nothing`, async () => {
      const before = await snapshot(db);
      await expectValidationError(await send(app, method, path, bad));
      await expectValidationError(await send(app, method, path, '{"seed":'));
      await expectValidationError(await send(app, method, path, 'seed=1', 'application/x-www-form-urlencoded'));
      await expectValidationError(await send(app, method, path));
      expect(await snapshot(db)).toEqual(before);
    });
  }

  it('PLT-001 AC1, DIV-001: the list query answers 400 to a NUL; an empty or other tournamentId keeps its meaning', async () => {
    await expectValidationError(await app.request(`${D}?tournamentId=a%00b`));
    expect(((await (await app.request(`${D}?tournamentId=`)).json()) as unknown[]).length).toBe(1);
    expect(((await (await app.request(`${D}?tournamentId=other`)).json()) as unknown[]).length).toBe(0);
  });

  it('PLT-001 AC1, DIV-002: the suggestion query answers 400 to a NUL; includeAssigned and an empty tournamentId still answer 200', async () => {
    await expectValidationError(await app.request(`${D}/suggestion?tournamentId=a%00b`));
    expect((await app.request(`${D}/suggestion?includeAssigned=yes`)).status).toBe(200);
    expect((await app.request(`${D}/suggestion?includeAssigned=true&tournamentId=`)).status).toBe(200);
  });
});

describe('PLT-001 AC1: valid input behaves as before', () => {
  it('PLT-001 AC1, DIV-003: a split still inherits group size, qualifiers, bracket mode and tie decider from the source division', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const pids = await seed(db);
      const app = appFor(db);
      const res = await send(app, 'POST', `${D}/split`, JSON.stringify({
        sourceDivisionId: 'd1',
        newDivision: { id: 'd2', name: 'Muži B', minAge: 18, maxAge: 35, sexRule: 'male', extra: 1 },
        playerIds: [pids[0]],
      }));
      expect(res.status, await res.clone().text()).toBe(201);
      const [d2] = await db.select().from(divisions).where(eq(divisions.id, 'd2'));
      expect(d2).toMatchObject({ groupSize: 3, qualifiersCount: 1, bracketMode: 'play_in', tieDecider: 'sets_diff', tournamentId: 'current' });
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC1, DIV-004: starting a division with an empty object body answers 200', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const res = await send(appFor(db), 'POST', `${D}/d1/start`, '{}');
      expect(res.status, await res.clone().text()).toBe(200);
    } finally {
      await cleanup();
    }
  });
});
