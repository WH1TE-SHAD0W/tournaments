import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../lib/test-db.js';
import { tables } from './schema.js';
import { tournaments } from '../tournament/schema.js';
import { matches } from '../scoring/schema.js';
import { divisions } from '../divisions/schema.js';
import { createTablesRoutes } from './routes.js';
import { auditEntries } from '../audit/schema.js';
import { registerErrorHandlers } from '../../lib/errors.js';
import { Hono } from 'hono';
import { eq } from 'drizzle-orm';

describe('TAB-001 & PLT-001: Table definition, 2-10 limits, relabeling, and removal checks', () => {
  it('TAB-001 AC1 & PLT-001: should define 2 to 10 tables, support relabeling and removal checks, with validation, idempotency, and audit', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const tournamentId = 'current';
      await db.insert(tournaments).values({
        id: tournamentId,
        name: 'Slovak Open 2026',
        date: '2026-12-29',
        venue: 'Bratislava',
        status: 'Draft',
        refereePinHash: 'dummyhash',
      });

      // Seed 2 initial tables (the minimum)
      for (let i = 1; i <= 2; i++) {
        await db.insert(tables).values({
          id: `tbl-${i}`,
          tournamentId,
          label: `Table ${i}`,
          status: 'free',
        });
      }

      const mockAdminAuth = async (_c: unknown, next: () => Promise<Response | void>) => next();
      const app = registerErrorHandlers(new Hono().use('*', mockAdminAuth).route('/api/tables', createTablesRoutes(db)));

      // GET list tables
      const getRes = await app.request('/api/tables');
      expect(getRes.status).toBe(200);
      const listBody = (await getRes.json()) as Array<{ label: string }>;
      expect(listBody).toHaveLength(2);

      // Relabel table 1 via PATCH (TAB-001 AC1)
      const patchRes = await app.request('/api/tables/tbl-1', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-request-id': 'req-t-patch-1',
        },
        body: JSON.stringify({
          label: 'Grand Table 1',
        }),
      });
      expect(patchRes.status).toBe(200);
      const patchBody = (await patchRes.json()) as { label: string };
      expect(patchBody.label).toBe('Grand Table 1');

      // Verify audit entry for update (PLT-001)
      const audits = await db.select().from(auditEntries);
      expect(audits.some((a) => a.what === 'table.update')).toBe(true);

      // Try removing a table when exactly 2 tables remain -> should fail (min 2 tables required)
      const minDelRes = await app.request('/api/tables/tbl-2', {
        method: 'DELETE',
        headers: {
          'x-request-id': 'req-t-del-min',
        },
      });
      expect(minDelRes.status).toBe(400);

      // Create a 3rd table via POST
      const createRes = await app.request('/api/tables', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-request-id': 'req-t-create-5',
        },
        body: JSON.stringify({
          tournamentId,
          label: 'Table 5',
          status: 'free',
        }),
      });
      expect(createRes.status).toBe(201);
      const tbl5 = ((await createRes.json()) as { id: string }).id;

      // Seed a division and a queued match assigned to tbl-5
      const [div] = await db.insert(divisions).values({
        id: 'div-t',
        tournamentId,
        name: 'Open Div',
      }).returning();

      await db.insert(matches).values({
        id: 'm-queued',
        divisionId: div.id,
        stage: 'group',
        round: 1,
        tableId: tbl5,
        status: 'scheduled',
        bestOf: 3,
      });

      // Try deleting tbl-5 which has a queued match -> should fail with 409 MATCH_LOCKED (TAB-001 AC1)
      const lockedDelRes = await app.request(`/api/tables/${tbl5}`, {
        method: 'DELETE',
        headers: {
          'x-request-id': 'req-t-del-locked',
        },
      });
      expect(lockedDelRes.status).toBe(409);
      const lockedErr = (await lockedDelRes.json()) as { code: string };
      expect(lockedErr.code).toBe('MATCH_LOCKED');

      // Remove match assignment from tbl-5, then delete successfully
      await db.update(matches).set({ tableId: null }).where(eq(matches.id, 'm-queued'));

      const delRes = await app.request(`/api/tables/${tbl5}`, {
        method: 'DELETE',
        headers: {
          'x-request-id': 'req-t-del-5',
        },
      });
      expect(delRes.status).toBe(200);

      // Test idempotency replay (PLT-001 AC2)
      const idemRes = await app.request('/api/tables/tbl-1', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-request-id': 'req-t-patch-1',
        },
        body: JSON.stringify({
          label: 'Grand Table 1',
        }),
      });
      expect(idemRes.status).toBe(200);
      expect(idemRes.headers.get('x-idempotent-replay')).toBe('true');
    } finally {
      await cleanup();
    }
  });
});
