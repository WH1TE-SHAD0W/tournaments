import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import { randomUUID } from 'node:crypto';
import type { Db } from '../../../lib/db.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import { createTestDatabase } from '../../../lib/test-db.js';
import { auditEntries } from '../../audit/schema.js';
import { rateLimits } from '../../rate-limit/schema.js';
import { hashPin } from '../../tournament/service.js';
import { tournaments } from '../../tournament/schema.js';
import { createBuffetRoutes } from '../routes.js';

// Synthetic PIN and name only (docs/05-slovak.md).
const BUFFET_PIN = '61840273';
const SERVER_NAME = 'Zuzana Kováčová';

/** PLT-001 item 1 (#1191): the buffet sign-in reads only the zod-validated body; an invalid one is 400 and counts no try. */
describe('PLT-001 AC1, BUF-002: the buffet sign-in reads only validated input', () => {
  let db: Db;
  let cleanup: () => Promise<void>;
  let app: Hono;
  let id: string;

  beforeAll(async () => {
    ({ db, cleanup } = await createTestDatabase());
    id = `t${randomUUID().replace(/-/g, '').slice(0, 9)}`;
    await db.insert(tournaments).values({
      id, name: 'Turnaj Prešov', date: '2026-12-29', venue: 'Prešov', status: 'Draft',
      settings: '{}', refereePinHash: 'default_pin_hash', buffetPinHash: await hashPin(BUFFET_PIN),
    });
    app = registerErrorHandlers(new Hono().route('/api/buffet', createBuffetRoutes(db, { slowDownMs: 0 })));
  }, 60000);

  afterAll(async () => {
    await cleanup();
  });

  const signIn = (body: string, contentType = 'application/json') =>
    app.request(`/api/buffet/t/${id}/signin`, {
      method: 'POST',
      headers: { 'content-type': contentType, 'X-Forwarded-For': '192.168.60.40', 'X-Device-Id': 'phone-buffet-validated' },
      body,
    });

  const expectInvalid = async (res: Response, field?: string) => {
    expect(res.status).toBe(400);
    const body = (await res.json()) as { code: string; field?: string };
    expect(body.code).toBe('VALIDATION_ERROR');
    if (field !== undefined) expect(body.field).toBe(field);
    // No session cookie for an invalid request.
    expect(res.headers.getSetCookie().some((c) => c.includes('buffet'))).toBe(false);
  };

  const written = async () => ({
    rateLimits: (await db.select().from(rateLimits)).length,
    audit: (await db.select().from(auditEntries)).length,
  });

  it('PLT-001 AC1, BUF-002 AC1: a missing, non-text, malformed or form-encoded sign-in is 400 and uses up no try', async () => {
    const before = await written();
    for (let i = 0; i < 2; i += 1) {
      await expectInvalid(await signIn(JSON.stringify({ pin: BUFFET_PIN })), 'name');
      await expectInvalid(await signIn(JSON.stringify({ name: SERVER_NAME })), 'pin');
      await expectInvalid(await signIn(JSON.stringify({ pin: 61840273, name: SERVER_NAME })), 'pin');
      await expectInvalid(await signIn(JSON.stringify({ pin: BUFFET_PIN, name: '   ' })), 'name');
      await expectInvalid(await signIn('{"pin":'));
      await expectInvalid(await signIn(new URLSearchParams({ pin: BUFFET_PIN, name: SERVER_NAME }).toString(), 'application/x-www-form-urlencoded'));
    }
    expect(await written()).toEqual(before);
    // Twelve invalid requests from one phone, more than the 5 wrong PINs allowed: none counted, the right PIN signs in.
    expect((await signIn(JSON.stringify({ pin: '00000000', name: SERVER_NAME }))).status).toBe(401);
    expect((await signIn(JSON.stringify({ pin: BUFFET_PIN, name: SERVER_NAME }))).status).toBe(200);
  });
});
