import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import type { Db } from '../../../lib/db.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import { createTestDatabase } from '../../../lib/test-db.js';
import { getOrCreateTournament, updateTournamentDetails } from '../../tournament/service.js';
import { auditEntries } from '../schema.js';
import { createAuditRoutes } from '../routes.js';

/** PLT-001 item 1 (#1191): the audit list reads only the zod-validated query; an invalid one is 400, never 500. */
describe('PLT-001 AC1, ADM-005: the audit list reads only validated input', () => {
  let db: Db;
  let cleanup: () => Promise<void>;
  let app: Hono;

  beforeAll(async () => {
    ({ db, cleanup } = await createTestDatabase());
    await getOrCreateTournament(db);
    await updateTournamentDetails(db, { name: 'Turnaj Prešov' }, 'admin1@example.test');
    const admin = async (c: { set: (k: string, v: unknown) => void }, next: () => Promise<void>) => {
      c.set('user', { email: 'admin1@example.test' });
      await next();
    };
    app = registerErrorHandlers(new Hono().use('*', admin as never).route('/api/admin/audit', createAuditRoutes(db)));
  }, 60000);

  afterAll(async () => {
    await cleanup();
  });

  const expectInvalid = async (res: Response, field?: string) => {
    expect(res.status).toBe(400);
    const body = (await res.json()) as { code: string; field?: string };
    expect(body.code).toBe('VALIDATION_ERROR');
    if (field !== undefined) expect(body.field).toBe(field);
  };

  it('PLT-001 AC1, ADM-005: a wrong-type or out-of-range audit query is 400 and writes no audit entry', async () => {
    const before = (await db.select().from(auditEntries)).length;
    await expectInvalid(await app.request('/api/admin/audit?limit=abc'), 'limit');
    await expectInvalid(await app.request('/api/admin/audit?limit=0'), 'limit');
    await expectInvalid(await app.request('/api/admin/audit?limit=201'), 'limit');
    await expectInvalid(await app.request('/api/admin/audit?limit=1.5'), 'limit');
    await expectInvalid(await app.request('/api/admin/audit?offset=-1'), 'offset');
    await expectInvalid(await app.request('/api/admin/audit?matchId=not-a-uuid'), 'matchId');
    await expectInvalid(await app.request("/api/admin/audit?playerId=1'%20OR%201=1"), 'playerId');
    await expectInvalid(await app.request('/api/admin/audit?kind='), 'kind');
    await expectInvalid(await app.request(`/api/admin/audit?kind=${'x'.repeat(101)}`), 'kind');
    expect((await db.select().from(auditEntries)).length).toBe(before);
  });

  it('PLT-001 AC1, ADM-005: a valid query behaves as before: exactly-at limits are 200', async () => {
    expect((await app.request('/api/admin/audit')).status).toBe(200);
    expect((await app.request('/api/admin/audit?limit=200&offset=0')).status).toBe(200);
    expect((await app.request('/api/admin/audit?limit=1')).status).toBe(200);
    expect((await app.request(`/api/admin/audit?kind=${'x'.repeat(100)}`)).status).toBe(200);
  });
});
