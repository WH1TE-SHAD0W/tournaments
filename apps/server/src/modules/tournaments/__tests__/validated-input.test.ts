import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../app.js';
import type { Db } from '../../../lib/db.js';
import { createTestDatabase } from '../../../lib/test-db.js';
import { auditEntries } from '../../audit/schema.js';
import { createAuth } from '../../auth/auth.js';
import { user, type UserRole } from '../../auth/schema.js';
import { divisions } from '../../divisions/schema.js';
import { tournaments } from '../../tournament/schema.js';

/** Fresh secrets and addresses per run: no fixed password in the repository. */
const pw = () => `pw-${randomUUID()}`;
const email = (label: string) => `${label}.${randomUUID().slice(0, 8)}@example.test`;

/**
 * PLT-001 item 1 (#1191): creating a tournament (`POST /api/admin/tournaments`) and changing one
 * (`PATCH /api/admin/t/:id/tournament` and the old `PATCH /api/admin/tournament`) read only the zod-validated body;
 * an invalid, malformed or form-encoded body is 400 VALIDATION_ERROR (never 500) and writes nothing.
 */
describe('PLT-001 AC1, ADM-011, ADM-002: tournament create and update read only validated input', () => {
  let db: Db;
  let cleanup: () => Promise<void>;
  let app: ReturnType<typeof createApp>;
  let id: string;
  const accounts: Record<string, { id: string; cookie: string }> = {};

  async function account(key: string, role: UserRole) {
    const auth = createAuth(db);
    const address = email(key);
    const password = pw();
    await auth.api.signUpEmail({ body: { email: address, password, name: `Účet ${key}` }, asResponse: false });
    await db.update(user).set({ role, approvalStatus: 'approved', emailVerified: true }).where(eq(user.email, address));
    const res = await auth.api.signInEmail({ body: { email: address, password }, asResponse: true });
    const [row] = await db.select({ id: user.id }).from(user).where(eq(user.email, address));
    accounts[key] = { id: row!.id, cookie: res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ') };
  }

  const send = (who: string, method: string, path: string, body: string, contentType = 'application/json') =>
    app.request(path, { method, headers: { 'content-type': contentType, Cookie: accounts[who]!.cookie, 'x-request-id': randomUUID() }, body });

  const expectInvalid = async (res: Response, field?: string) => {
    expect(res.status).toBe(400);
    const body = (await res.json()) as { code: string; field?: string };
    expect(body.code).toBe('VALIDATION_ERROR');
    if (field !== undefined) expect(body.field).toBe(field);
  };

  const written = async () => ({
    tournaments: await db.select().from(tournaments),
    divisions: (await db.select().from(divisions)).length,
    audit: (await db.select().from(auditEntries)).length,
  });

  beforeAll(async () => {
    ({ db, cleanup } = await createTestDatabase());
    app = createApp({ db, staticDir: '/nonexistent-static-dir' });
    await account('admin', 'platform_admin');
    await account('jozef', 'organiser');
    id = `t${randomUUID().replace(/-/g, '').slice(0, 9)}`;
    await db.insert(tournaments).values({
      id, name: 'Turnaj Prešov', date: '2026-12-29', venue: 'Prešov', status: 'Draft',
      settings: '{}', refereePinHash: `test-pin-hash-not-real-${randomUUID()}`, ownerId: accounts.jozef!.id,
    });
  }, 60000);

  afterAll(async () => {
    await cleanup?.();
  });

  it('PLT-001 AC1, ADM-011 AC2: creating a tournament with a missing or wrong-type field, malformed JSON or a form body is 400 and creates nothing', async () => {
    const before = await written();
    const post = (body: string, contentType?: string) => send('jozef', 'POST', '/api/admin/tournaments', body, contentType);
    await expectInvalid(await post(JSON.stringify({ name: 'Vianočný turnaj', date: '2026-12-29' })), 'venue');
    await expectInvalid(await post(JSON.stringify({ name: 42, date: '2026-12-29', venue: 'Košice' })), 'name');
    await expectInvalid(await post(JSON.stringify({ name: '   ', date: '2026-12-29', venue: 'Košice' })), 'name');
    await expectInvalid(await post(JSON.stringify({ name: 'Vianočný turnaj', date: '29.12.2026', venue: 'Košice' })), 'date');
    // Strict: a client can never set the owner or the state.
    await expectInvalid(await post(JSON.stringify({ name: 'Vianočný turnaj', date: '2026-12-29', venue: 'Košice', status: 'Running' })));
    await expectInvalid(await post('{"name":'));
    await expectInvalid(await post(new URLSearchParams({ name: 'Vianočný turnaj', date: '2026-12-29', venue: 'Košice' }).toString(), 'application/x-www-form-urlencoded'));
    expect(await written()).toEqual(before);
  });

  it('PLT-001 AC1: a valid create still answers 201 (behaviour for valid input unchanged)', async () => {
    const res = await send('jozef', 'POST', '/api/admin/tournaments', JSON.stringify({ name: 'Vianočný turnaj', date: '2026-12-29', venue: 'Košice' }));
    expect(res.status).toBe(201);
  });

  it('PLT-001 AC1, ADM-002 AC1: updating a tournament with a wrong-type field, malformed JSON or a form body is 400 and changes nothing (both mounts)', async () => {
    const before = await written();
    const patches: [string, string][] = [['jozef', `/api/admin/t/${id}/tournament`], ['admin', '/api/admin/tournament']];
    for (const [who, path] of patches) {
      const patch = (body: string, contentType?: string) => send(who, 'PATCH', path, body, contentType);
      await expectInvalid(await patch(JSON.stringify({ name: 42 })), 'name');
      await expectInvalid(await patch(JSON.stringify({ name: '' })), 'name');
      await expectInvalid(await patch(JSON.stringify({ refereePin: 1234 })), 'refereePin');
      await expectInvalid(await patch(JSON.stringify({ refereePin: '123' })), 'refereePin');
      await expectInvalid(await patch(JSON.stringify({ buffetPin: '123456789' })), 'buffetPin');
      await expectInvalid(await patch(JSON.stringify({ registrationAction: 'reopen' })), 'registrationAction');
      await expectInvalid(await patch(JSON.stringify({ ownerId: accounts.admin!.id })));
      await expectInvalid(await patch('{"name":'));
      await expectInvalid(await patch(new URLSearchParams({ name: 'Turnaj Košice' }).toString(), 'application/x-www-form-urlencoded'));
    }
    expect(await written()).toEqual(before);
  });

  it('PLT-001 AC1: a valid update still answers 200 (behaviour for valid input unchanged)', async () => {
    const res = await send('jozef', 'PATCH', `/api/admin/t/${id}/tournament`, JSON.stringify({ venue: 'Žilina' }));
    expect(res.status).toBe(200);
    expect((await db.select().from(tournaments).where(eq(tournaments.id, id)))[0]!.venue).toBe('Žilina');
  });
});
