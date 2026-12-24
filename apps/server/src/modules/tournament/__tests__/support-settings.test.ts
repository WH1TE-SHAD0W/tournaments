import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../app.js';
import type { Db } from '../../../lib/db.js';
import { createTestDatabase } from '../../../lib/test-db.js';
import { auditEntries } from '../../audit/schema.js';
import { createAuth } from '../../auth/auth.js';
import { user, type ApprovalStatus, type UserRole } from '../../auth/schema.js';
import { tournaments, type TournamentStatus } from '../schema.js';

/** Fresh secrets and addresses per run: no fixed password in the repository. */
const pw = () => `pw-${randomUUID()}`;
const address = (label: string) => `${label}.${randomUUID().slice(0, 8)}@example.test`;

// A published example IBAN and an invented recipient, never a real account.
const IBAN = 'SK3112000000198742637541';
const DETAILS = { enabled: true, iban: IBAN, recipient: 'Klub Príklad', text: 'Ďakujeme za podporu.' };

interface View { version: string; settings: { support?: unknown; queueDepth?: number; tvTimeoutIcon?: boolean } }

describe('Support settings (SPN-011, #1491)', () => {
  let db: Db;
  let cleanup: () => Promise<void>;
  let app: ReturnType<typeof createApp>;
  const accounts: Record<string, { id: string; email: string; cookie: string }> = {};

  async function account(key: string, role: UserRole, approvalStatus: ApprovalStatus) {
    const auth = createAuth(db);
    const email = address(key);
    const password = pw();
    await auth.api.signUpEmail({ body: { email, password, name: `Účet ${key}` }, asResponse: false });
    await db.update(user).set({ role, approvalStatus, emailVerified: true }).where(eq(user.email, email));
    const res = await auth.api.signInEmail({ body: { email, password }, asResponse: true });
    const cookie = res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    const [row] = await db.select({ id: user.id }).from(user).where(eq(user.email, email));
    accounts[key] = { id: row!.id, email, cookie };
  }

  const call = (who: string | null, method: string, path: string, body?: unknown) =>
    app.request(path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(who ? { Cookie: accounts[who]?.cookie ?? who } : {}),
        ...(method !== 'GET' ? { 'x-request-id': randomUUID() } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  async function seed(settings: Record<string, unknown> = {}, status: TournamentStatus = 'Draft') {
    const id = `t${randomUUID().replace(/-/g, '').slice(0, 9)}`;
    await db.insert(tournaments).values({
      id, name: 'Turnaj o pohár', date: '2026-12-29', venue: 'Prešov', status, settings: JSON.stringify(settings),
      refereePinHash: `test-pin-hash-not-real-${randomUUID()}`, ownerId: accounts.jozef!.id,
    });
    return id;
  }

  const setup = (id: string) => `/api/admin/t/${id}/tournament`;
  const save = (id: string, support: unknown, who = 'jozef') => call(who, 'PATCH', setup(id), { settings: { support } });
  const stored = async (id: string) =>
    JSON.parse((await db.select().from(tournaments).where(eq(tournaments.id, id)))[0]!.settings) as View['settings'];
  const summaryText = async (id: string) => (await call(null, 'GET', `/api/public/t/${id}/tournament`)).text();
  const summary = async (id: string) => (JSON.parse(await summaryText(id)) as { support: unknown }).support;

  beforeAll(async () => {
    ({ db, cleanup } = await createTestDatabase());
    app = createApp({ db, staticDir: '/nonexistent-static-dir' });
    await account('admin', 'platform_admin', 'approved');
    await account('jozef', 'organiser', 'approved');
    await account('maria', 'organiser', 'approved');
  });

  afterAll(async () => {
    await cleanup?.();
  });

  it('SPN-011 AC1: support is off for a new tournament, and each tournament has its own details', async () => {
    const first = await seed();
    const second = await seed();
    expect(await summary(first)).toBeNull();
    expect((await save(first, DETAILS)).status).toBe(200);
    expect(await summary(first)).toEqual({ iban: IBAN, recipient: 'Klub Príklad', text: 'Ďakujeme za podporu.' });
    expect(await summary(second)).toBeNull();
    expect((await stored(second)).support).toBeUndefined();
  });

  it('SPN-011 AC2: spaces and lower case are accepted and stored without spaces in upper case; the text is optional', async () => {
    const id = await seed();
    const res = await save(id, { enabled: true, iban: ' sk31 1200 0000 1987 4263 7541 ', recipient: '  Klub Príklad  ' });
    expect(res.status).toBe(200);
    expect((await stored(id)).support).toEqual({ enabled: true, iban: IBAN, recipient: 'Klub Príklad', text: '' });
  });

  it('SPN-011 AC2: the recipient takes 70 characters and the text 300, not one more', async () => {
    const id = await seed();
    expect((await save(id, { ...DETAILS, recipient: 'č'.repeat(70), text: 'ž'.repeat(300) })).status).toBe(200);
    for (const [field, value] of [['recipient', 'č'.repeat(71)], ['text', 'ž'.repeat(301)]] as const) {
      const res = await save(id, { [field]: value });
      expect(res.status, field).toBe(400);
      expect(await res.json()).toEqual({ code: 'VALIDATION_ERROR', field: `settings.support.${field}` });
    }
  });

  it('SPN-011 AC2: a wrong checksum, a short IBAN and a name with a tab are refused with the field, never echoed', async () => {
    const id = await seed();
    for (const [change, field] of [
      [{ ...DETAILS, iban: 'SK32 1200 0000 1987 4263 7541' }, 'iban'],
      [{ ...DETAILS, iban: 'SK31 1200 0000 1987 4263 754' }, 'iban'],
      [{ ...DETAILS, enabled: false, iban: 'SK00' }, 'iban'],
      [{ ...DETAILS, recipient: 'Klub\tPríklad' }, 'recipient'],
      [{ ...DETAILS, recipient: '\u0301\u0301' }, 'recipient'],
    ] as const) {
      const res = await save(id, change);
      expect(res.status, JSON.stringify(change)).toBe(400);
      expect(await res.json()).toEqual({ code: 'VALIDATION_ERROR', field: `settings.support.${field}` });
    }
    expect((await stored(id)).support).toBeUndefined();
  });

  it('SPN-011 AC3: support cannot be switched on without a valid IBAN and a name, the missing field named', async () => {
    const id = await seed();
    for (const [change, field] of [
      [{ enabled: true }, 'iban'],
      [{ enabled: true, recipient: 'Klub Príklad' }, 'iban'],
      [{ enabled: true, iban: IBAN }, 'recipient'],
      [{ enabled: true, iban: IBAN, recipient: '   ' }, 'recipient'],
    ] as const) {
      const res = await save(id, change);
      expect(res.status, JSON.stringify(change)).toBe(400);
      expect(await res.json()).toEqual({ code: 'VALIDATION_ERROR', field: `settings.support.${field}` });
    }
    // Details entered first, switched on later: the switch alone is then enough.
    expect((await save(id, { iban: IBAN, recipient: 'Klub Príklad' })).status).toBe(200);
    expect((await save(id, { enabled: true })).status).toBe(200);
    expect(await summary(id)).toEqual({ iban: IBAN, recipient: 'Klub Príklad', text: '' });
  });

  it('SPN-011 AC3, AC5: switching off keeps the details, and the public summary then holds none of them', async () => {
    const id = await seed();
    await save(id, DETAILS);
    expect((await save(id, { enabled: false })).status).toBe(200);
    expect((await stored(id)).support).toEqual({ ...DETAILS, enabled: false });
    const text = await summaryText(id);
    expect((JSON.parse(text) as { support: unknown }).support).toBeNull();
    for (const secret of [IBAN, 'Klub Príklad', 'Ďakujeme']) expect(text).not.toContain(secret);
  });

  it('SPN-011 AC4: another organiser, a referee and a visitor can neither read nor change the details', async () => {
    const id = await seed();
    await save(id, DETAILS);
    expect((await call('jozef', 'PATCH', setup(id), { refereePin: '4826' })).status).toBe(200);
    const signin = await call(null, 'POST', `/api/referee/t/${id}/signin`, { pin: '4826' });
    expect(signin.status).toBe(200);
    const referee = signin.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    for (const [who, status] of [['maria', 403], [referee, 401], [null, 401]] as const) {
      for (const [method, body] of [['GET', undefined], ['PATCH', { settings: { support: { enabled: false } } }]] as const) {
        const res = await call(who, method, setup(id), body);
        expect(res.status, `${method} ${status}`).toBe(status);
        expect(await res.text()).not.toContain(IBAN);
      }
    }
    expect((await stored(id)).support).toEqual(DETAILS);
    expect((await call('admin', 'PATCH', setup(id), { settings: { support: { enabled: false } } })).status).toBe(200);
  });

  it('SPN-011 AC4: every change writes an audit entry with the state before and after, naming who', async () => {
    const id = await seed();
    await save(id, DETAILS);
    await save(id, { enabled: false });
    const entries = await db.select().from(auditEntries)
      .where(and(eq(auditEntries.what, 'tournament.update'), eq(auditEntries.tournamentId, id)));
    expect(entries).toHaveLength(2);
    expect(entries.every((entry) => entry.who === accounts.jozef!.email)).toBe(true);
    type Logged = { settings: { support?: { enabled: boolean } }; supportTextChanged?: boolean };
    const logged = entries.map((entry) => ({
      before: (typeof entry.before === 'string' ? JSON.parse(entry.before) : entry.before) as Logged,
      after: (typeof entry.after === 'string' ? JSON.parse(entry.after) : entry.after) as Logged,
    }));
    const on = logged.find((entry) => entry.after.settings.support?.enabled === true)!;
    const off = logged.find((entry) => entry.after.settings.support?.enabled === false)!;
    expect(on.before.settings.support).toBeUndefined();
    expect(on.after.settings.support).toEqual({ enabled: true, iban: IBAN, recipient: 'Klub Príklad' });
    expect(on.after.supportTextChanged).toBe(true);
    expect(off.before.settings.support).toEqual({ enabled: true, iban: IBAN, recipient: 'Klub Príklad' });
    expect(off.after.supportTextChanged).toBeUndefined();
    // The organiser's free text is in no entry (SPN-011 Default).
    expect(JSON.stringify(logged)).not.toContain('Ďakujeme');
  });

  it('SPN-011 AC1: saving other settings keeps the support details, and the other way round', async () => {
    const id = await seed({ queueDepth: 4 });
    await save(id, DETAILS);
    expect((await stored(id)).queueDepth).toBe(4);
    expect((await call('jozef', 'PATCH', setup(id), { settings: { tvTimeoutIcon: false } })).status).toBe(200);
    expect(await stored(id)).toMatchObject({ queueDepth: 4, tvTimeoutIcon: false, support: DETAILS });
  });

  it('SPN-011 AC4: support can be changed in every tournament state (Default)', async () => {
    for (const status of ['Running', 'Completed'] as const) {
      const id = await seed({}, status);
      expect((await save(id, DETAILS)).status, status).toBe(200);
    }
  });
});
