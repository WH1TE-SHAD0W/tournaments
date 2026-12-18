import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { createTestDatabase } from '../../../lib/test-db.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import { getOrCreateTournament } from '../service.js';
import { createTournamentRoutes } from '../routes.js';
import { createRefereeAuthRoutes } from '../../scoring/auth.js';
import { auditEntries } from '../../audit/schema.js';
import { idempotencyRequests } from '../../idempotency/schema.js';
import { openStoredReply } from '../../idempotency/service.js';
import { tournaments } from '../schema.js';
import { createApp } from '../../../app.js';
import { createAuth } from '../../auth/auth.js';
import { user } from '../../auth/schema.js';
import { eq } from 'drizzle-orm';

// Synthetic admin account (example.test address, made-up password).
async function signInAdmin(db: Parameters<typeof createTournamentRoutes>[0], email: string): Promise<string> {
  const auth = createAuth(db);
  await auth.api.signUpEmail({ body: { email, password: 'Password123!', name: 'Test User' }, asResponse: false });
  await db.update(user).set({ role: 'platform_admin', emailVerified: true }).where(eq(user.email, email));
  const res = await auth.api.signInEmail({ body: { email, password: 'Password123!' }, asResponse: true });
  return res.headers.get('set-cookie') || '';
}

// Synthetic PINs only. The first has a leading zero (kept as text); the second is 8 digits, too long to
// appear in an id, a timestamp or a version by chance.
const FIRST_PIN = '0472';
const NEW_PIN = '51830276';

function patch(body: unknown, requestId: string) {
  return {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', 'x-request-id': requestId },
    body: JSON.stringify(body),
  };
}

/** The admin route and the referee sign-in, on one database: the two halves of the PIN (ADM-004, SCO-001). */
function server(db: Parameters<typeof createTournamentRoutes>[0]) {
  const admin = new Hono().route('/api/tournament', createTournamentRoutes(db));
  const referee = new Hono().route('/api/referee', createRefereeAuthRoutes(db));
  registerErrorHandlers(referee);
  return { admin, referee };
}

async function readView(admin: Hono) {
  return (await (await admin.request('/api/tournament')).json()) as { version: string; refereePinSet?: unknown };
}

async function setPin(admin: Hono, pin: string, requestId: string) {
  const before = await readView(admin);
  return admin.request('/api/tournament', patch({ refereePin: pin, expectedVersion: before.version }, requestId));
}

async function signIn(referee: Hono, pin: string) {
  return referee.request('/api/referee/signin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin }),
  });
}

describe('ADM-004: the shared referee PIN, set and changed through the real admin route', () => {
  it('ADM-004 AC1: the admin sets the PIN; the screen learns that one is set, sees no hash, and referees sign in with it', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const { admin, referee } = server(db);
      expect((await readView(admin)).refereePinSet).toBe(false);
      // Before any PIN, no referee can sign in (the seeded placeholder has no hash shape).
      expect((await signIn(referee, FIRST_PIN)).status).toBe(401);

      const res = await setPin(admin, FIRST_PIN, 'req-pin-set-1');
      expect(res.status).toBe(200);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body.refereePinSet).toBe(true);
      expect(body).not.toHaveProperty('refereePinHash');
      expect(body).not.toHaveProperty('pinVersion');
      expect(body).not.toHaveProperty('refereePin');
      expect((await readView(admin)).refereePinSet).toBe(true);

      const [row] = await db.select().from(tournaments);
      expect(row.refereePinHash).not.toBe(FIRST_PIN);
      expect(row.refereePinHash).toMatch(/^[0-9a-f]+:[0-9a-f]+$/);
      expect((await signIn(referee, FIRST_PIN)).status).toBe(200);
    } finally {
      await cleanup();
    }
  });

  it('ADM-004 AC1: a PIN outside 4 to 8 digits is refused with the field named, and nothing changes', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const { admin } = server(db);
      const version = (await readView(admin)).version;
      for (const [i, pin] of ['123', '123456789', 'abcd', '12 34'].entries()) {
        const res = await admin.request('/api/tournament', patch({ refereePin: pin, expectedVersion: version }, `req-pin-bad-${i}`));
        expect(res.status).toBe(400);
        expect(await res.json()).toMatchObject({ code: 'VALIDATION_ERROR', field: 'refereePin' });
      }
      const after = await readView(admin);
      expect(after.version).toBe(version);
      expect(after.refereePinSet).toBe(false);
    } finally {
      await cleanup();
    }
  });

  it('ADM-004 AC2: a change signs every referee out: the old cookie is refused at its next request, the new PIN signs in', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const { admin, referee } = server(db);
      expect((await setPin(admin, FIRST_PIN, 'req-pin-chg-0')).status).toBe(200);

      const signedIn = await signIn(referee, FIRST_PIN);
      expect(signedIn.status).toBe(200);
      const cookie = signedIn.headers.get('set-cookie')!.split(';')[0];
      expect((await referee.request('/api/referee/session', { headers: { cookie } })).status).toBe(200);

      expect((await setPin(admin, NEW_PIN, 'req-pin-chg-1')).status).toBe(200);

      expect((await referee.request('/api/referee/session', { headers: { cookie } })).status).toBe(401);
      expect((await signIn(referee, FIRST_PIN)).status).toBe(401);
      expect((await signIn(referee, NEW_PIN)).status).toBe(200);
    } finally {
      await cleanup();
    }
  });

  it('ADM-004 AC3: each change writes an audit entry that holds no PIN, and a stored reply holds none either', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const { admin } = server(db);
      expect((await setPin(admin, FIRST_PIN, 'req-pin-audit-0')).status).toBe(200);
      expect((await setPin(admin, NEW_PIN, 'req-pin-audit-1')).status).toBe(200);

      const entries = await db.select().from(auditEntries);
      const pinEntries = entries.filter((e) => e.what === 'tournament.referee_pin_change');
      expect(pinEntries).toHaveLength(2);
      for (const entry of pinEntries) {
        expect(Object.keys(entry.before as object)).toEqual(['version']);
        expect(Object.keys(entry.after as object).sort()).toEqual(['refereesSignedOut', 'version']);
      }
      expect(JSON.stringify(entries)).not.toContain(NEW_PIN);

      // The stored reply of the change is opened and checked as plain text: it holds no PIN.
      const rows = await db.select().from(idempotencyRequests);
      const replies = await Promise.all(rows.filter((r) => r.requestId === 'req-pin-audit-1').map((r) => openStoredReply(db, r, r.route)));
      expect(replies).toHaveLength(1);
      expect(JSON.stringify(replies)).not.toContain(NEW_PIN);
    } finally {
      await cleanup();
    }
  });

  it('ADM-004 AC2: through createApp with a real admin session, a change signs out the referee cookie; a visitor cannot change the PIN', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const app = createApp({ db });
      const adminCookie = await signInAdmin(db, 'admin@example.test');
      const change = (body: unknown, rid: string, cookie?: string) =>
        app.request('/api/admin/tournament', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', 'x-request-id': rid, ...(cookie ? { Cookie: cookie } : {}) },
          body: JSON.stringify(body),
        });
      const viewVersion = async () => ((await (await app.request('/api/admin/tournament', { headers: { Cookie: adminCookie } })).json()) as { version: string }).version;

      expect((await change({ refereePin: NEW_PIN }, 'req-app-anon')).status).toBe(401);
      expect((await app.request('/api/referee/signin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: NEW_PIN }) })).status).toBe(401);

      expect((await change({ refereePin: FIRST_PIN, expectedVersion: await viewVersion() }, 'req-app-set', adminCookie)).status).toBe(200);
      const signin = await app.request('/api/referee/signin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: FIRST_PIN }) });
      const refereeCookie = signin.headers.get('set-cookie')?.split(';')[0] ?? '';
      expect(refereeCookie).toMatch(/^referee_session=/);
      expect((await app.request('/api/referee/session', { headers: { Cookie: refereeCookie } })).status).toBe(200);

      expect((await change({ refereePin: NEW_PIN, expectedVersion: await viewVersion() }, 'req-app-change', adminCookie)).status).toBe(200);
      expect((await app.request('/api/referee/session', { headers: { Cookie: refereeCookie } })).status).toBe(401);
      expect((await app.request('/api/referee/signin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: NEW_PIN }) })).status).toBe(200);
    } finally {
      await cleanup();
    }
  });

  it('ADM-004 AC2: two changes sent on the same version: one is saved (200), the other is refused (409), and only the saved PIN signs in', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const { admin, referee } = server(db);
      const version = (await readView(admin)).version;
      const attempts = [
        { pin: FIRST_PIN, rid: 'req-race-a' },
        { pin: NEW_PIN, rid: 'req-race-b' },
      ];
      const answers = await Promise.all(attempts.map((a) => admin.request('/api/tournament', patch({ refereePin: a.pin, expectedVersion: version }, a.rid))));
      const statuses = answers.map((r) => r.status).sort();
      expect(statuses).toEqual([200, 409]);
      const winner = attempts[answers.findIndex((r) => r.status === 200)];
      const loser = attempts[answers.findIndex((r) => r.status === 409)];
      expect((await signIn(referee, winner.pin)).status).toBe(200);
      expect((await signIn(referee, loser.pin)).status).toBe(401);
    } finally {
      await cleanup();
    }
  });

  it("REG-001 AC1: the admin read names the tournament's id, from which the QR address /t/<id>/register is built (#1030)", async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const tournament = await getOrCreateTournament(db);
      const { admin } = server(db);
      const view = (await readView(admin)) as { id?: unknown };
      expect(view.id).toBe(tournament.id);
    } finally {
      await cleanup();
    }
  });
});
