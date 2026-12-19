import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import { randomUUID } from 'node:crypto';
import type { Db } from '../../../lib/db.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import { createTestDatabase } from '../../../lib/test-db.js';
import { hashPin, updateTournamentDetails } from '../../tournament/service.js';
import { issueFlags } from '../schema.js';
import { createRefereeAuthRoutes } from '../auth.js';
import { createRefereeFlagRoutes } from '../../issue-flags/routes.js';

const PIN = '123456';

/** PLT-001 item 1 (#1191): the referee PIN sign-in and the flag route read only the zod-validated body. */
describe('PLT-001 AC1: referee routes read only validated input', () => {
  let db: Db;
  let cleanup: () => Promise<void>;
  let app: Hono;
  let n = 0;

  beforeAll(async () => {
    ({ db, cleanup } = await createTestDatabase());
    await updateTournamentDetails(db, { refereePinHash: await hashPin(PIN), pinVersion: 1 }, 'admin@tournaments.sk');
    app = registerErrorHandlers(
      new Hono().route('/api/referee', createRefereeAuthRoutes(db, { slowDownMs: 0 })).route('/api/flags', createRefereeFlagRoutes(db)),
    );
  }, 60000);

  afterAll(async () => {
    await cleanup();
  });

  const signIn = (body: string, contentType = 'application/json') =>
    app.request('/api/referee/signin', {
      method: 'POST',
      headers: { 'content-type': contentType, 'X-Forwarded-For': '192.168.50.30', 'X-Device-Id': 'phone-validated-input' },
      body,
    });

  const expectInvalid = async (res: Response, field?: string) => {
    expect(res.status).toBe(400);
    const body = (await res.json()) as { code: string; field?: string };
    expect(body.code).toBe('VALIDATION_ERROR');
    if (field !== undefined) expect(body.field).toBe(field);
  };

  it('PLT-001 AC1, SCO-001 AC3: a missing, empty, non-text, malformed or form-encoded PIN is 400 and uses up no attempt', async () => {
    for (let i = 0; i < 2; i += 1) {
      await expectInvalid(await signIn(JSON.stringify({})), 'pin');
      await expectInvalid(await signIn(JSON.stringify({ pin: '' })), 'pin');
      await expectInvalid(await signIn(JSON.stringify({ pin: 123456 })), 'pin');
      await expectInvalid(await signIn('{"pin":'));
      // Form-encoded: it passed as a form and then answered 500 when the route read JSON; now 400.
      await expectInvalid(await signIn(new URLSearchParams({ pin: PIN }).toString(), 'application/x-www-form-urlencoded'));
    }
    // Ten invalid requests from one phone, more than the 5 wrong PINs allowed: none counted, the right PIN signs in.
    expect((await signIn(JSON.stringify({ pin: '000000' }))).status).toBe(401);
    expect((await signIn(JSON.stringify({ pin: PIN }))).status).toBe(200);
  });

  it('PLT-001 AC1: raising a flag with an invalid or malformed body is 400 and saves no flag', async () => {
    const flag = (body: string) =>
      app.request(`/api/flags/${randomUUID()}/flag`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-request-id': `fl-${++n}` }, body });
    await expectInvalid(await flag(JSON.stringify({ kind: 'not-a-kind', refereeName: 'Dušan Kollár', deviceId: 'phone-a' })), 'kind');
    await expectInvalid(await flag('{"kind":'));
    expect(await db.select().from(issueFlags)).toHaveLength(0);
  });
});
