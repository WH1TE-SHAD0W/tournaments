import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../app.js';
import type { Db } from '../../../lib/db.js';
import { createTestDatabase } from '../../../lib/test-db.js';
import { auditEntries } from '../../audit/schema.js';
import { rateLimits } from '../../rate-limit/schema.js';
import { tournaments } from '../../tournament/schema.js';

/**
 * PLT-001 item 1 (#1191): the public standings, matches and bracket read only the zod-validated query, on the old
 * `/api/public/…` mount and on `/api/public/t/:tournamentId/…`; an invalid query is 400 VALIDATION_ERROR, never 500.
 */
describe('PLT-001 AC1, PLT-002, DSH-003, DSH-004, DSH-005: public reads validate their query on both mounts', () => {
  let db: Db;
  let cleanup: () => Promise<void>;
  let app: ReturnType<typeof createApp>;
  let id: string;

  beforeAll(async () => {
    ({ db, cleanup } = await createTestDatabase());
    app = createApp({ db, staticDir: '/nonexistent-static-dir' });
    id = `t${randomUUID().replace(/-/g, '').slice(0, 9)}`;
    await db.insert(tournaments).values({
      id, name: 'Turnaj Prešov', date: '2026-12-29', venue: 'Prešov', status: 'Running',
      settings: '{}', refereePinHash: `test-pin-hash-not-real-${randomUUID()}`,
    });
  }, 60000);

  afterAll(async () => {
    await cleanup?.();
  });

  const expectInvalid = async (res: Response, field?: string) => {
    expect(res.status).toBe(400);
    const body = (await res.json()) as { code: string; field?: string };
    expect(body.code).toBe('VALIDATION_ERROR');
    if (field !== undefined) expect(body.field).toBe(field);
    // Never the input echoed back.
    expect(JSON.stringify(body)).not.toContain('bogus');
  };

  const written = async () => ({ audit: (await db.select().from(auditEntries)).length, rateLimits: (await db.select().from(rateLimits)).length });

  const mounts = () => ['/api/public', `/api/public/t/${id}`];
  const long = 'x'.repeat(101);

  it('PLT-001 AC1, DSH-004: an invalid standings query is 400 on both mounts', async () => {
    const before = await written();
    for (const base of mounts()) {
      await expectInvalid(await app.request(`${base}/standings?divisionId=a%00b`), 'divisionId');
      await expectInvalid(await app.request(`${base}/standings?divisionId=`), 'divisionId');
      await expectInvalid(await app.request(`${base}/standings?divisionId=${long}`), 'divisionId');
    }
    expect(await written()).toEqual(before);
  });

  it('PLT-001 AC1, DSH-003: an invalid matches query (unknown filter, wrong-type or out-of-range page, long or control-character search) is 400 on both mounts', async () => {
    const before = await written();
    for (const base of mounts()) {
      await expectInvalid(await app.request(`${base}/matches?filter=bogus`), 'filter');
      await expectInvalid(await app.request(`${base}/matches?limit=abc`), 'limit');
      await expectInvalid(await app.request(`${base}/matches?limit=0`), 'limit');
      await expectInvalid(await app.request(`${base}/matches?limit=101`), 'limit');
      await expectInvalid(await app.request(`${base}/matches?offset=-1`), 'offset');
      await expectInvalid(await app.request(`${base}/matches?offset=100001`), 'offset');
      await expectInvalid(await app.request(`${base}/matches?q=${'k'.repeat(51)}`), 'q');
      await expectInvalid(await app.request(`${base}/matches?q=Kov%00a`), 'q');
      await expectInvalid(await app.request(`${base}/matches?divisionId=a%7Fb`), 'divisionId');
    }
    expect(await written()).toEqual(before);
  });

  it('PLT-001 AC1, DSH-005: an invalid bracket query is 400 on both mounts', async () => {
    const before = await written();
    for (const base of mounts()) {
      await expectInvalid(await app.request(`${base}/bracket?divisionId=a%00b`), 'divisionId');
      await expectInvalid(await app.request(`${base}/bracket?divisionId=${long}`), 'divisionId');
    }
    expect(await written()).toEqual(before);
  });

  it('PLT-001 AC1: valid queries at the limits still answer 200 on both mounts (behaviour unchanged)', async () => {
    for (const base of mounts()) {
      expect((await app.request(`${base}/standings`)).status).toBe(200);
      expect((await app.request(`${base}/matches?filter=finished&limit=100&offset=100000&q=${'k'.repeat(50)}`)).status).toBe(200);
      // SQL metacharacters and LIKE wildcards in the search are plain text, not a 500.
      expect((await app.request(`${base}/matches?q=${encodeURIComponent("%_' OR 1=1 --")}`)).status).toBe(200);
      expect((await app.request(`${base}/bracket?divisionId=${'x'.repeat(100)}`)).status).toBe(200);
    }
  });
});
