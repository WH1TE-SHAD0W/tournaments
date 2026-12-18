import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Hono } from 'hono';
import { eq } from 'drizzle-orm';
import { createTestDatabase, type TestDatabase } from '../../../lib/test-db.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import { tournaments } from '../../tournament/schema.js';
import { auditEntries } from '../../audit/schema.js';
import { divisions } from '../schema.js';
import { createDivisionsRoutes } from '../routes.js';

/**
 * #1116: the rules pop-up switches a division between a fixed group count and the target group size (DIV-005 AC1).
 * Going back to the target size sends `groupCount: null`, which must clear the stored count; a count out of the
 * server's range is refused with VALIDATION_ERROR and changes nothing. Real Postgres, migrations applied.
 */
describe('DIV-005 AC1: a division update sets or clears the group count', () => {
  let database: TestDatabase;
  let app: Hono;
  let seq = 0;

  const patch = (id: string, body: unknown) =>
    app.request(`/api/divisions/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-request-id': `req-1116-${++seq}` },
      body: JSON.stringify(body),
    });

  const stored = async (id: string) => {
    const [row] = await database.db.select().from(divisions).where(eq(divisions.id, id)).limit(1);
    return row;
  };

  const createDivision = async (id: string, extra: Record<string, unknown> = {}) => {
    const res = await app.request('/api/divisions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-request-id': `req-1116-create-${id}` },
      body: JSON.stringify({ id, name: `Deti ${id}`, minAge: 0, maxAge: 17, sexRule: 'any', ...extra }),
    });
    expect(res.status).toBe(201);
  };

  beforeAll(async () => {
    database = await createTestDatabase();
    await database.db.insert(tournaments).values({
      id: 'current',
      name: 'Rally Open',
      date: '2026-12-29',
      venue: 'Bratislava',
      status: 'Draft',
      refereePinHash: 'dummyhash',
    });
    app = registerErrorHandlers(new Hono().route('/api/divisions', createDivisionsRoutes(database.db)));
  });

  afterAll(async () => {
    await database?.cleanup();
  });

  it('DIV-005 AC1: groupCount null clears a stored group count and keeps the target size', async () => {
    await createDivision('d-clear', { groupSize: 5, groupCount: 3 });
    expect((await stored('d-clear')).groupCount).toBe(3);

    const res = await patch('d-clear', { groupCount: null });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { groupCount: number | null; groupSize: number };
    expect(body.groupCount).toBeNull();
    expect(body.groupSize).toBe(5);

    const row = await stored('d-clear');
    expect(row.groupCount).toBeNull();
    expect(row.groupSize).toBe(5);
  });

  it('DIV-005 AC1: the clear is audited with the count before and null after', async () => {
    await createDivision('d-audit', { groupCount: 2 });
    const res = await patch('d-audit', { groupCount: null });
    expect(res.status).toBe(200);
    const entries = await database.db.select().from(auditEntries).where(eq(auditEntries.what, 'division.update'));
    const mine = entries.filter((entry) => (entry.after as { id?: string } | null)?.id === 'd-audit');
    expect(mine).toHaveLength(1);
    expect((mine[0].before as { groupCount: number | null }).groupCount).toBe(2);
    expect((mine[0].after as { groupCount: number | null }).groupCount).toBeNull();
  });

  it('DIV-005 AC1: a group count can be set again after it was cleared, and a target size alone leaves the count alone', async () => {
    await createDivision('d-again');
    expect((await patch('d-again', { groupCount: 4 })).status).toBe(200);
    expect((await stored('d-again')).groupCount).toBe(4);
    // A change that names only the target size does not touch the stored count (an omitted key is not null).
    expect((await patch('d-again', { groupSize: 6 })).status).toBe(200);
    expect((await stored('d-again')).groupCount).toBe(4);
    expect((await patch('d-again', { groupCount: null, groupSize: 3 })).status).toBe(200);
    const row = await stored('d-again');
    expect(row.groupCount).toBeNull();
    expect(row.groupSize).toBe(3);
  });

  it('DIV-005 AC1: groupCount null on a division without a count is accepted and stays null', async () => {
    await createDivision('d-none');
    const res = await patch('d-none', { groupCount: null });
    expect(res.status).toBe(200);
    expect((await stored('d-none')).groupCount).toBeNull();
  });

  it.each([
    ['zero', 0],
    ['negative', -1],
    ['a fraction', 2.5],
    ['a string', '3'],
    ['a boolean', false],
    ['one over the limit of 24', 25],
  ])('DIV-005 AC1: a group count that is %s is 400 VALIDATION_ERROR and nothing changes', async (_label, value) => {
    const id = `d-bad-${seq + 1}`;
    await createDivision(id, { groupCount: 3 });
    const res = await patch(id, { groupCount: value });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { code: string; field?: string };
    expect(body.code).toBe('VALIDATION_ERROR');
    expect(body.field).toBe('groupCount');
    expect((await stored(id)).groupCount).toBe(3);
  });

  it('DIV-005 AC1: the limits are accepted at 16 and 24 (DIV-005 Default)', async () => {
    await createDivision('d-max', { groupSize: 4 });
    expect((await patch('d-max', { groupSize: 16 })).status).toBe(200);
    expect((await patch('d-max', { groupCount: 24 })).status).toBe(200);
    const row = await stored('d-max');
    expect(row.groupSize).toBe(16);
    expect(row.groupCount).toBe(24);
  });

  it('DIV-005 AC1: a target size under 2 or over 16 is 400 VALIDATION_ERROR and a null target size is refused too', async () => {
    await createDivision('d-size', { groupSize: 4 });
    for (const value of [1, 17, null]) {
      const res = await patch('d-size', { groupSize: value });
      expect(res.status).toBe(400);
      expect(((await res.json()) as { code: string }).code).toBe('VALIDATION_ERROR');
    }
    expect((await stored('d-size')).groupSize).toBe(4);
  });

  it('DIV-005 AC1: clearing the count of an unknown division is 404', async () => {
    const res = await patch('d-unknown', { groupCount: null });
    expect(res.status).toBe(404);
  });
});
