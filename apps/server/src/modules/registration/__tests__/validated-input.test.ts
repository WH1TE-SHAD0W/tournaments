import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import { randomUUID } from 'node:crypto';
import type { Db } from '../../../lib/db.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import { createTestDatabase } from '../../../lib/test-db.js';
import { getOrCreateTournament } from '../../tournament/service.js';
import { auditEntries } from '../../audit/schema.js';
import { players } from '../schema.js';
import { addPlayerByHand } from '../service.js';
import { createRegistrationRoutes } from '../routes.js';

/**
 * PLT-001 item 1 (#1191): the admin players routes read only the zod-validated body or query; an invalid one is
 * 400 VALIDATION_ERROR (never 500) and writes nothing.
 */
describe('PLT-001 AC1: admin players routes read only validated input', () => {
  let db: Db;
  let cleanup: () => Promise<void>;
  let app: Hono;
  let n = 0;

  beforeAll(async () => {
    ({ db, cleanup } = await createTestDatabase());
    await getOrCreateTournament(db);
    await addPlayerByHand(db, { name: 'Ján Novák', age: 30, sex: 'M' });
    await addPlayerByHand(db, { name: 'Mária Kováčová', age: 25, sex: 'F' });
    const admin = async (c: { set: (k: string, v: unknown) => void }, next: () => Promise<void>) => {
      c.set('user', { email: 'admin1@example.test' });
      await next();
    };
    app = registerErrorHandlers(new Hono().use('*', admin as never).route('/api/admin/players', createRegistrationRoutes(db)));
  }, 60000);

  afterAll(async () => {
    await cleanup();
  });

  const post = (path: string, body: string, contentType = 'application/json') =>
    app.request(`/api/admin/players${path}`, {
      method: 'POST',
      headers: { 'content-type': contentType, 'x-request-id': `val-${++n}` },
      body,
    });

  const counts = async () => ({ players: (await db.select().from(players)).length, audit: (await db.select().from(auditEntries)).length });

  const expectInvalid = async (res: Response, field?: string) => {
    expect(res.status).toBe(400);
    const body = (await res.json()) as { code: string; field?: string };
    expect(body.code).toBe('VALIDATION_ERROR');
    if (field !== undefined) expect(body.field).toBe(field);
  };

  it('PLT-001 AC1: the list query is validated: a status that is not a player status is 400 (it used to answer 500)', async () => {
    await expectInvalid(await app.request('/api/admin/players?status=bogus'), 'status');
    await expectInvalid(await app.request('/api/admin/players?q=a%00b'), 'q');
    await expectInvalid(await app.request('/api/admin/players?divisionId=a%00b'), 'divisionId');
  });

  it('PLT-001 AC1: valid list filters behave as before: an empty status is no filter, a status filters, q searches', async () => {
    const all = (await (await app.request('/api/admin/players?status=')).json()) as { players: unknown[] };
    expect(all.players).toHaveLength(2);
    const active = (await (await app.request('/api/admin/players?status=active')).json()) as { players: unknown[] };
    expect(active.players).toHaveLength(2);
    const found = (await (await app.request('/api/admin/players?q=kovacova')).json()) as { players: { name: string }[] };
    expect(found.players.map((p) => p.name)).toEqual(['Mária Kováčová']);
  });

  it('PLT-001 AC1: merge with an invalid or malformed body is 400 and merges nothing', async () => {
    const before = await counts();
    await expectInvalid(await post('/merge', JSON.stringify({ keepId: randomUUID(), removeId: 'not-an-id' })), 'removeId');
    await expectInvalid(await post('/merge', '{"keepId":'));
    await expectInvalid(await post('/merge', new URLSearchParams({ keepId: randomUUID(), removeId: randomUUID() }).toString(), 'application/x-www-form-urlencoded'));
    expect(await counts()).toEqual(before);
  });

  it('PLT-001 AC1: import preview with an invalid or malformed body is 400', async () => {
    await expectInvalid(await post('/import/preview', JSON.stringify({ content: 42 })), 'content');
    await expectInvalid(await post('/import/preview', JSON.stringify({ content: 'Peter Malý;30;M', parentConfirmed: 'yes' })), 'parentConfirmed');
    await expectInvalid(await post('/import/preview', 'content=x', 'application/x-www-form-urlencoded'));
  });

  it('PLT-001 AC1: import execute with an invalid or malformed body is 400 and saves nobody', async () => {
    const before = await counts();
    await expectInvalid(await post('/import/execute', JSON.stringify({ content: 'Peter Malý;30;M', parentConfirmed: 'yes' })), 'parentConfirmed');
    await expectInvalid(await post('/import/execute', JSON.stringify({ content: '' })), 'content');
    await expectInvalid(await post('/import/execute', '{"content":'));
    await expectInvalid(await post('/import/execute', 'content=Peter', 'application/x-www-form-urlencoded'));
    expect(await counts()).toEqual(before);
  });
});
