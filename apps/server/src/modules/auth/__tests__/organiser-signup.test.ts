import { randomUUID } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { Hono } from 'hono';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../app.js';
import { createConsoleSessionMiddleware } from '../../../lib/admin-middleware.js';
import type { Db } from '../../../lib/db.js';
import { signUpRateLimitSchema } from '../../../lib/env.js';
import { createLogger } from '../../../lib/logger.js';
import { createTestDatabase } from '../../../lib/test-db.js';
import { requireApprovedAccount, requireTournamentAccess, type TournamentEnv } from '../../../lib/tournament-access.js';
import { auditEntries } from '../../audit/schema.js';
import { tournaments } from '../../tournament/schema.js';
import { createAuth } from '../auth.js';
import { SIGN_UP_WINDOW_MS } from '../routes.js';
import { account, session, user } from '../schema.js';
import { seedAdmins } from '../seed.js';

const ORIGIN = 'http://localhost:3000';
/** Fresh secrets per run: no fixed password in the repository. */
const pw = () => `pw-${randomUUID()}`;
const email = (label: string) => `${label}.${randomUUID().slice(0, 8)}@example.test`;

let ipCounter = 0;
const freshIp = () => `10.30.${Math.floor(++ipCounter / 250)}.${(ipCounter % 250) + 1}`;

function cookieHeader(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .filter((c) => !c.endsWith('='))
    .join('; ');
}

describe('Organiser sign-up, approval and the per-tournament access check (ADM-009, ADM-010, ADM-011 item 4, PLT-004 item 4)', () => {
  let db: Db;
  let cleanup: () => Promise<void>;
  let app: ReturnType<typeof createApp>;
  let auth: ReturnType<typeof createAuth>;
  const logLines: string[] = [];
  const verificationMails: Array<{ to: string; url: string }> = [];
  const adminEmail = email('admin.jedna');
  const adminPassword = pw();
  let adminCookie = '';
  const savedLimit = process.env.SIGNUP_RATE_LIMIT;

  beforeAll(async () => {
    delete process.env.SIGNUP_RATE_LIMIT;
    ({ db, cleanup } = await createTestDatabase());
    const authSettings = {
      appOrigin: ORIGIN,
      mail: {
        async sendPasswordReset() {},
        async sendVerification(to: string, url: string) {
          verificationMails.push({ to, url });
        },
      },
    };
    app = createApp({ db, staticDir: '/nonexistent-static-dir', logger: createLogger((l) => logLines.push(l)), authSettings });
    auth = createAuth(db, authSettings);
    await seedAdmins(db, { ADMIN_1_EMAIL: adminEmail, ADMIN_1_PASSWORD: adminPassword, ADMIN_1_NAME: 'Admin Jedna' });
    adminCookie = await signIn(adminEmail, adminPassword).then(cookieHeader);
  });

  afterAll(async () => {
    if (savedLimit === undefined) delete process.env.SIGNUP_RATE_LIMIT;
    else process.env.SIGNUP_RATE_LIMIT = savedLimit;
    await cleanup();
  });

  const post = (target: { request: (url: string, init: RequestInit) => Response | Promise<Response> }, path: string, body: unknown, headers: Record<string, string> = {}) =>
    Promise.resolve(target.request(`${ORIGIN}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGIN, 'cf-connecting-ip': freshIp(), ...headers },
      body: JSON.stringify(body),
    }));
  const signUp = (body: Record<string, unknown>, headers: Record<string, string> = {}) => post(app, '/api/auth/sign-up/email', body, headers);
  const signIn = (address: string, password: string) => post(app, '/api/auth/sign-in/email', { email: address, password });
  const mailsTo = (address: string) => verificationMails.filter((m) => m.to === address);

  async function waitForMail(address: string): Promise<string> {
    for (let i = 0; i < 50 && mailsTo(address).length === 0; i += 1) await new Promise((r) => setTimeout(r, 20));
    const mail = mailsTo(address)[0];
    expect(mail, 'verification mail').toBeDefined();
    return mail.url;
  }

  /** Signs up, follows the verification link and signs in; returns the session cookie. */
  async function verifiedOrganiser(address: string, password = pw()): Promise<{ cookie: string; id: string }> {
    expect((await signUp({ email: address, password, name: 'Jana Kováčová' })).status).toBe(200);
    const link = new URL(await waitForMail(address));
    expect((await app.request(`${ORIGIN}${link.pathname}${link.search}`)).status).toBeLessThan(400);
    const res = await signIn(address, password);
    expect(res.status).toBe(200);
    const [row] = await db.select({ id: user.id }).from(user).where(eq(user.email, address));
    return { cookie: cookieHeader(res), id: row.id };
  }

  /** A console app with the real session middleware and the two guards, as #1026 mounts them. */
  function guardedApp() {
    return new Hono<TournamentEnv>()
      .use('*', createConsoleSessionMiddleware(auth) as never)
      .post('/tournaments', requireApprovedAccount() as never, (c) => c.json({ created: true }, 201))
      .get('/t/:tournamentId', requireTournamentAccess(db), (c) => c.json({ id: c.get('tournament').id }));
  }

  async function makeTournament(ownerId: string | null): Promise<string> {
    const id = randomUUID().replace(/-/g, '').slice(0, 10);
    await db.insert(tournaments).values({ id, name: 'Pohár Kováčovej', date: '2026-12-29', venue: 'Telocvičňa', refereePinHash: 'x', ownerId });
    return id;
  }

  it('ADM-009 AC1: anyone signs up as an organiser; the account must verify its email before it can sign in', async () => {
    const address = email('jana.kovacova');
    const password = pw();
    const res = await signUp({ email: address, password, name: 'Jana Kováčová' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: true });
    expect(res.headers.getSetCookie()).toHaveLength(0);
    expect(res.headers.get('cache-control')).toBe('no-store');

    const [row] = await db.select().from(user).where(eq(user.email, address));
    expect(row).toMatchObject({ role: 'organiser', approvalStatus: 'pending', emailVerified: false, name: 'Jana Kováčová' });
    const [credential] = await db.select().from(account).where(eq(account.userId, row.id));
    expect(credential.password).not.toContain(password);

    // Not verified yet: refused.
    expect((await signIn(address, password)).status).toBe(403);

    const link = new URL(await waitForMail(address));
    await app.request(`${ORIGIN}${link.pathname}${link.search}`);
    const signedIn = await signIn(address, password);
    expect(signedIn.status).toBe(200);
    const sessionRes = await app.request(`${ORIGIN}/api/auth/get-session`, { headers: { cookie: cookieHeader(signedIn) } });
    const body = (await sessionRes.json()) as { user: { role: string; approvalStatus: string } };
    expect(body.user).toMatchObject({ role: 'organiser', approvalStatus: 'pending' });
  });

  it('ADM-009 AC1: the body cannot choose a role, an approval or a verified email; invalid fields get 400 with the field', async () => {
    const address = email('peter.horvath');
    const res = await signUp({
      email: address,
      password: pw(),
      name: 'Peter Horváth',
      role: 'platform_admin',
      approvalStatus: 'approved',
      emailVerified: true,
    });
    expect(res.status).toBe(200);
    const [row] = await db.select().from(user).where(eq(user.email, address));
    expect(row).toMatchObject({ role: 'organiser', approvalStatus: 'pending', emailVerified: false });

    const short = await signUp({ email: email('kratke'), password: 'x'.repeat(11), name: 'Eva Tóthová' });
    expect(short.status).toBe(400);
    expect(await short.json()).toEqual({ code: 'VALIDATION_ERROR', field: 'password' });
    expect((await signUp({ email: email('dlhe'), password: 'x'.repeat(129), name: 'Eva Tóthová' })).status).toBe(400);
    expect((await signUp({ email: email('presne'), password: 'y'.repeat(12), name: 'Eva Tóthová' })).status).toBe(200);
    expect(await (await signUp({ email: 'not-an-email', password: pw(), name: 'Eva Tóthová' })).json()).toEqual({ code: 'VALIDATION_ERROR', field: 'email' });
    expect(await (await signUp({ email: email('bez.mena'), password: pw(), name: '  ' })).json()).toEqual({ code: 'VALIDATION_ERROR', field: 'name' });
    expect((await signUp({ email: email('cudzi'), password: pw(), name: 'Eva Tóthová', callbackURL: 'https://evil.example.test/' })).status).toBe(400);
    expect((await signUp({ email: email('cudzi2'), password: pw(), name: 'Eva Tóthová', callbackURL: '//evil.example.test/' })).status).toBe(400);
    expect((await signUp({ email: email('domov'), password: pw(), name: 'Eva Tóthová', callbackURL: '/admin/sign-in' })).status).toBe(200);
  });

  it('ADM-009 AC2: a pending account can sign in, but creating a tournament is refused (403 ACCOUNT_PENDING)', async () => {
    const { cookie } = await verifiedOrganiser(email('martin.kovac'));
    const res = await post(guardedApp(), '/tournaments', {}, { cookie });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ code: 'ACCOUNT_PENDING' });
  });

  it('ADM-009 AC3, PLT-004 AC4: sign-ups are limited per address, 10 per hour, refused attempts included; over it 429 with the seconds to wait', async () => {
    expect(SIGN_UP_WINDOW_MS).toBe(60 * 60 * 1000);
    const ip = '10.99.0.1';
    // Five invalid attempts count as well.
    for (let i = 0; i < 5; i += 1) {
      expect((await signUp({ email: 'zle', password: '', name: '' }, { 'cf-connecting-ip': ip })).status).toBe(400);
    }
    for (let i = 0; i < 5; i += 1) {
      expect((await signUp({ email: email(`limit${i}`), password: pw(), name: 'Lucia Varga' }, { 'cf-connecting-ip': ip })).status).toBe(200);
    }
    const over = await signUp({ email: email('limit-over'), password: pw(), name: 'Lucia Varga' }, { 'cf-connecting-ip': ip });
    expect(over.status).toBe(429);
    const body = (await over.json()) as { code: string; retryAfter: number };
    expect(body.code).toBe('RATE_LIMITED');
    expect(body.retryAfter).toBeGreaterThan(3500);
    expect(over.headers.get('retry-after')).toBe(String(body.retryAfter));
    // Another address is not affected.
    expect((await signUp({ email: email('ina.adresa'), password: pw(), name: 'Lucia Varga' }, { 'cf-connecting-ip': '10.99.0.2' })).status).toBe(200);
  });

  it('PLT-004 AC4: SIGNUP_RATE_LIMIT adjusts the limit without a new image; empty means 10; 0, text and decimals are refused', async () => {
    expect(signUpRateLimitSchema.parse(undefined)).toBe(10);
    expect(signUpRateLimitSchema.parse('')).toBe(10);
    expect(signUpRateLimitSchema.parse('25')).toBe(25);
    for (const bad of ['0', '1.5', 'lots']) expect(signUpRateLimitSchema.safeParse(bad).success).toBe(false);
    process.env.SIGNUP_RATE_LIMIT = '0';
    expect(() => createApp({ db, staticDir: '/nonexistent-static-dir', authSettings: { appOrigin: ORIGIN } })).toThrow(/SIGNUP_RATE_LIMIT/);

    process.env.SIGNUP_RATE_LIMIT = '2';
    try {
      const small = createApp({ db, staticDir: '/nonexistent-static-dir', logger: createLogger(() => {}), authSettings: { appOrigin: ORIGIN, mail: { async sendPasswordReset() {}, async sendVerification() {} } } });
      const ip = '10.99.1.1';
      for (let i = 0; i < 2; i += 1) {
        expect((await post(small, '/api/auth/sign-up/email', { email: email(`maly${i}`), password: pw(), name: 'Ivan Baláž' }, { 'cf-connecting-ip': ip })).status).toBe(200);
      }
      expect((await post(small, '/api/auth/sign-up/email', { email: email('maly-over'), password: pw(), name: 'Ivan Baláž' }, { 'cf-connecting-ip': ip })).status).toBe(429);
    } finally {
      delete process.env.SIGNUP_RATE_LIMIT;
    }
  });

  it('ADM-009 AC5: an email that already has an account gets the same answer, and no account or mail is made', async () => {
    const address = email('zuzana.hudakova');
    const first = await signUp({ email: address, password: pw(), name: 'Zuzana Hudáková' });
    await waitForMail(address);
    const again = await signUp({ email: address.toUpperCase(), password: pw(), name: 'Iná Osoba' });
    expect(again.status).toBe(first.status);
    expect(await again.json()).toEqual({ status: true });
    expect(again.headers.getSetCookie()).toHaveLength(0);
    await new Promise((r) => setTimeout(r, 100));
    expect(mailsTo(address)).toHaveLength(1);
    const rows = await db.select().from(user).where(eq(user.email, address));
    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBe('Zuzana Hudáková');
    // The platform admin's email cannot be taken over either.
    expect((await signUp({ email: adminEmail, password: pw(), name: 'Iná Osoba' })).status).toBe(200);
    const [admin] = await db.select().from(user).where(eq(user.email, adminEmail));
    expect(admin.role).toBe('platform_admin');
  });

  it('ADM-009 AC6: nobody is mailed about a new sign-up but the account itself', async () => {
    const address = email('tomas.kral');
    await signUp({ email: address, password: pw(), name: 'Tomáš Kráľ' });
    await waitForMail(address);
    expect(verificationMails.some((m) => m.to === adminEmail)).toBe(false);
  });

  it('ADM-010 AC2: a platform admin sees the verified pending accounts oldest first and approves one; it may create tournaments from its next request', async () => {
    const older = await verifiedOrganiser(email('stara'));
    const newer = await verifiedOrganiser(email('nova'));
    await db.update(user).set({ createdAt: new Date('2026-01-01T10:00:00Z') }).where(eq(user.id, older.id));
    await db.update(user).set({ createdAt: new Date('2026-01-02T10:00:00Z') }).where(eq(user.id, newer.id));
    const unverified = email('neoverena');
    await signUp({ email: unverified, password: pw(), name: 'Mária Nováková' });

    const list = await app.request(`${ORIGIN}/api/admin/accounts/pending`, { headers: { cookie: adminCookie } });
    expect(list.status).toBe(200);
    expect(list.headers.get('cache-control')).toBe('no-store');
    const { accounts } = (await list.json()) as { accounts: Array<Record<string, unknown>> };
    const ids = accounts.map((a) => a.id);
    expect(ids.indexOf(older.id)).toBeLessThan(ids.indexOf(newer.id));
    expect(accounts.find((a) => a.id === older.id)).toEqual({ id: older.id, email: expect.any(String), name: 'Jana Kováčová', createdAt: '2026-01-01T10:00:00.000Z' });
    expect(accounts.some((a) => a.email === unverified)).toBe(false);
    expect(accounts.some((a) => a.email === adminEmail)).toBe(false);

    const approve = await post(app, `/api/admin/accounts/${older.id}/approve`, {}, { cookie: adminCookie, 'x-request-id': randomUUID() });
    expect(approve.status).toBe(200);
    expect(await approve.json()).toEqual({ id: older.id, approvalStatus: 'approved' });
    // The same session, next request: allowed.
    expect((await post(guardedApp(), '/tournaments', {}, { cookie: older.cookie })).status).toBe(201);

    // Not pending any more: 409; unknown: 404; a platform admin's own account: 404; no request id: 400.
    expect((await post(app, `/api/admin/accounts/${older.id}/reject`, {}, { cookie: adminCookie, 'x-request-id': randomUUID() })).status).toBe(409);
    expect((await post(app, '/api/admin/accounts/nobody/approve', {}, { cookie: adminCookie, 'x-request-id': randomUUID() })).status).toBe(404);
    const [admin] = await db.select().from(user).where(eq(user.email, adminEmail));
    expect((await post(app, `/api/admin/accounts/${admin.id}/reject`, {}, { cookie: adminCookie, 'x-request-id': randomUUID() })).status).toBe(404);
    expect((await post(app, `/api/admin/accounts/${newer.id}/approve`, {}, { cookie: adminCookie })).status).toBe(400);
  });

  it('ADM-009 AC7: a rejected account can sign in but cannot create a tournament (403), and its email cannot sign up again', async () => {
    const address = email('rejected');
    const password = pw();
    const { id } = await verifiedOrganiser(address, password);
    const reject = await post(app, `/api/admin/accounts/${id}/reject`, {}, { cookie: adminCookie, 'x-request-id': randomUUID() });
    expect(await reject.json()).toEqual({ id, approvalStatus: 'rejected' });

    const signedIn = await signIn(address, password);
    expect(signedIn.status).toBe(200);
    const res = await post(guardedApp(), '/tournaments', {}, { cookie: cookieHeader(signedIn) });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ code: 'ACCOUNT_REJECTED' });

    expect(await (await signUp({ email: address, password: pw(), name: 'Jana Kováčová' })).json()).toEqual({ status: true });
    const rows = await db.select().from(user).where(eq(user.email, address));
    expect(rows).toHaveLength(1);
    expect(rows[0].approvalStatus).toBe('rejected');
  });

  it('ADM-010 AC3: an organiser cannot see, approve or reject accounts (403); without a session 401 (ADM-001 AC2)', async () => {
    const organiser = await verifiedOrganiser(email('zvedavy'));
    const other = await verifiedOrganiser(email('iny'));
    await db.update(user).set({ approvalStatus: 'approved' }).where(eq(user.id, organiser.id));
    expect((await app.request(`${ORIGIN}/api/admin/accounts/pending`, { headers: { cookie: organiser.cookie } })).status).toBe(403);
    for (const action of ['approve', 'reject']) {
      const res = await post(app, `/api/admin/accounts/${other.id}/${action}`, {}, { cookie: organiser.cookie, 'x-request-id': randomUUID() });
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ code: 'FORBIDDEN' });
    }
    expect((await db.select().from(user).where(eq(user.id, other.id)))[0].approvalStatus).toBe('pending');
    expect((await app.request(`${ORIGIN}/api/admin/accounts/pending`)).status).toBe(401);
    // The routes that still act on one fixed tournament stay closed to organisers.
    expect((await app.request(`${ORIGIN}/api/admin/players`, { headers: { cookie: organiser.cookie } })).status).toBe(401);
    expect((await app.request(`${ORIGIN}/api/admin/players`, { headers: { cookie: adminCookie } })).status).toBe(200);
  });

  it('ADM-009 AC4, ADM-010 AC4: sign-up, approval and rejection are audited (approvals with the platform admin email), never with a password or token', async () => {
    const password = pw();
    const a = await verifiedOrganiser(email('audit.a'), password);
    const b = await verifiedOrganiser(email('audit.b'), password);
    await post(app, `/api/admin/accounts/${a.id}/approve`, {}, { cookie: adminCookie, 'x-request-id': randomUUID() });
    await post(app, `/api/admin/accounts/${b.id}/reject`, {}, { cookie: adminCookie, 'x-request-id': randomUUID() });

    const entries = await db.select().from(auditEntries).where(isNull(auditEntries.tournamentId));
    const signUps = entries.filter((e) => e.what === 'account.sign_up' && [a.id, b.id].includes((e.after as { userId: string }).userId));
    expect(signUps).toHaveLength(2);
    const approve = entries.find((e) => e.what === 'account.approve' && (e.after as { userId: string }).userId === a.id);
    const reject = entries.find((e) => e.what === 'account.reject' && (e.after as { userId: string }).userId === b.id);
    expect(approve?.who).toBe(adminEmail);
    expect(reject?.who).toBe(adminEmail);
    expect(reject?.after).toEqual({ userId: b.id, approvalStatus: 'rejected' });

    const text = JSON.stringify(entries);
    expect(text).not.toContain(password);
    const sessions = await db.select({ token: session.token }).from(session);
    for (const s of sessions) expect(text).not.toContain(s.token);
    expect(logLines.join('\n')).not.toContain(password);
  });

  it('ADM-011 AC4: the shared check lets the owner and any platform admin into a tournament; another organiser gets 403 and an unknown id 404 (owner\'s answer, 2026-12-18)', async () => {
    const owner = await verifiedOrganiser(email('vlastnik'));
    const stranger = await verifiedOrganiser(email('cudzi.org'));
    await db.update(user).set({ approvalStatus: 'approved' }).where(and(eq(user.role, 'organiser')));
    const mine = await makeTournament(owner.id);
    const unowned = await makeTournament(null);
    const guarded = guardedApp();
    const get = (path: string, cookie?: string) => guarded.request(`${ORIGIN}${path}`, { headers: cookie ? { cookie } : {} });

    const ok = await get(`/t/${mine}`, owner.cookie);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ id: mine });
    expect((await get(`/t/${mine}`, adminCookie)).status).toBe(200);
    expect((await get(`/t/${unowned}`, adminCookie)).status).toBe(200);

    const foreign = await get(`/t/${mine}`, stranger.cookie);
    const unknown = await get('/t/neexistuje', stranger.cookie);
    expect(foreign.status).toBe(403);
    expect(unknown.status).toBe(404);
    expect(await foreign.json()).toEqual({ code: 'FORBIDDEN' });
    expect(await unknown.json()).toEqual({ code: 'NOT_FOUND' });
    expect((await get(`/t/${unowned}`, owner.cookie)).status).toBe(403);
    expect((await get(`/t/${mine}`)).status).toBe(401);
  });

  it('ADM-010 AC6, ADM-001 AC3: at start an existing account with a .env email becomes an approved platform admin; an unverified one also gets the .env password', async () => {
    const verifiedAddress = email('povyseny');
    const verifiedPassword = pw();
    await verifiedOrganiser(verifiedAddress, verifiedPassword);
    const squatted = email('obsadeny');
    const squatterPassword = pw();
    await signUp({ email: squatted, password: squatterPassword, name: 'Niekto Iný' });
    const envPassword = pw();

    await seedAdmins(db, { ADMIN_1_EMAIL: adminEmail, ADMIN_1_PASSWORD: adminPassword, ADMIN_2_EMAIL: verifiedAddress, ADMIN_2_PASSWORD: pw() });
    const [promoted] = await db.select().from(user).where(eq(user.email, verifiedAddress));
    expect(promoted).toMatchObject({ role: 'platform_admin', approvalStatus: 'approved', name: 'Jana Kováčová' });
    // A verified account keeps its own password.
    expect((await signIn(verifiedAddress, verifiedPassword)).status).toBe(200);

    await seedAdmins(db, { ADMIN_1_EMAIL: adminEmail, ADMIN_1_PASSWORD: adminPassword, ADMIN_2_EMAIL: squatted, ADMIN_2_PASSWORD: envPassword });
    const [taken] = await db.select().from(user).where(eq(user.email, squatted));
    expect(taken).toMatchObject({ role: 'platform_admin', approvalStatus: 'approved', emailVerified: true });
    expect((await signIn(squatted, squatterPassword)).status).toBe(401);
    expect((await signIn(squatted, envPassword)).status).toBe(200);
  });
});
