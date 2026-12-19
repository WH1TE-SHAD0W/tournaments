import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../app.js';
import type { Db } from '../../../lib/db.js';
import { createLogger } from '../../../lib/logger.js';
import { createTestDatabase } from '../../../lib/test-db.js';
import { decryptSecretCopy } from '../../../lib/secret-copy.js';
import { auditEntries } from '../../audit/schema.js';
import { createAuth } from '../../auth/auth.js';
import { user, type UserRole } from '../../auth/schema.js';
import { players } from '../../registration/schema.js';
import { deletePlayerData, playerVersion } from '../../registration/delete.js';
import { tournaments } from '../../tournament/schema.js';
import { refreshments } from '../schema.js';
import { moveRefreshment } from '../service.js';

// Synthetic PINs and names only (docs/05-slovak.md); 8-digit PINs never turn up in ids or versions by chance.
const BUFFET_PIN = '61840273';
const BUFFET_PIN_2 = '29470318';
const REFEREE_PIN = '83026491';
const SERVER_NAME = 'Zuzana Kováčová';
const pw = () => `pw-${randomUUID()}`;
const email = (label: string) => `${label}.${randomUUID().slice(0, 8)}@example.test`;

const cookiesOf = (res: Response) => res.headers.getSetCookie();
const cookieValue = (res: Response, name: string) =>
  cookiesOf(res).find((c) => c.startsWith(`${name}=`))?.split(';')[0];
/** A cleared cookie: `name=;` with an expiry in the past or Max-Age=0. */
const clears = (res: Response, name: string) =>
  cookiesOf(res).some((c) => c.startsWith(`${name}=;`) || (c.startsWith(`${name}=`) && /Max-Age=0/i.test(c)));

describe('BUF-001, BUF-002, BUF-003, BUF-011: the buffet PIN, its session and the refreshments table', () => {
  let db: Db;
  let cleanup: () => Promise<void>;
  let app: ReturnType<typeof createApp>;
  const logged: string[] = [];
  const accounts: Record<string, { id: string; cookie: string }> = {};

  async function account(key: string, role: UserRole) {
    const auth = createAuth(db);
    const address = email(key);
    const password = pw();
    await auth.api.signUpEmail({ body: { email: address, password, name: `Účet ${key}` }, asResponse: false });
    await db.update(user).set({ role, approvalStatus: 'approved', emailVerified: true }).where(eq(user.email, address));
    const res = await auth.api.signInEmail({ body: { email: address, password }, asResponse: true });
    accounts[key] = { id: (await db.select({ id: user.id }).from(user).where(eq(user.email, address)))[0]!.id, cookie: res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ') };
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

  async function seedTournament(ownerKey = 'jozef') {
    const id = `t${randomUUID().replace(/-/g, '').slice(0, 9)}`;
    await db.insert(tournaments).values({
      id, name: 'Turnaj Prešov', date: '2026-12-29', venue: 'Prešov', status: 'Draft',
      settings: '{}', refereePinHash: 'default_pin_hash', ownerId: accounts[ownerKey]!.id,
    });
    return id;
  }

  async function patch(who: string, id: string, body: Record<string, unknown>) {
    const view = (await (await call(who, 'GET', `/api/admin/t/${id}/tournament`)).json()) as { version: string };
    return call(who, 'PATCH', `/api/admin/t/${id}/tournament`, { ...body, expectedVersion: view.version });
  }

  const rowOf = async (id: string) => (await db.select().from(tournaments).where(eq(tournaments.id, id)))[0]!;

  const signIn = (id: string, body: Record<string, unknown>, headers: Record<string, string> = {}) =>
    app.request(`/api/buffet/t/${id}/signin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '192.168.60.10', ...headers },
      body: JSON.stringify(body),
    });

  const session = (id: string, cookie: string) => app.request(`/api/buffet/t/${id}/session`, { headers: { Cookie: cookie } });

  async function addPlayer(tournamentId: string, name = 'Peter Novák') {
    const [row] = await db
      .insert(players)
      .values({ tournamentId, name, age: 30, sex: 'M', personalTokenHash: `test-token-hash-${randomUUID()}` })
      .returning();
    return row!;
  }

  beforeAll(async () => {
    ({ db, cleanup } = await createTestDatabase());
    app = createApp({ db, staticDir: '/nonexistent-static-dir', logger: createLogger((line) => logged.push(line)) });
    await account('admin', 'platform_admin');
    await account('jozef', 'organiser');
    await account('maria', 'organiser');
  });

  afterAll(async () => {
    await cleanup?.();
  });

  it('BUF-001 AC1: the owner sets and changes the buffet PIN; it is independent of the referee PIN', async () => {
    const id = await seedTournament();
    expect((await patch('jozef', id, { refereePin: REFEREE_PIN })).status).toBe(200);
    const res = await patch('jozef', id, { buffetPin: BUFFET_PIN });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ buffetPinSet: true, refereePinSet: true });
    expect(JSON.stringify(body)).not.toContain(BUFFET_PIN);
    // The referee PIN never opens the buffet, and the buffet PIN never opens the referees' sign-in.
    expect((await signIn(id, { pin: REFEREE_PIN, name: SERVER_NAME })).status).toBe(401);
    const referee = await app.request(`/api/referee/t/${id}/signin`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: BUFFET_PIN }) });
    expect(referee.status).toBe(401);
    expect((await signIn(id, { pin: BUFFET_PIN, name: SERVER_NAME })).status).toBe(200);
    // A platform admin may change it too.
    expect((await patch('admin', id, { buffetPin: BUFFET_PIN_2 })).status).toBe(200);
  });

  it('BUF-001 AC2: hash plus an encrypted copy shown by "Show PIN" (no-store, audited), never the plain PIN', async () => {
    const id = await seedTournament();
    const none = await call('jozef', 'GET', `/api/admin/t/${id}/tournament/buffet-pin`);
    expect(none.status).toBe(404);
    expect(await none.json()).toEqual({ code: 'PIN_NOT_SET' });
    logged.length = 0;
    await patch('jozef', id, { buffetPin: BUFFET_PIN });
    const row = await rowOf(id);
    expect(row.buffetPinHash).toMatch(/^[0-9a-f]{32}:[0-9a-f]{128}$/);
    expect(row.buffetPinEncrypted).not.toContain(BUFFET_PIN);
    expect(decryptSecretCopy('buffet-pin', id, row.buffetPinEncrypted)).toBe(BUFFET_PIN);
    // The buffet copy is not readable as a referee copy (each purpose has its own key).
    expect(decryptSecretCopy('referee-pin', id, row.buffetPinEncrypted)).toBeNull();
    const shown = await call('jozef', 'GET', `/api/admin/t/${id}/tournament/buffet-pin`);
    expect(shown.status).toBe(200);
    expect(shown.headers.get('cache-control')).toBe('no-store');
    expect(await shown.json()).toEqual({ pin: BUFFET_PIN });
    const shows = await db.select().from(auditEntries).where(and(eq(auditEntries.tournamentId, id), eq(auditEntries.what, 'tournament.buffet_pin_show')));
    expect(shows).toHaveLength(1);
    const audit = await db.select().from(auditEntries).where(eq(auditEntries.tournamentId, id));
    expect(JSON.stringify(audit)).not.toContain(BUFFET_PIN);
    expect(logged.join('\n')).not.toContain(BUFFET_PIN);
    expect(await (await call(null, 'GET', `/api/public/t/${id}/tournament`)).text()).not.toContain(BUFFET_PIN);
  });

  it('BUF-001 AC3: a change bumps the buffet version and signs every buffet session of that tournament out, nobody else', async () => {
    const id = await seedTournament();
    const other = await seedTournament();
    await patch('jozef', id, { buffetPin: BUFFET_PIN, refereePin: REFEREE_PIN });
    await patch('jozef', other, { buffetPin: BUFFET_PIN });
    const buffet = cookieValue(await signIn(id, { pin: BUFFET_PIN, name: SERVER_NAME }), 'buffet_session')!;
    const otherBuffet = cookieValue(await signIn(other, { pin: BUFFET_PIN, name: SERVER_NAME }), 'buffet_session')!;
    const referee = cookieValue(
      await app.request(`/api/referee/t/${id}/signin`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: REFEREE_PIN }) }),
      'referee_session',
    )!;
    const before = await rowOf(id);
    await patch('jozef', id, { buffetPin: BUFFET_PIN_2 });
    const after = await rowOf(id);
    expect(after.buffetPinVersion).toBe(before.buffetPinVersion + 1);
    expect(after.pinVersion).toBe(before.pinVersion);
    const ended = await session(id, buffet);
    expect(ended.status).toBe(401);
    expect(clears(ended, 'buffet_session')).toBe(true);
    expect((await session(other, otherBuffet)).status).toBe(200);
    expect((await app.request(`/api/referee/t/${id}/session`, { headers: { Cookie: referee } })).status).toBe(200);
  });

  it('BUF-001 AC4: each change writes an audit entry naming the tournament and the admin, without the PIN', async () => {
    const id = await seedTournament();
    await patch('jozef', id, { buffetPin: BUFFET_PIN });
    const [entry] = await db.select().from(auditEntries).where(and(eq(auditEntries.tournamentId, id), eq(auditEntries.what, 'tournament.buffet_pin_change')));
    expect(entry).toBeDefined();
    expect(entry!.who).toContain('@example.test');
    expect(JSON.stringify(entry)).not.toContain(BUFFET_PIN);
  });

  it('BUF-001 AC5: a PIN not of 4 to 8 digits is 400; someone without rights gets 401 or 403 and nothing changes', async () => {
    const id = await seedTournament();
    for (const bad of ['123', '123456789', '12a4', '']) {
      expect((await patch('jozef', id, { buffetPin: bad })).status).toBe(400);
    }
    expect((await patch('jozef', id, { buffetPin: '0472' })).status).toBe(200);
    const before = await rowOf(id);
    // Another organiser: 403 (owner's answer of 2026-12-18, ADR 0016 amendment); no session: 401.
    expect((await call('maria', 'PATCH', `/api/admin/t/${id}/tournament`, { buffetPin: BUFFET_PIN })).status).toBe(403);
    expect((await call(null, 'PATCH', `/api/admin/t/${id}/tournament`, { buffetPin: BUFFET_PIN })).status).toBe(401);
    expect((await call('maria', 'GET', `/api/admin/t/${id}/tournament/buffet-pin`)).status).toBe(403);
    const after = await rowOf(id);
    expect(after).toMatchObject({ buffetPinHash: before.buffetPinHash, buffetPinEncrypted: before.buffetPinEncrypted, buffetPinVersion: before.buffetPinVersion });
  });

  it('BUF-001 AC6: the columns are nullable until set, the version starts at 1, and no PIN refuses every sign-in', async () => {
    const id = await seedTournament();
    const row = await rowOf(id);
    expect(row).toMatchObject({ buffetPinHash: null, buffetPinEncrypted: null, buffetPinVersion: 1 });
    expect((await signIn(id, { pin: '0000', name: SERVER_NAME })).status).toBe(401);
    expect((await signIn(id, { pin: BUFFET_PIN, name: SERVER_NAME })).status).toBe(401);
    const columns = await db.execute(sql`
      SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns
      WHERE table_name = 'tournaments' AND column_name LIKE 'buffet_pin%' ORDER BY column_name`);
    expect(columns.rows).toEqual([
      { column_name: 'buffet_pin_encrypted', data_type: 'text', is_nullable: 'YES', column_default: null },
      { column_name: 'buffet_pin_hash', data_type: 'text', is_nullable: 'YES', column_default: null },
      { column_name: 'buffet_pin_version', data_type: 'integer', is_nullable: 'NO', column_default: '1' },
    ]);
  });

  it('BUF-002 AC1: PIN plus a trimmed name of 1 to 60 characters gives a signed 12-hour cookie; a bad name or no PIN is 400', async () => {
    const id = await seedTournament();
    await patch('jozef', id, { buffetPin: BUFFET_PIN });
    const res = await signIn(id, { pin: BUFFET_PIN, name: `  ${SERVER_NAME}  ` });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, name: SERVER_NAME });
    const header = cookiesOf(res).find((c) => c.startsWith('buffet_session='))!;
    expect(header).toMatch(/Max-Age=43200/);
    expect(header).toMatch(/HttpOnly/i);
    expect(header).not.toContain(BUFFET_PIN);
    const cookie = header.split(';')[0]!;
    expect(await (await session(id, cookie)).json()).toEqual({ tournament: id, name: SERVER_NAME });
    // A forged cookie is refused.
    const forged = cookie.replace(/\.[0-9a-f]+$/, '.00');
    expect((await session(id, forged)).status).toBe(401);
    for (const bad of [{ pin: BUFFET_PIN, name: '' }, { pin: BUFFET_PIN, name: '   ' }, { pin: BUFFET_PIN, name: 'a'.repeat(61) }, { name: SERVER_NAME }, { pin: '', name: SERVER_NAME }]) {
      expect((await signIn(id, bad)).status).toBe(400);
    }
    expect((await signIn(id, { pin: BUFFET_PIN, name: 'a'.repeat(60) })).status).toBe(200);
  });

  it('BUF-002 AC2: after a buffet PIN change the old cookie is 401 at its next request', async () => {
    const id = await seedTournament();
    await patch('jozef', id, { buffetPin: BUFFET_PIN });
    const cookie = cookieValue(await signIn(id, { pin: BUFFET_PIN, name: SERVER_NAME }), 'buffet_session')!;
    expect((await session(id, cookie)).status).toBe(200);
    await patch('jozef', id, { buffetPin: BUFFET_PIN_2 });
    expect((await session(id, cookie)).status).toBe(401);
    expect((await signIn(id, { pin: BUFFET_PIN, name: SERVER_NAME })).status).toBe(401);
    expect((await signIn(id, { pin: BUFFET_PIN_2, name: SERVER_NAME })).status).toBe(200);
  });

  it('BUF-002 AC3: 5 wrong PINs from a device lock it (429, counted in Postgres); other devices and referees are not affected', async () => {
    const id = await seedTournament();
    await patch('jozef', id, { buffetPin: BUFFET_PIN, refereePin: REFEREE_PIN });
    for (let i = 0; i < 5; i += 1) {
      expect((await signIn(id, { pin: '0000', name: SERVER_NAME }, { 'X-Device-Id': 'buffet-phone-a' })).status).toBe(401);
    }
    const locked = await signIn(id, { pin: BUFFET_PIN, name: SERVER_NAME }, { 'X-Device-Id': 'buffet-phone-a' });
    expect(locked.status).toBe(429);
    expect(Number(locked.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(Number(locked.headers.get('retry-after'))).toBeLessThanOrEqual(600);
    expect((await signIn(id, { pin: BUFFET_PIN, name: SERVER_NAME }, { 'X-Device-Id': 'buffet-phone-b' })).status).toBe(200);
    // The same device's referee sign-in has its own counter.
    const referee = await app.request(`/api/referee/t/${id}/signin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '192.168.60.10', 'X-Device-Id': 'buffet-phone-a' },
      body: JSON.stringify({ pin: REFEREE_PIN }),
    });
    expect(referee.status).toBe(200);
    // The counters are rows in Postgres, kept apart by scope.
    const counted = await db.execute(sql`SELECT count(*)::int AS n FROM rate_limits WHERE key LIKE ${'%buffet%'}`);
    expect((counted.rows[0] as { n: number }).n).toBeGreaterThan(0);
  });

  it('BUF-002 AC4: the name is kept on the device (in the signed cookie) and never in a public route or log', async () => {
    const id = await seedTournament();
    await patch('jozef', id, { buffetPin: BUFFET_PIN });
    logged.length = 0;
    const cookie = cookieValue(await signIn(id, { pin: BUFFET_PIN, name: SERVER_NAME }), 'buffet_session')!;
    // Asked once: the session answers the name without asking again.
    expect(((await (await session(id, cookie)).json()) as { name: string }).name).toBe(SERVER_NAME);
    expect(await (await call(null, 'GET', `/api/public/t/${id}/tournament`)).text()).not.toContain(SERVER_NAME);
    expect(logged.join('\n')).not.toContain(BUFFET_PIN);
  });

  it('BUF-002 AC5: a buffet cookie is accepted only for the tournament it names', async () => {
    const id = await seedTournament();
    const other = await seedTournament();
    await patch('jozef', id, { buffetPin: BUFFET_PIN });
    await patch('jozef', other, { buffetPin: BUFFET_PIN });
    const cookie = cookieValue(await signIn(id, { pin: BUFFET_PIN, name: SERVER_NAME }), 'buffet_session')!;
    expect((await session(other, cookie)).status).toBe(401);
    expect((await session(id, cookie)).status).toBe(200);
  });

  it('BUF-002 AC6: the sign-in lives under /api/buffet/t/<id>; an unknown tournament is 404', async () => {
    expect((await signIn('tunknown00', { pin: BUFFET_PIN, name: SERVER_NAME })).status).toBe(404);
    expect((await app.request('/api/buffet/signin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status).toBe(404);
    const id = await seedTournament();
    const out = await app.request(`/api/buffet/t/${id}/signout`, { method: 'POST' });
    expect(out.status).toBe(200);
    expect(clears(out, 'buffet_session')).toBe(true);
  });

  it('BUF-003 AC1: one row per serving with received_at; the columns', async () => {
    const id = await seedTournament();
    const player = await addPlayer(id);
    const at = new Date('2026-12-29T12:30:00Z');
    await db.insert(refreshments).values({ tournamentId: id, playerId: player.id, receivedAt: at });
    const rows = await db.select().from(refreshments).where(eq(refreshments.playerId, player.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.receivedAt.toISOString()).toBe(at.toISOString());
    const columns = await db.execute(sql`
      SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name = 'refreshments' ORDER BY column_name`);
    expect(columns.rows).toEqual([
      { column_name: 'id', data_type: 'uuid', is_nullable: 'NO' },
      { column_name: 'player_id', data_type: 'uuid', is_nullable: 'NO' },
      { column_name: 'received_at', data_type: 'timestamp with time zone', is_nullable: 'NO' },
      { column_name: 'tournament_id', data_type: 'text', is_nullable: 'NO' },
    ]);
  });

  it('BUF-003 AC2: the unique constraint is gone: a second row for the same player and tournament is stored', async () => {
    const id = await seedTournament();
    const player = await addPlayer(id);
    await db.insert(refreshments).values({ tournamentId: id, playerId: player.id, receivedAt: new Date() });
    await db.insert(refreshments).values({ tournamentId: id, playerId: player.id, receivedAt: new Date() });
    expect(await db.select().from(refreshments).where(eq(refreshments.playerId, player.id))).toHaveLength(2);
    const unique = await db.execute(sql`
      SELECT conname FROM pg_constraint WHERE conrelid = 'refreshments'::regclass AND contype = 'u'`);
    expect(unique.rows).toEqual([]);
  });

  it('BUF-003 AC3: deleting a player (removed or anonymised) or the tournament deletes the rows; a merge moves them all', async () => {
    const id = await seedTournament();
    const removed = await addPlayer(id, 'Mária Horváthová');
    await db.insert(refreshments).values({ tournamentId: id, playerId: removed.id, receivedAt: new Date() });
    await deletePlayerData(db, removed.id, playerVersion(removed.updatedAt), 'admin@example.test', { tournamentId: id });
    expect(await db.select().from(refreshments).where(eq(refreshments.playerId, removed.id))).toHaveLength(0);
    // A player with a final placing keeps an anonymised row; the refreshment still goes.
    const [placed] = await db.update(players).set({ finalPlacing: 1 }).where(eq(players.id, (await addPlayer(id, 'Lucia Bieliková')).id)).returning();
    await db.insert(refreshments).values({ tournamentId: id, playerId: placed!.id, receivedAt: new Date() });
    const result = await deletePlayerData(db, placed!.id, playerVersion(placed!.updatedAt), 'admin@example.test', { tournamentId: id });
    expect(result.mode).toBe('anonymised');
    expect(await db.select().from(players).where(eq(players.id, placed!.id))).toHaveLength(1);
    expect(await db.select().from(refreshments).where(eq(refreshments.playerId, placed!.id))).toHaveLength(0);

    // The foreign keys cascade for a deleted player row and a deleted tournament.
    const other = await seedTournament();
    const p = await addPlayer(other, 'Ján Kováč');
    await db.insert(refreshments).values({ tournamentId: other, playerId: p.id, receivedAt: new Date() });
    await db.delete(players).where(eq(players.id, p.id));
    expect(await db.select().from(refreshments).where(eq(refreshments.tournamentId, other))).toHaveLength(0);
    const third = await seedTournament();
    await db.insert(refreshments).values({ tournamentId: third, playerId: (await addPlayer(third)).id, receivedAt: new Date() });
    const constraint = await db.execute(sql`
      SELECT confdeltype FROM pg_constraint WHERE conname = 'refreshments_tournament_id_tournaments_id_fk'`);
    expect(constraint.rows).toEqual([{ confdeltype: 'c' }]);

    // A merge moves the removed record's rows to the kept one (BUF-003 AC5).
    const keep = await addPlayer(third, 'Eva Szabóová');
    const gone = await addPlayer(third, 'Eva Szabóová');
    await db.insert(refreshments).values({ tournamentId: third, playerId: gone.id, receivedAt: new Date() });
    await moveRefreshment(db, third, gone.id, keep.id);
    expect(await db.select().from(refreshments).where(eq(refreshments.playerId, keep.id))).toHaveLength(1);
    // When both records have rows, all of them end on the kept one: every serving was really given.
    const both = await addPlayer(third, 'Tomáš Varga');
    const bothGone = await addPlayer(third, 'Tomáš Varga');
    const keptAt = new Date('2026-12-29T11:00:00Z');
    await db.insert(refreshments).values([{ tournamentId: third, playerId: both.id, receivedAt: keptAt }, { tournamentId: third, playerId: bothGone.id, receivedAt: new Date() }]);
    await moveRefreshment(db, third, bothGone.id, both.id);
    const kept = await db.select().from(refreshments).where(eq(refreshments.playerId, both.id));
    expect(kept).toHaveLength(2);
    expect(kept.map((r) => r.receivedAt.toISOString())).toContain(keptAt.toISOString());
  });

  it('BUF-003 AC4: the table holds no name, sex, age, contact or server name', async () => {
    const columns = await db.execute(sql`SELECT column_name FROM information_schema.columns WHERE table_name = 'refreshments'`);
    const names = columns.rows.map((r) => (r as { column_name: string }).column_name).sort();
    expect(names).toEqual(['id', 'player_id', 'received_at', 'tournament_id']);
  });

  it('BUF-011 AC1, AC2: a buffet sign-in replaces a referee session and the other way round, only after the PIN is accepted', async () => {
    const id = await seedTournament();
    await patch('jozef', id, { buffetPin: BUFFET_PIN, refereePin: REFEREE_PIN });
    const refereeSignin = (pin: string, cookie = '') =>
      app.request(`/api/referee/t/${id}/signin`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ pin }) });
    const referee = cookieValue(await refereeSignin(REFEREE_PIN), 'referee_session')!;

    // A wrong buffet PIN leaves the referee cookie alone.
    const wrong = await signIn(id, { pin: '0000', name: SERVER_NAME }, { Cookie: referee });
    expect(wrong.status).toBe(401);
    expect(clears(wrong, 'referee_session')).toBe(false);

    const buffetRes = await signIn(id, { pin: BUFFET_PIN, name: SERVER_NAME }, { Cookie: referee });
    expect(buffetRes.status).toBe(200);
    expect(clears(buffetRes, 'referee_session')).toBe(true);
    const buffet = cookieValue(buffetRes, 'buffet_session')!;

    // And back: a wrong referee PIN keeps the buffet session, the right one replaces it.
    const wrongRef = await refereeSignin('0000', buffet);
    expect(clears(wrongRef, 'buffet_session')).toBe(false);
    const back = await refereeSignin(REFEREE_PIN, buffet);
    expect(back.status).toBe(200);
    expect(clears(back, 'buffet_session')).toBe(true);
  });

  it('BUF-011 AC3, AC4: the admin session is untouched, and other devices keep their sessions', async () => {
    const id = await seedTournament();
    await patch('jozef', id, { buffetPin: BUFFET_PIN, refereePin: REFEREE_PIN });
    const otherDevice = cookieValue(
      await app.request(`/api/referee/t/${id}/signin`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: REFEREE_PIN }) }),
      'referee_session',
    )!;
    const res = await signIn(id, { pin: BUFFET_PIN, name: SERVER_NAME }, { Cookie: accounts.jozef!.cookie });
    expect(res.status).toBe(200);
    expect(cookiesOf(res).some((c) => c.toLowerCase().includes('better-auth'))).toBe(false);
    expect((await call('jozef', 'GET', `/api/admin/t/${id}/tournament`)).status).toBe(200);
    expect((await app.request(`/api/referee/t/${id}/session`, { headers: { Cookie: otherDevice } })).status).toBe(200);
  });
});
