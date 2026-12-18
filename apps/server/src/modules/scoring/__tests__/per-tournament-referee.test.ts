import { createHmac, randomInt, randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { createTestDatabase, type TestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { createAuth } from '../../auth/auth.js';
import { user } from '../../auth/schema.js';
import { tournaments } from '../../tournament/schema.js';
import { hashPin } from '../../tournament/service.js';
import { divisions } from '../../divisions/schema.js';
import { players } from '../../registration/schema.js';
import { tables } from '../../tables/schema.js';
import { matches } from '../schema.js';
import { auditEntries } from '../../audit/schema.js';
import { getRefereeCookieSecret } from '../../../lib/env.js';
import { DEVICE_ID_HEADER } from '../device-id.js';

/**
 * #1029 (SCO-001 item 6, ADM-004 per tournament): each tournament has its own referee PIN and PIN version; the
 * referee cookie names its tournament; the match list shows only that tournament's matches; a request about another
 * tournament's match is 401; a PIN change signs out only that tournament's referees. Two organisers, one tournament each.
 */

type Db = TestDatabase['db'];

async function signInAdmin(db: Db, email: string): Promise<{ cookie: string; id: string }> {
  const auth = createAuth(db);
  const password = randomUUID();
  await auth.api.signUpEmail({ body: { email, password, name: 'Test User' }, asResponse: false });
  await db.update(user).set({ role: 'organiser', emailVerified: true, approvalStatus: 'approved' }).where(eq(user.email, email));
  const res = await auth.api.signInEmail({ body: { email, password }, asResponse: true });
  const [row] = await db.select({ id: user.id }).from(user).where(eq(user.email, email));
  return { cookie: res.headers.get('set-cookie') || '', id: row!.id };
}

// `jarny` sorts first, so it is the "current" tournament of the old fixed mount (`/api/referee/…`).
const A = 'zimny';
const B = 'jarny';
// PINs made for this run: 8 digits, two different ones.
const PIN_A = String(randomInt(10_000_000, 50_000_000));
const PIN_B = String(randomInt(50_000_000, 99_999_999));
const ids = { matchA: randomUUID(), matchB: randomUUID() };

async function seed(db: Db, ownerA: string, ownerB: string) {
  await db.insert(tournaments).values([
    { id: A, ownerId: ownerA, name: 'Zimný turnaj', date: '2026-12-29', venue: 'Žilina', status: 'Running', settings: '{}', refereePinHash: await hashPin(PIN_A), pinVersion: 3 },
    { id: B, ownerId: ownerB, name: 'Jarný turnaj', date: '2027-04-10', venue: 'Košice', status: 'Running', settings: '{}', refereePinHash: await hashPin(PIN_B), pinVersion: 3 },
  ]);
  await db.insert(divisions).values([
    { id: 'd-a', tournamentId: A, name: 'Muži 18–35', stage: 'group_stage' },
    { id: 'd-b', tournamentId: B, name: 'Ženy', stage: 'group_stage' },
  ]);
  await db.insert(tables).values([
    { id: 't-a', tournamentId: A, label: '1' },
    { id: 't-b', tournamentId: B, label: '1' },
  ]);
  const ps = await db
    .insert(players)
    .values([
      { tournamentId: A, name: 'Jozef Horváth', age: 25, sex: 'M', personalTokenHash: randomUUID() },
      { tournamentId: A, name: 'Peter Novák', age: 30, sex: 'M', personalTokenHash: randomUUID() },
      { tournamentId: B, name: 'Mária Kováčová', age: 28, sex: 'F', personalTokenHash: randomUUID() },
      { tournamentId: B, name: 'Lucia Szabová', age: 22, sex: 'F', personalTokenHash: randomUUID() },
    ])
    .returning({ id: players.id });
  await db.insert(matches).values([
    { id: ids.matchA, divisionId: 'd-a', round: 1, tableId: 't-a', queuePosition: 0, status: 'called', playerAId: ps[0]!.id, playerBId: ps[1]!.id },
    { id: ids.matchB, divisionId: 'd-b', round: 1, tableId: 't-b', queuePosition: 0, status: 'called', playerAId: ps[2]!.id, playerBId: ps[3]!.id },
  ]);
}

let t: TestDatabase;
let app: ReturnType<typeof createApp>;
let ownerA: { cookie: string; id: string };
let ownerB: { cookie: string; id: string };

beforeEach(async () => {
  t = await createTestDatabase();
  app = createApp({ db: t.db });
  ownerA = await signInAdmin(t.db, 'organizator.a@example.test');
  ownerB = await signInAdmin(t.db, 'organizator.b@example.test');
  await seed(t.db, ownerA.id, ownerB.id);
});
afterEach(async () => {
  await t.cleanup();
});

const device = () => ({ [DEVICE_ID_HEADER]: randomUUID() });

async function refereeSignIn(tournament: string, pin: string) {
  return app.request(`/api/referee/t/${tournament}/signin`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...device() },
    body: JSON.stringify({ pin }),
  });
}

async function refereeCookie(tournament: string, pin: string): Promise<string> {
  const res = await refereeSignIn(tournament, pin);
  expect(res.status).toBe(200);
  return res.headers.get('set-cookie')!.split(';')[0]!;
}

/** The JSON inside a signed referee cookie (value, then `.`, then the HMAC). */
function cookiePayload(cookie: string): Record<string, unknown> {
  const raw = decodeURIComponent(cookie.slice(cookie.indexOf('=') + 1));
  return JSON.parse(raw.slice(0, raw.lastIndexOf('.'))) as Record<string, unknown>;
}

function refereeCall(cookie: string, method: string, path: string, body?: unknown) {
  const headers: Record<string, string> = { cookie, 'x-request-id': randomUUID(), ...device() };
  if (body !== undefined) headers['content-type'] = 'application/json';
  return app.request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

function adminCall(who: { cookie: string }, method: string, path: string, body?: unknown) {
  const headers: Record<string, string> = { cookie: who.cookie, 'x-request-id': randomUUID() };
  if (body !== undefined) headers['content-type'] = 'application/json';
  return app.request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

describe('SCO-001 AC6: a referee signs in to one tournament with its own PIN (#1029)', () => {
  it('SCO-001 AC6: the cookie names its tournament; each tournament takes only its own PIN', async () => {
    const cookie = await refereeCookie(A, PIN_A);
    expect(cookiePayload(cookie)).toMatchObject({ tournament: A, pinVersion: 3 });
    const session = await refereeCall(cookie, 'GET', `/api/referee/t/${A}/session`);
    expect(session.status).toBe(200);
    expect(((await session.json()) as { session: { tournament: string } }).session.tournament).toBe(A);

    // B's PIN is not A's, and A's PIN is not B's.
    expect((await refereeSignIn(A, PIN_B)).status).toBe(401);
    expect((await refereeSignIn(B, PIN_A)).status).toBe(401);
    expect(cookiePayload(await refereeCookie(B, PIN_B))).toMatchObject({ tournament: B });
  });

  it('SCO-001 AC6: an unknown tournament is 404 at sign-in and on every referee route', async () => {
    expect((await refereeSignIn('neznamy', PIN_A)).status).toBe(404);
    const cookie = await refereeCookie(A, PIN_A);
    expect((await refereeCall(cookie, 'GET', '/api/referee/t/neznamy/matches')).status).toBe(404);
  });

  it('SCO-001 AC6: the match list shows only the signed-in tournament\'s matches', async () => {
    const cookieA = await refereeCookie(A, PIN_A);
    const resA = await refereeCall(cookieA, 'GET', `/api/referee/t/${A}/matches`);
    expect(resA.status).toBe(200);
    const listA = JSON.stringify(await resA.json());
    expect(listA).toContain(ids.matchA);
    expect(listA).not.toContain(ids.matchB);

    const cookieB = await refereeCookie(B, PIN_B);
    const listB = JSON.stringify(await (await refereeCall(cookieB, 'GET', `/api/referee/t/${B}/matches`)).json());
    expect(listB).toContain(ids.matchB);
    expect(listB).not.toContain(ids.matchA);
  });

  it('SCO-001 AC6: a request about another tournament\'s match, or under another tournament, is 401', async () => {
    const cookieA = await refereeCookie(A, PIN_A);
    // B's match through A's routes: every match route and the flag route.
    for (const action of ['start', 'tap', 'undo', 'walkover', 'timeout/start', 'takeover', 'flag']) {
      const res = await refereeCall(cookieA, 'POST', `/api/referee/t/${A}/matches/${ids.matchB}/${action}`, {});
      expect(res.status, action).toBe(401);
    }
    // A's cookie under B's routes, and on the old mount (whose current tournament is B).
    expect((await refereeCall(cookieA, 'GET', `/api/referee/t/${B}/matches`)).status).toBe(401);
    expect((await refereeCall(cookieA, 'GET', `/api/referee/t/${B}/session`)).status).toBe(401);
    expect((await refereeCall(cookieA, 'GET', '/api/referee/matches')).status).toBe(401);
    // Nothing changed on B's match.
    const [m] = await t.db.select({ status: matches.status, refereeName: matches.refereeName }).from(matches).where(eq(matches.id, ids.matchB));
    expect(m).toEqual({ status: 'called', refereeName: null });
    // Its own match still goes on to the route (a validation error here, not 401).
    expect((await refereeCall(cookieA, 'POST', `/api/referee/t/${A}/matches/${ids.matchA}/start`, {})).status).toBe(400);
  });

  it('SCO-001 AC6: a cookie signed before #1029 (no tournament) counts only for the current tournament', async () => {
    const value = JSON.stringify({ pinVersion: 3, exp: Date.now() + 60_000 });
    const signed = `${value}.${createHmac('sha256', getRefereeCookieSecret()).update(value).digest('hex')}`;
    const legacy = `referee_session=${encodeURIComponent(signed)}`;
    expect((await refereeCall(legacy, 'GET', '/api/referee/matches')).status).toBe(200);
    expect((await refereeCall(legacy, 'GET', `/api/referee/t/${B}/matches`)).status).toBe(200);
    expect((await refereeCall(legacy, 'GET', `/api/referee/t/${A}/matches`)).status).toBe(401);
  });
});

describe('ADM-004 / SCO-001 AC6: a PIN change in one tournament signs out only its referees (#1029)', () => {
  it('ADM-004 AC2 / SCO-001 AC6: changing A\'s PIN bumps only A\'s version; A\'s referees get 401, B\'s keep working', async () => {
    const cookieA = await refereeCookie(A, PIN_A);
    const cookieB = await refereeCookie(B, PIN_B);

    const view = (await (await adminCall(ownerA, 'GET', `/api/admin/t/${A}/tournament`)).json()) as { version: string; name: string };
    expect(view.name).toBe('Zimný turnaj');
    const NEW_PIN = String(randomInt(10_000_000, 99_999_999));
    const res = await adminCall(ownerA, 'PATCH', `/api/admin/t/${A}/tournament`, { refereePin: NEW_PIN, expectedVersion: view.version });
    expect(res.status).toBe(200);
    expect(JSON.stringify(await res.json())).not.toContain(NEW_PIN);

    const versions = await t.db.select({ id: tournaments.id, pinVersion: tournaments.pinVersion }).from(tournaments);
    expect(Object.fromEntries(versions.map((v) => [v.id, v.pinVersion]))).toEqual({ [A]: 4, [B]: 3 });

    expect((await refereeCall(cookieA, 'GET', `/api/referee/t/${A}/matches`)).status).toBe(401);
    expect((await refereeCall(cookieB, 'GET', `/api/referee/t/${B}/matches`)).status).toBe(200);
    expect((await refereeSignIn(A, PIN_A)).status).toBe(401);
    expect((await refereeSignIn(A, NEW_PIN)).status).toBe(200);

    // ADM-004 AC3: the PIN change's audit entry is A's, with the version and never the PIN.
    const entries = await t.db
      .select({ tournamentId: auditEntries.tournamentId, before: auditEntries.before, after: auditEntries.after })
      .from(auditEntries)
      .where(and(eq(auditEntries.what, 'tournament.referee_pin_change')));
    expect(entries).toHaveLength(1);
    expect(entries[0]!.tournamentId).toBe(A);
    expect(JSON.stringify(entries[0])).not.toContain(NEW_PIN);
  });

  it('ADM-004 / ADM-011 AC3: another organiser cannot read or change A\'s PIN (404); B\'s own change leaves A alone', async () => {
    expect((await adminCall(ownerB, 'GET', `/api/admin/t/${A}/tournament`)).status).toBe(404);
    expect((await adminCall(ownerB, 'PATCH', `/api/admin/t/${A}/tournament`, { refereePin: '12345678' })).status).toBe(404);
    const cookieA = await refereeCookie(A, PIN_A);
    const res = await adminCall(ownerB, 'PATCH', `/api/admin/t/${B}/tournament`, { refereePin: String(randomInt(10_000_000, 99_999_999)) });
    expect(res.status).toBe(200);
    expect((await refereeCall(cookieA, 'GET', `/api/referee/t/${A}/matches`)).status).toBe(200);
  });
});
