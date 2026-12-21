import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Hono, type MiddlewareHandler } from 'hono';
import { createTestDatabase } from '../../lib/test-db.js';
import { registerErrorHandlers } from '../../lib/errors.js';
import { tournaments } from '../tournament/schema.js';
import { auditEntries } from '../audit/schema.js';
import { players } from '../registration/schema.js';
import { divisions } from '../divisions/schema.js';
import { matches } from '../scoring/schema.js';
import { createPlayoffsRoutes } from './routes.js';

// PLT-001 AC1 (#1208): the playoffs routes read only the zod-validated body. An invalid body,
// malformed JSON, a form body and an empty body each answer 400 VALIDATION_ERROR (never 500), and
// nothing is written.

type Db = Awaited<ReturnType<typeof createTestDatabase>>['db'];

const P = '/api/admin/playoffs';

const asAdmin: MiddlewareHandler = async (c, next) => {
  c.set('user' as never, { email: 'admin1@example.test' } as never);
  await next();
};

let n = 0;
function send(app: Hono, method: string, path: string, body?: string, contentType = 'application/json') {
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
    players: await db.select().from(players),
    matches: (await db.select().from(matches)).length,
    audit: (await db.select().from(auditEntries)).length,
  };
}

describe('PLT-001 AC1: the playoffs routes read only validated input', () => {
  let db: Db;
  let cleanup: () => Promise<void>;
  let app: Hono;

  beforeAll(async () => {
    ({ db, cleanup } = await createTestDatabase());
    await db.insert(tournaments).values({
      id: 'current', name: 'Rally — Slovenský pohár', date: '2026-12-29', venue: 'Bratislava', status: 'Running', refereePinHash: 'test-hash',
    });
    await db.insert(divisions).values({ id: 'd1', tournamentId: 'current', name: 'Muži', groupSize: 3, qualifiersCount: 1 });
    await db.insert(players).values(
      ['Jozef Horváth', 'Mária Kováčová', 'Peter Novák'].map((name, i) => ({
        tournamentId: 'current', name, age: 20 + i, sex: 'M', status: 'active' as const, source: 'admin' as const, divisionId: 'd1',
        personalTokenHash: `test-token-not-real-${randomUUID()}`,
      })),
    );
    app = registerErrorHandlers(new Hono().use('*', asAdmin).route(P, createPlayoffsRoutes(db)));
  }, 60_000);
  afterAll(async () => { await cleanup(); });

  it('BRK-004 AC4, AC5, AC6 (retired, #1338): the straight bracket routes are gone: bracket-draw and bracket-swap answer 404 and change nothing', async () => {
    const before = await snapshot(db);
    expect((await send(app, 'POST', `${P}/d1/bracket-draw`, '{}')).status).toBe(404);
    expect((await send(app, 'POST', `${P}/d1/bracket-swap`, JSON.stringify({ seedA: 1, seedB: 2, version: 'a'.repeat(32) }))).status).toBe(404);
    expect(await snapshot(db)).toEqual(before);
  });

  // [requirement ID, method, path, a body that fails its schema]
  const routes: Array<[string, string, string, string]> = [
    ['BRK-002', 'PUT', `${P}/d1/qualifiers-rule`, JSON.stringify({ mode: 'x' })],
    ['BRK-003', 'POST', `${P}/d1/tie-decider`, JSON.stringify({ decider: 'coin' })],
    ['BRK-001', 'POST', `${P}/d1/unplayed-matches/m1/walkover`, JSON.stringify({})],
    ['BRK-001', 'POST', `${P}/d1/unplayed-matches/m1/cancel`, JSON.stringify({ x: 1 })],
    ['BRK-004', 'POST', `${P}/d1/bracket`, JSON.stringify({ mode: 'byes' })],
    ['BRK-006', 'POST', `${P}/d1/complete`, JSON.stringify({ x: 1 })],
  ];

  for (const [id, method, path, bad] of routes) {
    it(`PLT-001 AC1, ${id}: ${method} ${path} answers 400 VALIDATION_ERROR to an invalid, malformed, form or empty body and writes nothing`, async () => {
      const before = await snapshot(db);
      await expectValidationError(await send(app, method, path, bad));
      await expectValidationError(await send(app, method, path, '{"seed":'));
      await expectValidationError(await send(app, method, path, 'seed=1', 'application/x-www-form-urlencoded'));
      await expectValidationError(await send(app, method, path));
      expect(await snapshot(db)).toEqual(before);
    });
  }
});
