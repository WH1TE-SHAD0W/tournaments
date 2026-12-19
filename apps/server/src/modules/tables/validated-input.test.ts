import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import type { Db } from '../../lib/db.js';
import { registerErrorHandlers } from '../../lib/errors.js';
import { createTestDatabase } from '../../lib/test-db.js';
import { tournaments } from '../tournament/schema.js';
import { auditEntries } from '../audit/schema.js';
import { tables } from './schema.js';
import { createTablesRoutes } from './routes.js';

/** PLT-001 item 1 (#1191): the tables routes read only the zod-validated body or query. */
describe('PLT-001 AC1: tables routes read only validated input', () => {
  let db: Db;
  let cleanup: () => Promise<void>;
  let app: Hono;
  let n = 0;

  beforeAll(async () => {
    ({ db, cleanup } = await createTestDatabase());
    await db.insert(tournaments).values({ id: 'current', name: 'Slovak Open 2026', date: '2026-12-29', venue: 'Bratislava', status: 'Draft', refereePinHash: 'dummyhash' });
    await db.insert(tables).values({ id: 'tbl-1', tournamentId: 'current', label: 'Stôl 1' });
    const admin = async (c: { set: (k: string, v: unknown) => void }, next: () => Promise<void>) => {
      c.set('user', { email: 'admin1@example.test' });
      await next();
    };
    app = registerErrorHandlers(new Hono().use('*', admin as never).route('/api/tables', createTablesRoutes(db)));
  }, 60000);

  afterAll(async () => {
    await cleanup();
  });

  const send = (method: string, path: string, body: string, contentType = 'application/json') =>
    app.request(`/api/tables${path}`, { method, headers: { 'content-type': contentType, 'x-request-id': `tv-${++n}` }, body });

  const expectInvalid = async (res: Response, field?: string) => {
    expect(res.status).toBe(400);
    const body = (await res.json()) as { code: string; field?: string };
    expect(body.code).toBe('VALIDATION_ERROR');
    if (field !== undefined) expect(body.field).toBe(field);
  };

  const written = async () => ({ tables: await db.select().from(tables), audit: (await db.select().from(auditEntries)).length });

  it('PLT-001 AC1: the list query is validated: a NUL in tournamentId is 400; empty and a real id behave as before', async () => {
    await expectInvalid(await app.request('/api/tables?tournamentId=a%00b'), 'tournamentId');
    const empty = await app.request('/api/tables?tournamentId=');
    expect(empty.status).toBe(200);
    expect(((await empty.json()) as unknown[]).length).toBe(1);
    const byId = await app.request('/api/tables?tournamentId=current');
    expect(((await byId.json()) as unknown[]).length).toBe(1);
    const other = await app.request('/api/tables?tournamentId=another');
    expect(await other.json()).toEqual([]);
  });

  it('PLT-001 AC1: create, update, queue change, group move and confirm with an invalid, malformed or form body are 400 and write nothing', async () => {
    const before = await written();
    await expectInvalid(await send('POST', '', JSON.stringify({ label: '' })), 'label');
    await expectInvalid(await send('POST', '', '{"label":'));
    await expectInvalid(await send('POST', '', 'label=Stol', 'application/x-www-form-urlencoded'));
    await expectInvalid(await send('PATCH', '/tbl-1', JSON.stringify({ status: 'in_play' })), 'status');
    await expectInvalid(await send('POST', '/queue-changes', JSON.stringify({ kind: 'teleport' })));
    await expectInvalid(await send('POST', '/group-moves', '{'));
    await expectInvalid(await send('POST', '/pending-moves/confirm', JSON.stringify({})));
    expect(await written()).toEqual(before);
  });
});
