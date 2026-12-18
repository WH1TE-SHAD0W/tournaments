import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../app.js';
import type { Db } from '../../../lib/db.js';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createLogger } from '../../../lib/logger.js';
import { decryptSecretCopy, encryptSecretCopy } from '../../../lib/secret-copy.js';
import { auditEntries } from '../../audit/schema.js';
import { createAuth } from '../../auth/auth.js';
import { user, type UserRole } from '../../auth/schema.js';
import { tournaments } from '../schema.js';

// Synthetic PINs only; 8 digits, too long to turn up in an id, a timestamp or a version by chance.
const PIN_A = '73019482';
const PIN_B = '40917365';
const pw = () => `pw-${randomUUID()}`;
const email = (label: string) => `${label}.${randomUUID().slice(0, 8)}@example.test`;

describe('ADM-004 items 4 to 10, PLT-013, PRV-005: the admin sees the current referee PIN', () => {
  let db: Db;
  let cleanup: () => Promise<void>;
  let app: ReturnType<typeof createApp>;
  const logged: string[] = [];
  const logger = createLogger((line) => logged.push(line));
  const accounts: Record<string, { id: string; cookie: string }> = {};

  async function account(key: string, role: UserRole) {
    const auth = createAuth(db);
    const address = email(key);
    const password = pw();
    await auth.api.signUpEmail({ body: { email: address, password, name: `Účet ${key}` }, asResponse: false });
    await db.update(user).set({ role, approvalStatus: 'approved', emailVerified: true }).where(eq(user.email, address));
    const res = await auth.api.signInEmail({ body: { email: address, password }, asResponse: true });
    const cookie = res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    const [row] = await db.select({ id: user.id }).from(user).where(eq(user.email, address));
    accounts[key] = { id: row!.id, cookie };
  }

  const call = (who: string | null, method: string, path: string, body?: unknown) =>
    app.request(path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(who ? { Cookie: accounts[who]!.cookie } : {}),
        ...(method !== 'GET' ? { 'x-request-id': randomUUID() } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  async function seedTournament(ownerKey: string) {
    const id = `t${randomUUID().replace(/-/g, '').slice(0, 9)}`;
    await db.insert(tournaments).values({
      id, name: 'Turnaj Prešov', date: '2026-12-29', venue: 'Prešov', status: 'Draft',
      settings: '{}', refereePinHash: 'default_pin_hash', ownerId: accounts[ownerKey]!.id,
    });
    return id;
  }

  async function setPin(who: string, id: string, pin: string) {
    const view = (await (await call(who, 'GET', `/api/admin/t/${id}/tournament`)).json()) as { version: string };
    return call(who, 'PATCH', `/api/admin/t/${id}/tournament`, { refereePin: pin, expectedVersion: view.version });
  }

  const rowOf = async (id: string) => (await db.select().from(tournaments).where(eq(tournaments.id, id)))[0]!;
  const showPin = (who: string | null, id: string) => call(who, 'GET', `/api/admin/t/${id}/tournament/pin`);

  beforeAll(async () => {
    ({ db, cleanup } = await createTestDatabase());
    app = createApp({ db, staticDir: '/nonexistent-static-dir', logger });
    await account('admin', 'platform_admin');
    await account('jozef', 'organiser');
    await account('maria', 'organiser');
  });

  afterAll(async () => {
    await cleanup?.();
  });

  it('ADM-004 AC4: setting the PIN stores the hash and an AES-256-GCM copy (never the plaintext) with the version bump', async () => {
    const id = await seedTournament('jozef');
    const before = await rowOf(id);
    expect(before.refereePinEncrypted).toBeNull();
    expect((await setPin('jozef', id, PIN_A)).status).toBe(200);
    const after = await rowOf(id);
    expect(after.pinVersion).toBe(before.pinVersion + 1);
    expect(after.refereePinHash).toMatch(/^[0-9a-f]{32}:[0-9a-f]{128}$/);
    expect(after.refereePinEncrypted).toMatch(/^pc1\./);
    expect(after.refereePinEncrypted).not.toContain(PIN_A);
    expect(decryptSecretCopy('referee-pin', id, after.refereePinEncrypted)).toBe(PIN_A);
    // A fresh nonce per copy: the same PIN encrypts differently each time.
    expect(encryptSecretCopy('referee-pin', id, PIN_A)).not.toBe(encryptSecretCopy('referee-pin', id, PIN_A));
  });

  it('ADM-004 AC4: a refused change (not 4 to 8 digits) leaves hash, copy and version as they were', async () => {
    const id = await seedTournament('jozef');
    await setPin('jozef', id, PIN_A);
    const before = await rowOf(id);
    for (const bad of ['123', '123456789', '12a4']) {
      expect((await setPin('jozef', id, bad)).status).toBe(400);
    }
    const after = await rowOf(id);
    expect(after).toMatchObject({ refereePinHash: before.refereePinHash, refereePinEncrypted: before.refereePinEncrypted, pinVersion: before.pinVersion });
  });

  it('ADM-004 AC5: the PIN comes only from GET …/tournament/pin, with Cache-Control: no-store, and is not in the ordinary read', async () => {
    const id = await seedTournament('jozef');
    await setPin('jozef', id, PIN_A);
    const read = await call('jozef', 'GET', `/api/admin/t/${id}/tournament`);
    const readText = await read.text();
    expect(readText).not.toContain(PIN_A);
    expect(readText).not.toContain('refereePinEncrypted');
    const res = await showPin('jozef', id);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ pin: PIN_A });
  });

  it('ADM-004 AC5: each tournament shows its own PIN, never another one', async () => {
    const first = await seedTournament('admin');
    const second = await seedTournament('admin');
    await setPin('admin', first, PIN_A);
    await setPin('admin', second, PIN_B);
    expect(await (await showPin('admin', first)).json()).toEqual({ pin: PIN_A });
    expect(await (await showPin('admin', second)).json()).toEqual({ pin: PIN_B });
    // A copy moved to the other tournament's row does not open (the tournament id is authenticated).
    await db.update(tournaments).set({ refereePinEncrypted: (await rowOf(first)).refereePinEncrypted }).where(eq(tournaments.id, second));
    const moved = await showPin('admin', second);
    expect(moved.status).toBe(409);
    expect(await moved.json()).toEqual({ code: 'PIN_COPY_UNAVAILABLE' });
  });

  it('ADM-004 AC6: the owner and a platform admin see it; another organiser, no session, a referee or the public never do', async () => {
    const id = await seedTournament('jozef');
    await setPin('jozef', id, PIN_A);
    expect((await showPin('jozef', id)).status).toBe(200);
    expect((await showPin('admin', id)).status).toBe(200);
    // Another organiser gets the same answer as an unknown tournament (ADR 0016, ADM-011 item 4).
    const other = await showPin('maria', id);
    expect(other.status).toBe(404);
    expect(await other.text()).not.toContain(PIN_A);
    const anonymous = await showPin(null, id);
    expect(anonymous.status).toBe(401);
    expect(await anonymous.text()).not.toContain(PIN_A);
    // The referee sign-in answers with a cookie, never the PIN; the old fixed mount is platform admins only.
    const signin = await app.request(`/api/referee/t/${id}/signin`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: PIN_A }) });
    expect(await signin.text()).not.toContain(PIN_A);
    const refereeCookie = signin.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    const asReferee = await app.request(`/api/admin/t/${id}/tournament/pin`, { headers: { Cookie: refereeCookie } });
    expect(asReferee.status).toBe(401);
    const fixedAsOrganiser = await call('jozef', 'GET', '/api/admin/tournament/pin');
    expect([401, 403]).toContain(fixedAsOrganiser.status);
    expect(await fixedAsOrganiser.text()).not.toContain(PIN_A);
  });

  it('ADM-004 AC7: each Show PIN writes an audit entry with who, which tournament and when, without the PIN', async () => {
    const id = await seedTournament('jozef');
    await setPin('jozef', id, PIN_A);
    await showPin('jozef', id);
    await showPin('admin', id);
    const entries = await db.select().from(auditEntries).where(and(eq(auditEntries.tournamentId, id), eq(auditEntries.what, 'tournament.referee_pin_show')));
    expect(entries).toHaveLength(2);
    for (const entry of entries) {
      expect(entry.who).toBeTruthy();
      expect(entry.createdAt).toBeInstanceOf(Date);
      expect(JSON.stringify(entry)).not.toContain(PIN_A);
    }
  });

  it('ADM-004 AC8, PRV-005 AC4: the PIN is in no other response, log line or audit entry', async () => {
    const id = await seedTournament('jozef');
    logged.length = 0;
    const set = await setPin('jozef', id, PIN_A);
    expect(await set.text()).not.toContain(PIN_A);
    await showPin('jozef', id);
    for (const path of [`/api/admin/t/${id}/tournament`, `/api/admin/t/${id}/audit`, `/api/public/t/${id}/tournament`]) {
      const res = await call('jozef', 'GET', path);
      expect(await res.text()).not.toContain(PIN_A);
    }
    expect(logged.join('\n')).not.toContain(PIN_A);
    const audit = await db.select().from(auditEntries).where(eq(auditEntries.tournamentId, id));
    expect(JSON.stringify(audit)).not.toContain(PIN_A);
  });

  it('ADM-004 AC9: no PIN set is 404 PIN_NOT_SET; a PIN without a readable copy is 409 PIN_COPY_UNAVAILABLE and referees still sign in', async () => {
    const id = await seedTournament('jozef');
    const none = await showPin('jozef', id);
    expect(none.status).toBe(404);
    expect(await none.json()).toEqual({ code: 'PIN_NOT_SET' });

    await setPin('jozef', id, PIN_A);
    // As if the PIN was set before the copy existed.
    await db.update(tournaments).set({ refereePinEncrypted: null }).where(eq(tournaments.id, id));
    const missing = await showPin('jozef', id);
    expect(missing.status).toBe(409);
    expect(await missing.json()).toEqual({ code: 'PIN_COPY_UNAVAILABLE' });
    const signin = await app.request(`/api/referee/t/${id}/signin`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: PIN_A }) });
    expect(signin.status).toBe(200);

    // Setting a new PIN replaces hash and copy, and the PIN shows again.
    await setPin('jozef', id, PIN_B);
    expect(await (await showPin('jozef', id)).json()).toEqual({ pin: PIN_B });
  });

  it('ADM-004 AC10: a change replaces the copy and the hash and bumps the version; the old copy is gone', async () => {
    const id = await seedTournament('jozef');
    await setPin('jozef', id, PIN_A);
    const first = await rowOf(id);
    await setPin('jozef', id, PIN_B);
    const second = await rowOf(id);
    expect(second.pinVersion).toBe(first.pinVersion + 1);
    expect(second.refereePinEncrypted).not.toBe(first.refereePinEncrypted);
    expect(second.refereePinHash).not.toBe(first.refereePinHash);
    expect(decryptSecretCopy('referee-pin', id, second.refereePinEncrypted)).toBe(PIN_B);
    expect(await (await showPin('jozef', id)).json()).toEqual({ pin: PIN_B });
  });

  it('PLT-013 AC3: a copy made under another key is unavailable (409), never a server error', async () => {
    const id = await seedTournament('jozef');
    await setPin('jozef', id, PIN_A);
    vi.stubEnv('PIN_ENCRYPTION_KEY', 'b'.repeat(64));
    try {
      const res = await showPin('jozef', id);
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ code: 'PIN_COPY_UNAVAILABLE' });
      // Damaged data is unavailable too.
      expect(decryptSecretCopy('referee-pin', id, 'pc1.not-a-real-copy')).toBeNull();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('PRV-005 AC1: the database holds no plaintext PIN, only its hash and encrypted copy', async () => {
    const id = await seedTournament('jozef');
    await setPin('jozef', id, PIN_A);
    const dump = await db.execute(sql`SELECT row_to_json(t)::text AS row FROM tournaments t WHERE id = ${id}`);
    expect(JSON.stringify(dump.rows)).not.toContain(PIN_A);
  });
});
