import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { eq } from 'drizzle-orm';
import { createTestDatabase } from '../../lib/test-db.js';
import type { Db } from '../../lib/db.js';
import { registerErrorHandlers } from '../../lib/errors.js';
import { tournaments } from '../tournament/schema.js';
import { auditEntries } from '../audit/schema.js';
import { tables } from './schema.js';
import { divisions } from '../divisions/schema.js';
import { matches } from '../scoring/schema.js';
import { createTablesRoutes } from './routes.js';

type Body = { id?: string; code?: string; field?: string; eventSeq?: number; label?: string; status?: string };

async function setup(db: Db, tableCount = 4) {
  await db.insert(tournaments).values({ id: 'current', name: 'Slovak Open 2026', date: '2026-12-29', venue: 'Bratislava', status: 'Draft', refereePinHash: 'dummyhash' });
  for (let i = 1; i <= tableCount; i++) await db.insert(tables).values({ id: `tbl-${i}`, tournamentId: 'current', label: `Stôl ${i}` });
  const admin = async (c: { set: (k: string, v: unknown) => void }, next: () => Promise<void>) => {
    c.set('user', { email: 'admin1@example.test' });
    await next();
  };
  const deny = async (c: { json: (b: unknown, s: number) => Response }) => c.json({ code: 'UNAUTHORIZED' }, 401);
  return {
    app: registerErrorHandlers(new Hono().use('*', admin as never).route('/api/tables', createTablesRoutes(db))),
    denied: registerErrorHandlers(new Hono().use('*', deny as never).route('/api/tables', createTablesRoutes(db))),
  };
}

let n = 0;
async function call(app: Hono, method: string, path: string, body?: unknown, raw?: string) {
  const res = await app.request(`/api/tables${path === "/" ? "" : path}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-request-id': `r-${++n}` },
    ...(raw !== undefined ? { body: raw } : body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as Body };
}

describe('TAB-001 & PLT-001: tables routes', () => {
  it('TAB-001 AC1 & PLT-001 AC4: create, update and delete are audited with the signed-in admin', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { app } = await setup(db);
      const created = await call(app, 'POST', '/', { label: 'Stôl 5' });
      expect(created.status).toBe(201);
      await call(app, 'PATCH', `/${created.body.id}`, { label: 'Stôl päť' });
      await call(app, 'DELETE', `/${created.body.id}`);
      const audit = (await db.select().from(auditEntries)).filter((e) => e.what.startsWith('table.'));
      expect(audit.map((e) => e.what).sort()).toEqual(['table.create', 'table.delete', 'table.update']);
      expect(audit.every((e) => e.who === 'admin1@example.test')).toBe(true);
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-001 AC1: the server makes the id, a client id and eventSeq are ignored, and a body that is not JSON gives 400', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { app } = await setup(db);
      const created = await call(app, 'POST', '/', { id: 'mine', eventSeq: 99, label: '  Stôl 5  ' });
      expect(created.status).toBe(201);
      expect(created.body.id).not.toBe('mine');
      expect(created.body.eventSeq).toBe(0);
      expect(created.body.label).toBe('Stôl 5');
      expect((await call(app, 'POST', '/', undefined, '{not json')).status).toBe(400);
      expect((await call(app, 'PATCH', '/tbl-1', undefined, 'oops')).status).toBe(400);
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-001 AC1: an empty PATCH, a blank or over-long label and an in_play status give 400 with a field code', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { app } = await setup(db);
      expect((await call(app, 'PATCH', '/tbl-1', {})).status).toBe(400);
      expect(await call(app, 'PATCH', '/tbl-1', { label: '   ' })).toMatchObject({ status: 400, body: { code: 'VALIDATION_ERROR', field: 'label' } });
      expect((await call(app, 'PATCH', '/tbl-1', { label: 'x'.repeat(41) })).status).toBe(400);
      expect(await call(app, 'PATCH', '/tbl-1', { status: 'in_play' })).toMatchObject({ status: 400, body: { field: 'status' } });
      expect((await call(app, 'POST', '/', { label: 'Stôl', status: 'in_play' })).status).toBe(400);
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-001 AC1: limit errors carry field codes, not sentences', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { app } = await setup(db, 10);
      expect(await call(app, 'POST', '/', { label: 'Stôl 11' })).toMatchObject({ status: 400, body: { code: 'VALIDATION_ERROR', field: 'tableCount' } });
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-001 AC1: deleting is refused at the minimum of 2 tables and allowed at 3', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { app } = await setup(db, 3);
      expect((await call(app, 'DELETE', '/tbl-3')).status).toBe(200);
      expect(await call(app, 'DELETE', '/tbl-2')).toMatchObject({ status: 400, body: { code: 'VALIDATION_ERROR', field: 'tableCount' } });
      expect((await db.select().from(tables)).map((t) => t.id).sort()).toEqual(['tbl-1', 'tbl-2']);
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-001 AC1: adding is allowed from 2 tables up to 10 and refused at 10', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { app } = await setup(db, 2);
      for (let k = 3; k <= 10; k++) expect((await call(app, 'POST', '/', { label: String(k) })).status).toBe(201);
      expect(await call(app, 'POST', '/', { label: '11' })).toMatchObject({ status: 400, body: { code: 'VALIDATION_ERROR', field: 'tableCount' } });
      expect(await db.select().from(tables)).toHaveLength(10);
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-001 AC1: a table with a queued match is not removed even above the minimum', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { app } = await setup(db, 3);
      await db.insert(divisions).values({ id: 'div-q', tournamentId: 'current', name: 'Muži 18–35' });
      await db.insert(matches).values({ id: 'm-q', divisionId: 'div-q', stage: 'group', round: 1, tableId: 'tbl-3', status: 'called', bestOf: 3 });
      expect(await call(app, 'DELETE', '/tbl-3')).toMatchObject({ status: 409, body: { code: 'MATCH_LOCKED' } });
      expect(await db.select().from(tables)).toHaveLength(3);
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-001 AC1 & LIV-002 AC2: a label or status change sends an event on the table, a no-change patch does not', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { app } = await setup(db);
      const seq = async () => (await db.select().from(tables).where(eq(tables.id, 'tbl-1')))[0].eventSeq;
      expect(await seq()).toBe(0);
      await call(app, 'PATCH', '/tbl-1', { label: 'Hlavný stôl' });
      expect(await seq()).toBe(1);
      await call(app, 'PATCH', '/tbl-1', { status: 'out_of_service' });
      expect(await seq()).toBe(2);
      await call(app, 'PATCH', '/tbl-1', { label: 'Hlavný stôl' });
      expect(await seq()).toBe(2);
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-001 AC1: the table list is behind the admin check', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { app, denied } = await setup(db);
      expect((await call(denied, 'GET', '/')).status).toBe(401);
      expect((await call(app, 'GET', '/')).status).toBe(200);
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-001 AC2: `free` cannot be set by hand from in_play (out of service it comes back as in_play); an unknown tournament is 404 and a NUL in a path id is 400', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { app } = await setup(db);
      await db.insert(divisions).values({ id: 'd1', tournamentId: 'current', name: 'Open' });
      await db.insert(matches).values({ id: crypto.randomUUID(), divisionId: 'd1', stage: 'group', round: 1, tableId: 'tbl-1', status: 'in_play', bestOf: 3 });
      await db.update(tables).set({ status: 'in_play' }).where(eq(tables.id, 'tbl-1'));
      expect(await call(app, 'PATCH', '/tbl-1', { status: 'free' })).toMatchObject({ status: 409, body: { code: 'INVALID_STATE', field: 'status' } });
      expect((await db.select().from(tables).where(eq(tables.id, 'tbl-1')))[0].status).toBe('in_play');
      await db.update(tables).set({ status: 'out_of_service' }).where(eq(tables.id, 'tbl-1'));
      expect(await call(app, 'PATCH', '/tbl-1', { status: 'free' })).toMatchObject({ status: 200, body: { status: 'in_play' } });
      expect(await call(app, 'POST', '/', { label: 'Stôl 5', tournamentId: 'a\u0000b' })).toMatchObject({ status: 400 });
      expect(await call(app, 'POST', '/', { label: 'Stôl 5', tournamentId: 'no-such-tournament' })).toMatchObject({ status: 404, body: { code: 'NOT_FOUND', field: 'tournamentId' } });
      expect((await call(app, 'PATCH', '/a%00b', { label: 'X' })).status).toBe(400);
      expect((await call(app, 'DELETE', '/a%00b')).status).toBe(400);
    } finally { await cleanup(); }
  }, 60000);
});
