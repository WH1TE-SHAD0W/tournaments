import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLogger } from '../../../lib/logger.js';
import { redact } from '../../../lib/redact.js';
import { createApp } from '../../../app.js';
import { createDb, type Db } from '../../../lib/db.js';
import { parseEnv } from '../../../lib/env.js';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createAuth, handleAuthRequest } from '../auth.js';
import { HASHED_PASSWORD_SQL_PATTERN } from '../credentials.js';
import { LOGIN_FAILURES_MAX, MAIL_PER_ACCOUNT_MAX } from '../routes.js';
import { account, session, user, verification } from '../schema.js';
import { createAdminAccount } from '../create-admin.js';
import { readAdminSeeds, seedAdmins } from '../seed.js';

const ORIGIN = 'http://localhost:3000';
const HASH_RE = new RegExp(HASHED_PASSWORD_SQL_PATTERN);
const PASSWORD_ONE = 'test-password-not-real-1';
const PASSWORD_TWO = 'test-password-not-real-2';

const seedEnv = (extra: Record<string, string> = {}): NodeJS.ProcessEnv => ({
  ADMIN_1_EMAIL: 'Admin.Jedna@example.test',
  ADMIN_1_PASSWORD: PASSWORD_ONE,
  ADMIN_1_NAME: 'Admin Jedna',
  ADMIN_2_EMAIL: 'admin.dva@example.test',
  ADMIN_2_PASSWORD: PASSWORD_TWO,
  ...extra,
});

let ipCounter = 0;
const freshIp = () => `10.20.${Math.floor(++ipCounter / 250)}.${(ipCounter % 250) + 1}`;

function cookieHeader(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .filter((c) => !c.endsWith('='))
    .join('; ');
}

describe('Admin sign-in through the app (ADM-001)', () => {
  let db: Db;
  let cleanup: () => Promise<void>;
  let app: ReturnType<typeof createApp>;
  const logLines: string[] = [];
  let resetMailFinished = false;
  const resetUrls = new Map<string, string>();
  const savedOrigin = process.env.APP_ORIGIN;

  beforeAll(async () => {
    process.env.APP_ORIGIN = ORIGIN;
    ({ db, cleanup } = await createTestDatabase());
    app = createApp({
      db,
      staticDir: '/nonexistent-static-dir',
      logger: createLogger((line) => logLines.push(line)),
      authSettings: {
        appOrigin: ORIGIN,
        mail: {
          // A slow mail server: the send ends long after the HTTP answer.
          async sendPasswordReset(to, url) {
            resetUrls.set(to, url);
            await new Promise((resolve) => setTimeout(resolve, 1500));
            resetMailFinished = true;
          },
          async sendVerification() {
            throw new Error('mail server down');
          },
        },
      },
    });
    await seedAdmins(db, seedEnv());
  });

  afterAll(async () => {
    if (savedOrigin === undefined) {
      delete process.env.APP_ORIGIN;
    } else {
      process.env.APP_ORIGIN = savedOrigin;
    }
    await cleanup();
  });

  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    app.request(`${ORIGIN}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGIN, 'cf-connecting-ip': freshIp(), ...headers },
      body: JSON.stringify(body),
    });

  const signIn = (email = 'admin.jedna@example.test', password = PASSWORD_ONE, headers: Record<string, string> = {}) =>
    post('/api/auth/sign-in/email', { email, password }, headers);

  async function counts() {
    return {
      users: (await db.select().from(user)).length,
      accounts: (await db.select().from(account)).length,
      sessions: (await db.select().from(session)).length,
    };
  }

  it('ADM-001 AC3: a public sign-up makes only a pending organiser, also with a role in the body', async () => {
    const before = await counts();
    const body = { email: 'intruder@example.test', password: `pw-${randomUUID()}`, name: 'Intruder', role: 'platform_admin' };

    const viaApp = await post('/api/auth/sign-up/email', body);
    expect(viaApp.status).toBe(200);

    const rows = await db.select().from(user).where(eq(user.email, 'intruder@example.test'));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ role: 'organiser', approvalStatus: 'pending', emailVerified: false });
    expect((await counts()).users).toBe(before.users + 1);
    expect((await counts()).sessions).toBe(before.sessions);
  });

  it('ADM-001 AC3: no other route can create or promote a user or change an email address', async () => {
    const before = await counts();
    const adminCookie = cookieHeader(await signIn());
    const attempts: Array<[string, string, unknown]> = [
      ['POST', '/api/auth/change-email', { newEmail: 'moved@example.test' }],
      ['POST', '/api/auth/update-user', { name: 'Other', role: 'platform_admin' }],
      ['POST', '/api/auth/delete-user', { password: PASSWORD_ONE }],
      ['POST', '/api/auth/sign-in/social', { provider: 'github' }],
      ['POST', '/api/auth/link-social', { provider: 'github' }],
      ['POST', '/api/auth/sign-up/anything', {}],
    ];
    for (const [method, path, body] of attempts) {
      const res = await app.request(`${ORIGIN}${path}`, {
        method,
        headers: { 'content-type': 'application/json', origin: ORIGIN, cookie: adminCookie },
        body: JSON.stringify(body),
      });
      expect(res.status, path).toBe(404);
    }
    const after = await counts();
    expect(after.users).toBe(before.users);
    expect(after.accounts).toBe(before.accounts);
    expect((await db.select().from(user).where(eq(user.email, 'admin.jedna@example.test')))).toHaveLength(1);
  });

  it('ADM-001 AC1: sign in, read the session, reach an admin route, sign out, be refused', async () => {
    const res = await signIn();
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = (await res.json()) as { token: string; user: { email: string; role?: string; name: string } };
    expect(body.user.email).toBe('admin.jedna@example.test');
    expect(body.user.role).toBe('platform_admin');

    const setCookie = res.headers.getSetCookie().join('\n');
    expect(setCookie).toMatch(/better-auth\.session_token=/);
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Lax/i);
    const cookie = cookieHeader(res);

    const sessionRes = await app.request(`${ORIGIN}/api/auth/get-session`, { headers: { cookie } });
    expect(sessionRes.status).toBe(200);
    const sessionBody = (await sessionRes.json()) as { user: { email: string }; session: { token?: string } } | null;
    expect(sessionBody?.user.email).toBe('admin.jedna@example.test');

    const adminRoute = await app.request(`${ORIGIN}/api/admin/players`, { headers: { cookie } });
    expect(adminRoute.status).toBe(200);
    expect((await app.request(`${ORIGIN}/api/admin/players`)).status).toBe(401);

    const out = await post('/api/auth/sign-out', {}, { cookie });
    expect(out.status).toBe(200);
    const refused = await app.request(`${ORIGIN}/api/admin/players`, { headers: { cookie } });
    expect(refused.status).toBe(401);
  });

  it('ADM-001 AC1: a wrong password and an unknown account get the same answer, a code and no prose', async () => {
    const wrong = await signIn('admin.jedna@example.test', 'test-password-wrong-1');
    const unknown = await signIn('nobody@example.test', 'test-password-wrong-1');
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(await wrong.json()).toEqual({ code: 'INVALID_EMAIL_OR_PASSWORD' });
    expect(await unknown.json()).toEqual({ code: 'INVALID_EMAIL_OR_PASSWORD' });
  });

  it('ADM-001 AC1: a browser that signed in before is refused after 10 wrong passwords, and only that browser', async () => {
    const ip = freshIp();
    const first = await signIn('admin.dva@example.test', PASSWORD_TWO, { 'cf-connecting-ip': ip });
    expect(first.status).toBe(200);
    const deviceCookie = first.headers.getSetCookie().find((c) => c.startsWith('rally-dev-admin-'));
    expect(deviceCookie).toBeDefined();
    expect(deviceCookie).toMatch(/HttpOnly/i);
    expect(deviceCookie).toMatch(/Secure/i);
    expect(deviceCookie).toMatch(/SameSite=Lax/i);
    expect(deviceCookie).toMatch(/Max-Age=\d{7,}/);
    const device = (deviceCookie ?? '').split(';')[0];

    for (let i = 0; i < LOGIN_FAILURES_MAX - 1; i += 1) {
      const res = await signIn('admin.dva@example.test', 'test-password-wrong-1', { 'cf-connecting-ip': ip, cookie: device });
      expect(res.status).toBe(401);
    }
    const blocked = await signIn('admin.dva@example.test', PASSWORD_TWO, { 'cf-connecting-ip': ip, cookie: device });
    expect(blocked.status).toBe(200); // the 10th try is still allowed, and a success clears the counter

    for (let i = 0; i < LOGIN_FAILURES_MAX; i += 1) {
      await signIn('admin.dva@example.test', 'test-password-wrong-1', { 'cf-connecting-ip': ip, cookie: device });
    }
    const refused = await signIn('admin.dva@example.test', PASSWORD_TWO, { 'cf-connecting-ip': ip, cookie: device });
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(Number(refused.headers.get('x-retry-after'))).toBeGreaterThan(0);
    expect(Number(refused.headers.get('x-retry-after'))).toBeLessThanOrEqual(300);
    expect(await refused.json()).toMatchObject({ code: 'RATE_LIMITED' });

    // Another browser on the same address, and the same browser's other account, are not refused.
    expect((await signIn('admin.dva@example.test', PASSWORD_TWO, { 'cf-connecting-ip': ip })).status).toBe(200);
    expect((await signIn('admin.jedna@example.test', PASSWORD_ONE, { 'cf-connecting-ip': ip, cookie: device })).status).toBe(200);
    // A forged or foreign device cookie counts as no cookie.
    const forged = device.replace(/=.*$/, '=0123456789abcdef0123456789abcdef.forged');
    expect((await signIn('admin.dva@example.test', PASSWORD_TWO, { 'cf-connecting-ip': ip, cookie: forged })).status).toBe(200);
  }, 60_000);

  it('ADM-001 AC1: nobody without the cookie is ever refused: after 10 failures the answers are slower, and a correct password works', async () => {
    const ip = freshIp();
    logLines.length = 0;
    for (let i = 0; i < LOGIN_FAILURES_MAX; i += 1) {
      expect((await signIn('admin.jedna@example.test', 'test-password-wrong-1', { 'cf-connecting-ip': ip })).status).toBe(401);
    }
    const started = Date.now();
    const slow = await signIn('admin.jedna@example.test', 'test-password-wrong-1', { 'cf-connecting-ip': ip });
    expect(slow.status).toBe(401);
    expect(Date.now() - started).toBeGreaterThanOrEqual(1400);

    const correct = await signIn('admin.jedna@example.test', PASSWORD_ONE, { 'cf-connecting-ip': ip });
    expect(correct.status).toBe(200);

    // One log line with a count and no address of an account.
    const warnings = logLines.filter((l) => l.includes('answers are queued'));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/"count":11/);
    expect(warnings[0]).not.toMatch(/jedna|example\.test/i);
  }, 30_000);

  it('ADM-001 AC1: only JSON is accepted, and a body without an email is refused', async () => {
    const form = await app.request(`${ORIGIN}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin: ORIGIN, 'cf-connecting-ip': freshIp() },
      body: 'email=admin.jedna%40example.test&password=test-password-not-real-1',
    });
    expect(form.status).toBe(415);
    expect(await form.json()).toEqual({ code: 'UNSUPPORTED_MEDIA_TYPE' });
    const noEmail = await post('/api/auth/sign-in/email', { password: PASSWORD_ONE });
    expect(noEmail.status).toBe(400);
    expect(await noEmail.json()).toEqual({ code: 'VALIDATION_ERROR' });
  });

  it('ADM-001 AC1: the reset mail is capped per account with the same 200, and a shared address never blocks it', async () => {
    const ip = freshIp();
    const answers: unknown[] = [];
    for (let i = 0; i < MAIL_PER_ACCOUNT_MAX + 3; i += 1) {
      const res = await post('/api/auth/request-password-reset', { email: 'cap.test@example.test' }, { 'cf-connecting-ip': ip });
      expect(res.status).toBe(200);
      answers.push(await res.json());
    }
    expect(new Set(answers.map((a) => JSON.stringify(a))).size).toBe(1);
    // Another account from the same address is not affected.
    expect((await post('/api/auth/request-password-reset', { email: 'cap.other@example.test' }, { 'cf-connecting-ip': ip })).status).toBe(200);
  });

  it('ADM-001 AC1: an APP_ORIGIN written with a trailing slash still accepts the browser\'s own Origin', async () => {
    const other = await createTestDatabase();
    try {
      await seedAdmins(other.db, seedEnv());
      const slashApp = createApp({ db: other.db, staticDir: '/nonexistent-static-dir', authSettings: { appOrigin: `${ORIGIN}/`, mail: { async sendPasswordReset() {}, async sendVerification() {} } } });
      const ok = await slashApp.request(`${ORIGIN}/api/auth/sign-in/email`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: ORIGIN, 'cf-connecting-ip': freshIp() },
        body: JSON.stringify({ email: 'admin.jedna@example.test', password: PASSWORD_ONE }),
      });
      expect(ok.status).toBe(200);
      const foreign = await slashApp.request(`${ORIGIN}/api/auth/sign-in/email`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://evil.example.test', 'cf-connecting-ip': freshIp() },
        body: JSON.stringify({ email: 'admin.jedna@example.test', password: PASSWORD_ONE }),
      });
      expect(foreign.status).toBe(403);
    } finally {
      await other.cleanup();
    }
  });

  it('ADM-001 AC1: over the mail cap a verification request gets its own normal answer, not the reset answer', async () => {
    const ip = freshIp();
    const email = 'cap.verify@example.test';
    let normal: unknown;
    let capped: unknown;
    for (let i = 0; i < MAIL_PER_ACCOUNT_MAX + 2; i += 1) {
      const res = await post('/api/auth/send-verification-email', { email }, { 'cf-connecting-ip': ip });
      expect(res.status).toBe(200);
      const body = await res.json();
      if (i === 0) normal = body;
      capped = body;
    }
    expect(capped).toEqual(normal);
    const reset = await (await post('/api/auth/request-password-reset', { email: 'cap.verify.reset@example.test' })).json();
    expect(capped).not.toEqual(reset);
  });

  it('ADM-001 AC1: a device with its cookie is let in while another browser of the same address waits in the queue', async () => {
    const ip = freshIp();
    const first = await signIn('admin.dva@example.test', PASSWORD_TWO, { 'cf-connecting-ip': ip });
    const device = first.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c.startsWith('rally-dev-admin-')) ?? '';
    expect(device).not.toBe('');
    for (let i = 0; i < LOGIN_FAILURES_MAX; i += 1) {
      await signIn('admin.dva@example.test', 'test-password-wrong-1', { 'cf-connecting-ip': ip });
    }
    const queued = signIn('admin.dva@example.test', 'test-password-wrong-1', { 'cf-connecting-ip': ip });
    const started = Date.now();
    const known = await signIn('admin.dva@example.test', PASSWORD_TWO, { 'cf-connecting-ip': ip, cookie: device });
    expect(known.status).toBe(200);
    expect(Date.now() - started).toBeLessThan(1400);
    expect((await queued).status).toBe(401);
  }, 30_000);

  it('ADM-001 AC1: a foreign Origin, redirectTo and callbackURL are refused with 403', async () => {
    const foreign = await post('/api/auth/sign-in/email', { email: 'admin.jedna@example.test', password: PASSWORD_ONE }, { origin: 'https://evil.example.test' });
    expect(foreign.status).toBe(403);
    const redirectTo = await post('/api/auth/request-password-reset', { email: 'admin.jedna@example.test', redirectTo: 'https://evil.example.test/steal' });
    expect(redirectTo.status).toBe(403);
    const callback = await app.request(`${ORIGIN}/api/auth/reset-password/some-token?callbackURL=${encodeURIComponent('https://evil.example.test/')}`, { headers: { origin: ORIGIN } });
    expect(callback.status).toBe(403);
    const verify = await app.request(`${ORIGIN}/api/auth/verify-email?token=test-token-not-real&callbackURL=${encodeURIComponent('https://evil.example.test/')}`);
    expect(verify.status).toBe(403);
  });

  it('ADM-001 AC1: change-password is not offered, and the bodies carry no session token', async () => {
    const res = await signIn('admin.jedna@example.test', PASSWORD_ONE);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).not.toHaveProperty('token');
    const cookie = cookieHeader(res);
    expect((await post('/api/auth/change-password', { currentPassword: PASSWORD_ONE, newPassword: 'test-password-new-99' }, { cookie })).status).toBe(404);
    const sessionBody = (await (await app.request(`${ORIGIN}/api/auth/get-session`, { headers: { cookie } })).json()) as { session: Record<string, unknown> };
    expect(sessionBody.session).not.toHaveProperty('token');
    expect(sessionBody.session).toHaveProperty('expiresAt');
  });

  it('ADM-001 AC1: password reset answers the same for an unknown account and ends the other sessions', async () => {
    const known = await post('/api/auth/request-password-reset', { email: 'admin.dva@example.test' });
    const unknown = await post('/api/auth/request-password-reset', { email: 'nobody@example.test' });
    expect(known.status).toBe(200);
    expect(unknown.status).toBe(200);
    expect(await known.json()).toEqual(await unknown.json());

    const cookieBefore = cookieHeader(await signIn('admin.dva@example.test', PASSWORD_TWO));
    expect((await app.request(`${ORIGIN}/api/admin/players`, { headers: { cookie: cookieBefore } })).status).toBe(200);

    await new Promise((resolve) => setTimeout(resolve, 100));
    const token = /reset-password\/([^?]+)/.exec(resetUrls.get('admin.dva@example.test') ?? '')?.[1] ?? '';
    expect(token).not.toBe('');
    // The token is stored hashed: the table does not hold it.
    const stored = await db.select().from(verification);
    expect(stored.some((v) => v.identifier.includes(token))).toBe(false);
    const reset = await post('/api/auth/reset-password', { token, newPassword: 'test-password-new-12' });
    expect(reset.status).toBe(200);

    expect((await app.request(`${ORIGIN}/api/admin/players`, { headers: { cookie: cookieBefore } })).status).toBe(401);
    expect((await signIn('admin.dva@example.test', PASSWORD_TWO)).status).toBe(401);
    expect((await signIn('admin.dva@example.test', 'test-password-new-12')).status).toBe(200);
  });

  it('ADM-001 AC3: the start creates the accounts hashed and verified, and never changes an existing one', async () => {
    const [one] = await db.select().from(user).where(eq(user.email, 'admin.jedna@example.test'));
    expect(one.role).toBe('platform_admin');
    expect(one.approvalStatus).toBe('approved');
    expect(one.emailVerified).toBe(true);
    expect(one.name).toBe('Admin Jedna');
    const [credential] = await db.select().from(account).where(eq(account.userId, one.id));
    expect(credential.password).toMatch(HASH_RE);
    expect(credential.password).not.toContain(PASSWORD_ONE);

    const before = credential.password;
    const again = await seedAdmins(db, seedEnv({ ADMIN_1_PASSWORD: 'test-password-changed-1', ADMIN_1_NAME: 'Changed' }));
    expect(again.created).toBe(0);
    const [still] = await db.select().from(account).where(eq(account.userId, one.id));
    expect(still.password).toBe(before);
    expect((await db.select().from(user).where(eq(user.id, one.id)))[0].name).toBe('Admin Jedna');
  });

  it('ADM-001 AC3: two instances starting at once create each account once', async () => {
    const { db: other, cleanup: cleanOther } = await createTestDatabase();
    try {
      const results = await Promise.all([seedAdmins(other, seedEnv()), seedAdmins(other, seedEnv())]);
      expect(results.reduce((sum, r) => sum + r.created, 0)).toBe(2);
      expect(await other.select().from(user)).toHaveLength(2);
      expect(await other.select().from(account)).toHaveLength(2);
    } finally {
      await cleanOther();
    }
  });

  it('ADM-001 AC3: a short or half-given password stops the start naming the variable, not the value', () => {
    expect(() => readAdminSeeds(seedEnv({ ADMIN_2_PASSWORD: 'short-pw' }))).toThrow(/ADMIN_2_PASSWORD/);
    try {
      readAdminSeeds(seedEnv({ ADMIN_2_PASSWORD: 'short-pw' }));
    } catch (err) {
      expect(String(err)).not.toContain('short-pw');
    }
    expect(() => readAdminSeeds({ ADMIN_1_EMAIL: 'admin.jedna@example.test' })).toThrow(/ADMIN_1_PASSWORD/);
    expect(readAdminSeeds({ ADMIN_1_EMAIL: '', ADMIN_1_PASSWORD: '', ADMIN_2_EMAIL: '' })).toEqual([]);
    expect(() => parseEnv({ DATABASE_URL: 'postgres://u@h/d', ADMIN_1_PASSWORD: 'short-pw' })).toThrow(/ADMIN_1_PASSWORD/);
    expect(parseEnv({ DATABASE_URL: 'postgres://u@h/d', ADMIN_1_EMAIL: '', ADMIN_1_PASSWORD: '' }).ADMIN_1_EMAIL).toBeUndefined();
  });

  it('ADM-001 AC3: the start writes nothing about the accounts to the log', async () => {
    const { db: other, cleanup: cleanOther } = await createTestDatabase();
    const lines: string[] = [];
    const original = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: unknown) => {
      lines.push(String(chunk));
      return true;
    }) as typeof process.stdout.write;
    try {
      await seedAdmins(other, seedEnv());
    } finally {
      process.stdout.write = original;
      await cleanOther();
    }
    const output = lines.join('');
    expect(output).not.toMatch(/jedna|dva|example\.test|test-password/i);
  });

  it('ADM-001 AC3: a readable password left by the old code is hashed in place and then works for sign-in', async () => {
    const now = new Date();
    await db.insert(user).values({ id: 'u-old', name: 'Old', email: 'old.admin@example.test', emailVerified: true, role: 'platform_admin', createdAt: now, updatedAt: now });
    await db.insert(account).values({ id: 'a-old', accountId: 'u-old', providerId: 'credential', userId: 'u-old', password: 'test-password-old-12', createdAt: now, updatedAt: now });

    expect((await signIn('old.admin@example.test', 'test-password-old-12')).status).not.toBe(200);
    const result = await seedAdmins(db, {});
    expect(result.rehashed).toBe(1);
    const [stored] = await db.select().from(account).where(eq(account.id, 'a-old'));
    expect(stored.password).toMatch(HASH_RE);
    expect((await signIn('old.admin@example.test', 'test-password-old-12')).status).toBe(200);
    expect((await seedAdmins(db, {})).rehashed).toBe(0);
  });

  it('ADM-001 AC3: the admin command stores a hashed password that signs in, and refuses a short one', async () => {
    await createAdminAccount('New.Operator@example.test', 'test-password-cli-12', 'Operator', db);
    const [created] = await db.select().from(user).where(eq(user.email, 'new.operator@example.test'));
    const [credential] = await db.select().from(account).where(eq(account.userId, created.id));
    expect(credential.password).toMatch(HASH_RE);
    expect((await signIn('new.operator@example.test', 'test-password-cli-12')).status).toBe(200);
    await expect(createAdminAccount('x@example.test', 'short', 'X', db)).rejects.toThrow(/at least 12/);
  });

  it('ADM-001 AC3: an operator reset deletes the reset tokens already mailed to that user, in the same step as the sessions', async () => {
    await createAdminAccount('reset.tokens@example.test', 'test-password-first-12', 'Operator', db);
    const [owner] = await db.select().from(user).where(eq(user.email, 'reset.tokens@example.test'));
    await db.insert(verification).values({ id: 'v-reset-1', identifier: 'reset-password:test-token-not-real', value: owner.id, expiresAt: new Date(Date.now() + 3600_000) });
    await createAdminAccount('reset.tokens@example.test', 'test-password-second-12', 'Operator', db);
    expect(await db.select().from(verification).where(eq(verification.id, 'v-reset-1'))).toHaveLength(0);
  });

  it('ADM-001 AC1: the reset mail is sent in the background, so a known address does not answer later than an unknown one', async () => {
    resetMailFinished = false;
    const started = Date.now();
    const res = await post('/api/auth/request-password-reset', { email: 'admin.jedna@example.test' });
    expect(res.status).toBe(200);
    expect(resetMailFinished).toBe(false);
    expect(Date.now() - started).toBeLessThan(1400);
    await new Promise((resolve) => setTimeout(resolve, 1700));
    expect(resetMailFinished).toBe(true);
  });

  it('ADM-001 AC1: a failing mail send does not break the answer and leaves nothing unhandled', async () => {
    const res = await post('/api/auth/send-verification-email', { email: 'admin.jedna@example.test' });
    expect([200, 400]).toContain(res.status);
    await new Promise((resolve) => setTimeout(resolve, 50));
  });

  it('PRV-001 AC1: the reset token in the path of the emailed link is not kept in the request log', async () => {
    logLines.length = 0;
    const token = 'test-token-not-real';
    await app.request(`${ORIGIN}/api/auth/reset-password/${token}?callbackURL=%2F`, { headers: { origin: ORIGIN } });
    const logged = logLines.join('\n');
    expect(logged).toContain('/api/auth/reset-password/');
    expect(logged).not.toContain(token);
    expect(redact(`/api/auth/reset-password/${token}`)).not.toContain(token);
    expect(redact('/api/auth/verify-email?token=test-token-not-real&callbackURL=/')).not.toContain(token);
  });

  it('PRV-005 AC3: an opened verification link that is refused by a redirect writes one line without its token (#1537)', async () => {
    logLines.length = 0;
    const res = await app.request(`${ORIGIN}/api/auth/verify-email?token=test-token-not-real&callbackURL=%2F`, { headers: { origin: ORIGIN } });
    expect(res.status).toBe(302);
    const requests = logLines.map((line) => JSON.parse(line) as Record<string, unknown>).filter((line) => 'durationMs' in line);
    expect(requests).toEqual([expect.objectContaining({ method: 'GET', path: '/api/auth/verify-email', status: 302 })]);
    expect(logLines.join('\n')).not.toContain('test-token-not-real');
  });

  it('ADM-001 AC3: a failed insert logs and throws a database code only, never the address or the password', async () => {
    const { db: other, cleanup: cleanOther } = await createTestDatabase();
    const lines: string[] = [];
    const original = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: unknown) => {
      lines.push(String(chunk));
      return true;
    }) as typeof process.stdout.write;
    let message = '';
    try {
      // A NUL byte in the address makes Postgres refuse the insert, and Drizzle's error text carries the values.
      await seedAdmins(other, { ADMIN_1_EMAIL: 'nul\u0000.admin@example.test', ADMIN_1_PASSWORD: 'test-password-fail-12' });
    } catch (err) {
      message = String(err);
    }
    let createMessage = '';
    try {
      await createAdminAccount('nul\u0000.admin@example.test', 'test-password-fail-12', 'X', other);
    } catch (err) {
      createMessage = String(err);
    } finally {
      process.stdout.write = original;
      await cleanOther();
    }
    const output = lines.join('') + message + createMessage;
    expect(message).toMatch(/ADMIN_SEED_FAILED \(\w{5}\)/);
    expect(createMessage).toMatch(/ADMIN_CREATE_FAILED \(\w{5}\)/);
    expect(output).not.toMatch(/nul|admin@example|test-password|insert into/i);
    expect(lines.join('')).toMatch(/"code":"\w{5}"/);
  });

  it('ADM-001 AC1: in production the server does not start without APP_ORIGIN, naming the setting', () => {
    expect(() => createAuth(db, { production: true, appOrigin: undefined })).toThrow(/APP_ORIGIN/);
    expect(() => createAuth(db, { production: true, appOrigin: 'https://rally.example.test' })).not.toThrow();
  });

  it('ADM-001 AC1: the sign-in screen contract: get-session is null with 200 when signed out, sign-out takes {}', async () => {
    const res = await app.request(`${ORIGIN}/api/auth/get-session`);
    expect(res.status).toBe(200);
    expect(await res.json()).toBeNull();
    expect((await post('/api/auth/sign-out', {})).status).toBe(200);
  });

  it('ADM-001 AC1: the sign-in screen contract: exact status and code for a wrong password, an unknown address and an unverified account', async () => {
    const now = new Date();
    await db.insert(user).values({ id: 'u-unverified', name: 'Unverified Admin', email: 'unverified@example.test', emailVerified: false, role: 'platform_admin', createdAt: now, updatedAt: now });
    await seedAdmins(db, {});
    await createAdminAccount('verified.tmp@example.test', 'test-password-tmp-12', 'Tmp', db);
    const [tmp] = await db.select().from(user).where(eq(user.email, 'verified.tmp@example.test'));
    const [tmpAccount] = await db.select().from(account).where(eq(account.userId, tmp.id));
    await db.insert(account).values({ id: 'a-unverified', accountId: 'u-unverified', providerId: 'credential', userId: 'u-unverified', password: tmpAccount.password, createdAt: now, updatedAt: now });

    const wrong = await signIn('admin.jedna@example.test', 'test-password-wrong-1');
    const unknown = await signIn('nobody@example.test', 'test-password-wrong-1');
    const unverified = await signIn('unverified@example.test', 'test-password-tmp-12');
    expect([wrong.status, await wrong.json()]).toEqual([401, { code: 'INVALID_EMAIL_OR_PASSWORD' }]);
    expect([unknown.status, await unknown.json()]).toEqual([401, { code: 'INVALID_EMAIL_OR_PASSWORD' }]);
    expect([unverified.status, await unverified.json()]).toEqual([403, { code: 'EMAIL_NOT_VERIFIED' }]);
  });

  it('ADM-001 AC1: Better Auth logs a fixed message and a code only when the database fails', async () => {
    const broken = createDb(new pg.Pool({ connectionString: 'postgres://u:p@127.0.0.1:1/none' }));
    (broken.$client as unknown as { query: unknown }).query = () => Promise.reject(Object.assign(new Error('relation does not exist'), { code: '42P01' }));
    const lines: string[] = [];
    const original = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: unknown) => {
      lines.push(String(chunk));
      return true;
    }) as typeof process.stdout.write;
    try {
      const { response: answer } = await handleAuthRequest(
        createAuth(broken, { appOrigin: ORIGIN }),
        new Request(`${ORIGIN}/api/auth/sign-in/email`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: ORIGIN },
          body: JSON.stringify({ email: 'private.person@example.test', password: 'test-password-fail-12' }),
        }),
      );
      expect(answer.status).toBe(500);
    } finally {
      process.stdout.write = original;
      await broken.$client.end().catch(() => undefined);
    }
    const output = lines.join('');
    expect(output).toContain('Better Auth reported an error');
    expect(output).not.toMatch(/private\.person|example\.test|test-password|select |params/i);
  });

  it('ADM-001 AC3: a password reset by the operator command deletes that user\'s sessions in the same transaction', async () => {
    await createAdminAccount('session.admin@example.test', 'test-password-cli-12', 'Session Admin', db);
    const first = await signIn('session.admin@example.test', 'test-password-cli-12');
    const cookie = cookieHeader(first);
    expect((await app.request(`${ORIGIN}/api/admin/players`, { headers: { cookie } })).status).toBe(200);
    await createAdminAccount('session.admin@example.test', 'test-password-cli-13', 'Session Admin', db);
    expect((await app.request(`${ORIGIN}/api/admin/players`, { headers: { cookie } })).status).toBe(401);
    expect((await signIn('session.admin@example.test', 'test-password-cli-13')).status).toBe(200);
  });

  it('ADM-001 AC3: a password over 128 characters stops the start naming the variable', () => {
    const long = 'x'.repeat(129);
    expect(() => readAdminSeeds(seedEnv({ ADMIN_1_PASSWORD: long }))).toThrow(/ADMIN_1_PASSWORD/);
    expect(() => parseEnv({ DATABASE_URL: 'postgres://u@h/d', ADMIN_2_PASSWORD: long })).toThrow(/ADMIN_2_PASSWORD/);
    expect(readAdminSeeds(seedEnv({ ADMIN_1_PASSWORD: 'x'.repeat(128) }))).toHaveLength(2);
  });
});
