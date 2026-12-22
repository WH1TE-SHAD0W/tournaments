import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../app.js';
import type { Db } from '../../../lib/db.js';
import { createLogger } from '../../../lib/logger.js';
import { createTestDatabase } from '../../../lib/test-db.js';
import { auditEntries } from '../../audit/schema.js';
import { players } from '../../registration/schema.js';
import { hashPin } from '../../tournament/service.js';
import { createAuth } from '../../auth/auth.js';
import { user } from '../../auth/schema.js';
import { hashPersonalToken } from '../../registration/service.js';
import { tournaments } from '../../tournament/schema.js';
import { refreshments } from '../schema.js';
import { moveRefreshment } from '../service.js';

// BUF-004 to BUF-007 and BUF-010 through the routes, against a real Postgres. Synthetic names (docs/05-slovak.md),
// synthetic PINs; every test builds its own tournament.
const BUFFET_PIN = '48203917';
const SERVER = 'Zuzana Balážová';
const DEVICE = 'e2e-buffet-device-01';
const REFEREE_PIN = '71935028';
const pw = () => `pw-${randomUUID()}`;

describe('BUF-004 to BUF-007, BUF-010: the buffet table, lookup, confirm and undo', () => {
  let db: Db;
  let cleanup: () => Promise<void>;
  let app: ReturnType<typeof createApp>;

  beforeAll(async () => {
    ({ db, cleanup } = await createTestDatabase());
    app = createApp({ db, staticDir: '/nonexistent-static-dir', logger: createLogger(() => undefined) });
  });
  afterAll(async () => {
    await cleanup?.();
  });

  async function seedTournament() {
    const id = `t${randomUUID().replace(/-/g, '').slice(0, 9)}`;
    await db.insert(tournaments).values({
      id, name: 'Turnaj Prešov', date: '2026-12-29', venue: 'Prešov', status: 'Running',
      settings: '{}', refereePinHash: await hashPin(REFEREE_PIN), buffetPinHash: await hashPin(BUFFET_PIN),
    });
    return id;
  }

  async function addPlayer(tournamentId: string, name: string, status: 'active' | 'withdrawn' | 'waitlist' | 'pending' = 'active') {
    const [row] = await db
      .insert(players)
      .values({ tournamentId, name, age: 14, sex: 'F', phone: '+421900000111', email: 'hrac@example.test', status, personalTokenHash: `test-token-hash-${randomUUID()}` })
      .returning();
    return row!;
  }

  async function signIn(tournamentId: string): Promise<string> {
    const res = await app.request(`/api/buffet/t/${tournamentId}/signin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '192.168.61.10', 'x-device-id': DEVICE },
      body: JSON.stringify({ pin: BUFFET_PIN, name: SERVER }),
    });
    expect(res.status).toBe(200);
    return res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  }

  const req = (cookie: string | null, method: string, path: string, requestId: string | null = method === 'GET' ? null : randomUUID()) =>
    app.request(path, {
      method,
      headers: {
        ...(cookie ? { Cookie: cookie } : {}),
        ...(requestId ? { 'x-request-id': requestId } : {}),
        'x-device-id': DEVICE,
      },
    });

  it('BUF-004 AC1, AC2, AC5: the table lists every player of the tournament in Slovak order with the name and the servings only', async () => {
    const t = await seedTournament();
    const other = await seedTournament();
    await addPlayer(t, 'Čech Peter');
    await addPlayer(t, 'Cyril Hudák');
    await addPlayer(t, 'Ábel Tóth', 'waitlist');
    await addPlayer(t, 'Dávid Varga', 'withdrawn');
    await addPlayer(other, 'Ján Mrkvička');
    const cookie = await signIn(t);
    const res = await req(cookie, 'GET', `/api/buffet/t/${t}/players`);
    expect(res.status).toBe(200);
    const text = await res.text();
    const body = JSON.parse(text) as { players: Array<Record<string, unknown>> };
    // Slovak collation: Ábel, Cyril, then Čech (Č after C); the withdrawn one and the other tournament's are left out.
    expect(body.players.map((p) => p.name)).toEqual(['Ábel Tóth', 'Cyril Hudák', 'Čech Peter']);
    for (const p of body.players) expect(Object.keys(p).sort()).toEqual(['id', 'name', 'nickname', 'received', 'receivedAt', 'receivedTimes']);
    for (const secret of ['+421900000111', 'hrac@example.test', 'test-token-hash', '"sex"', '"age"', 'division']) expect(text).not.toContain(secret);
  });

  it('BUF-004 AC3: the search ignores diacritics and case ("stefan" finds "Štefan")', async () => {
    const t = await seedTournament();
    await addPlayer(t, 'Štefan Kováč');
    await addPlayer(t, 'Mária Kováčová');
    await addPlayer(t, 'Peter Novák');
    const cookie = await signIn(t);
    const names = async (q: string) =>
      ((await (await req(cookie, 'GET', `/api/buffet/t/${t}/players?q=${encodeURIComponent(q)}`)).json()) as { players: { name: string }[] }).players.map((p) => p.name);
    expect(await names('stefan')).toEqual(['Štefan Kováč']);
    expect(await names('KOVAC')).toEqual(['Mária Kováčová', 'Štefan Kováč']);
    expect(await names('')).toHaveLength(3);
    expect((await req(cookie, 'GET', `/api/buffet/t/${t}/players?q=${'a'.repeat(61)}`)).status).toBe(400);
  });

  it('BUF-004 AC4, BUF-007 AC3: without a buffet session (none, forged, a real referee cookie, a signed-in admin, a personal-link token) every route answers 401', async () => {
    const t = await seedTournament();
    const p = await addPlayer(t, 'Lucia Szabová');
    // A real referee session of this tournament.
    const ref = await app.request(`/api/referee/t/${t}/signin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-device-id': DEVICE, 'X-Forwarded-For': '192.168.61.20' },
      body: JSON.stringify({ pin: REFEREE_PIN }),
    });
    expect(ref.status).toBe(200);
    const refereeCookie = ref.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    // A signed-in platform admin (Better Auth).
    const auth = createAuth(db);
    const address = `spravca.${randomUUID().slice(0, 8)}@example.test`;
    const password = pw();
    await auth.api.signUpEmail({ body: { email: address, password, name: 'Správca Test' }, asResponse: false });
    await db.update(user).set({ role: 'platform_admin', approvalStatus: 'approved', emailVerified: true }).where(eq(user.email, address));
    const adminRes = await auth.api.signInEmail({ body: { email: address, password }, asResponse: true });
    const adminCookie = adminRes.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    // A player's personal-link token, in the query string as the player page sends it.
    const token = `test-token-not-real-${randomUUID()}`;
    await db.update(players).set({ personalTokenHash: hashPersonalToken(token) }).where(eq(players.id, p.id));
    for (const path of [`/api/buffet/t/${t}/players?token=${token}`, `/api/buffet/t/${t}/players/${p.id}?token=${token}`]) {
      expect((await req(null, 'GET', path)).status, path).toBe(401);
    }
    for (const cookie of [null, 'referee_session=forged.value', 'buffet_session=forged.value', refereeCookie, adminCookie]) {
      expect((await req(cookie, 'GET', `/api/buffet/t/${t}/players`)).status).toBe(401);
      expect((await req(cookie, 'GET', `/api/buffet/t/${t}/players/${p.id}`)).status).toBe(401);
      expect((await req(cookie, 'POST', `/api/buffet/t/${t}/players/${p.id}`)).status).toBe(401);
      expect((await req(cookie, 'DELETE', `/api/buffet/t/${t}/players/${p.id}`)).status).toBe(401);
    }
    expect(await db.select().from(refreshments).where(eq(refreshments.playerId, p.id))).toEqual([]);
  });

  it('BUF-007 AC1, AC2: looking up one player returns the name, the flag and the serving times only', async () => {
    const t = await seedTournament();
    const p = await addPlayer(t, 'Lucia Szabová');
    const cookie = await signIn(t);
    const res = await req(cookie, 'GET', `/api/buffet/t/${t}/players/${p.id}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ player: { id: p.id, name: 'Lucia Szabová', nickname: null, received: false, receivedAt: null, receivedTimes: [] } });
  });

  it('BUF-005 AC5, BUF-010 AC3: a player of another tournament, an unknown id or a session of another tournament is refused', async () => {
    const t = await seedTournament();
    const other = await seedTournament();
    const stranger = await addPlayer(other, 'Ján Mrkvička');
    const cookie = await signIn(t);
    expect((await req(cookie, 'GET', `/api/buffet/t/${t}/players/${stranger.id}`)).status).toBe(404);
    expect((await req(cookie, 'POST', `/api/buffet/t/${t}/players/${stranger.id}`)).status).toBe(404);
    expect((await req(cookie, 'GET', `/api/buffet/t/${t}/players/${randomUUID()}`)).status).toBe(404);
    expect((await req(cookie, 'GET', `/api/buffet/t/${t}/players/not-a-uuid`)).status).toBe(400);
    // This tournament's cookie does not open the other tournament (BUF-002 item 5).
    expect((await req(cookie, 'GET', `/api/buffet/t/${other}/players`)).status).toBe(401);
    expect((await req(cookie, 'POST', `/api/buffet/t/${other}/players/${stranger.id}`)).status).toBe(401);
    expect(await db.select().from(refreshments)).not.toContainEqual(expect.objectContaining({ playerId: stranger.id }));
  });

  it('BUF-005 AC2, AC3, AC6, BUF-003 AC1, AC2: each confirm adds a serving with its own time; earlier ones stay; each is audited', async () => {
    const t = await seedTournament();
    const p = await addPlayer(t, 'Martin Tóth');
    const cookie = await signIn(t);
    type Answer = { player: { received: boolean; receivedAt: string; receivedTimes: string[] } };
    const first = await req(cookie, 'POST', `/api/buffet/t/${t}/players/${p.id}`);
    expect(first.status).toBe(200);
    const one = ((await first.json()) as Answer).player;
    expect(one.received).toBe(true);
    expect(one.receivedTimes).toEqual([one.receivedAt]);

    // A second and a third serving are not refused (no 409, no limit) and keep the earlier ones, oldest first.
    const answers: Answer['player'][] = [one];
    for (let i = 0; i < 2; i++) {
      const res = await req(cookie, 'POST', `/api/buffet/t/${t}/players/${p.id}`);
      expect(res.status).toBe(200);
      answers.push(((await res.json()) as Answer).player);
    }
    const last = answers[2]!;
    expect(last.receivedTimes).toHaveLength(3);
    expect(last.receivedTimes).toEqual(answers.map((a) => a.receivedAt));
    expect([...last.receivedTimes].sort()).toEqual(last.receivedTimes);
    expect(last.receivedAt).toBe(last.receivedTimes[2]);
    const rows = await db.select().from(refreshments).where(eq(refreshments.playerId, p.id));
    expect(rows.map((r) => r.receivedAt.toISOString()).sort()).toEqual(last.receivedTimes);

    // The list shows the same times for the player (BUF-004 AC1).
    const list = (await (await req(cookie, 'GET', `/api/buffet/t/${t}/players`)).json()) as { players: Array<{ id: string; receivedTimes: string[] }> };
    expect(list.players.find((x) => x.id === p.id)!.receivedTimes).toEqual(last.receivedTimes);

    const audit = await db.select().from(auditEntries).where(and(eq(auditEntries.playerId, p.id), eq(auditEntries.what, 'buffet.confirm')));
    expect(audit).toHaveLength(3);
    for (const a of audit) {
      expect(a.who).toBe(`buffet: ${SERVER} (${DEVICE})`);
      expect(a.tournamentId).toBe(t);
      expect(JSON.stringify(a)).not.toContain(BUFFET_PIN);
    }
    expect(audit.map((a) => (a.after as { receivedAt: string }).receivedAt).sort()).toEqual(last.receivedTimes);
  });

  it('BUF-005 AC4: the same request id twice answers the first result and leaves one new row and one audit entry', async () => {
    const t = await seedTournament();
    const p = await addPlayer(t, 'Katarína Molnárová');
    const cookie = await signIn(t);
    const id = randomUUID();
    const a = await req(cookie, 'POST', `/api/buffet/t/${t}/players/${p.id}`, id);
    const b = await req(cookie, 'POST', `/api/buffet/t/${t}/players/${p.id}`, id);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(await b.json()).toEqual(await a.json());
    expect(await db.select().from(refreshments).where(eq(refreshments.playerId, p.id))).toHaveLength(1);
    expect(await db.select().from(auditEntries).where(and(eq(auditEntries.playerId, p.id), eq(auditEntries.what, 'buffet.confirm')))).toHaveLength(1);
    // A confirm without a request id is refused before anything is written.
    expect((await req(cookie, 'POST', `/api/buffet/t/${t}/players/${p.id}`, null)).status).toBe(400);
  });

  it('BUF-005 AC4: two different request ids for one player at once make two rows and two audit entries', async () => {
    const t = await seedTournament();
    const p = await addPlayer(t, 'Tomáš Blaho');
    const cookie = await signIn(t);
    const answers = await Promise.all([1, 2].map(() => req(cookie, 'POST', `/api/buffet/t/${t}/players/${p.id}`)));
    expect(answers.map((r) => r.status)).toEqual([200, 200]);
    expect(await db.select().from(refreshments).where(eq(refreshments.playerId, p.id))).toHaveLength(2);
    expect(await db.select().from(auditEntries).where(and(eq(auditEntries.playerId, p.id), eq(auditEntries.what, 'buffet.confirm')))).toHaveLength(2);
  });

  it('BUF-006 AC2, AC3, AC4: undo removes only the latest serving, is audited with its time, and a player with no row is 404', async () => {
    const t = await seedTournament();
    const p = await addPlayer(t, 'Ján Varga');
    const cookie = await signIn(t);
    type Answer = { player: { received: boolean; receivedAt: string | null; receivedTimes: string[] } };
    expect((await req(cookie, 'DELETE', `/api/buffet/t/${t}/players/${p.id}`)).status).toBe(404);
    const first = ((await (await req(cookie, 'POST', `/api/buffet/t/${t}/players/${p.id}`)).json()) as Answer).player;
    const second = ((await (await req(cookie, 'POST', `/api/buffet/t/${t}/players/${p.id}`)).json()) as Answer).player;
    expect(second.receivedTimes).toHaveLength(2);

    const undoId = randomUUID();
    const undo = await req(cookie, 'DELETE', `/api/buffet/t/${t}/players/${p.id}`, undoId);
    expect(undo.status).toBe(200);
    const after = (await undo.json()) as Answer;
    expect(after).toEqual({ player: { id: p.id, name: 'Ján Varga', nickname: null, received: true, receivedAt: first.receivedAt, receivedTimes: [first.receivedAt] } });
    // The same request id again answers the first result and removes nothing more (AC3, ADR 0006).
    const repeat = await req(cookie, 'DELETE', `/api/buffet/t/${t}/players/${p.id}`, undoId);
    expect(repeat.status).toBe(200);
    expect(await repeat.json()).toEqual(after);
    const rows = await db.select().from(refreshments).where(eq(refreshments.playerId, p.id));
    expect(rows.map((r) => r.receivedAt.toISOString())).toEqual([first.receivedAt]);

    let audit = await db.select().from(auditEntries).where(and(eq(auditEntries.playerId, p.id), eq(auditEntries.what, 'buffet.undo')));
    expect(audit).toHaveLength(1);
    expect(audit[0]!.before).toEqual({ receivedAt: second.receivedAt });
    expect(audit[0]!.who).toBe(`buffet: ${SERVER} (${DEVICE})`);

    // Undoing the only serving left: the player is "not received" again and can be confirmed again.
    const last = await req(cookie, 'DELETE', `/api/buffet/t/${t}/players/${p.id}`);
    expect(await last.json()).toEqual({ player: { id: p.id, name: 'Ján Varga', nickname: null, received: false, receivedAt: null, receivedTimes: [] } });
    expect(await db.select().from(refreshments).where(eq(refreshments.playerId, p.id))).toEqual([]);
    audit = await db.select().from(auditEntries).where(and(eq(auditEntries.playerId, p.id), eq(auditEntries.what, 'buffet.undo')));
    expect(audit).toHaveLength(2);
    expect((await req(cookie, 'DELETE', `/api/buffet/t/${t}/players/${p.id}`)).status).toBe(404);
    expect((await req(cookie, 'POST', `/api/buffet/t/${t}/players/${p.id}`)).status).toBe(200);
  });

  it('BUF-006 AC2: undo with two servings of the same time removes exactly one row', async () => {
    const t = await seedTournament();
    const p = await addPlayer(t, 'Monika Šimková');
    const cookie = await signIn(t);
    const at = new Date('2026-12-29T11:30:00.000Z');
    await db.insert(refreshments).values([{ tournamentId: t, playerId: p.id, receivedAt: at }, { tournamentId: t, playerId: p.id, receivedAt: at }]);
    const res = await req(cookie, 'DELETE', `/api/buffet/t/${t}/players/${p.id}`);
    expect(res.status).toBe(200);
    expect(await db.select().from(refreshments).where(eq(refreshments.playerId, p.id))).toHaveLength(1);
  });

  it('BUF-003 AC2: rows that existed before the constraint was dropped stay readable as one serving each', async () => {
    const t = await seedTournament();
    const p = await addPlayer(t, 'Lukáš Horváth');
    const cookie = await signIn(t);
    await db.insert(refreshments).values({ tournamentId: t, playerId: p.id, receivedAt: new Date('2026-12-29T10:05:00.000Z') });
    const res = await req(cookie, 'GET', `/api/buffet/t/${t}/players/${p.id}`);
    expect(((await res.json()) as { player: { receivedTimes: string[] } }).player.receivedTimes).toEqual(['2026-12-29T10:05:00.000Z']);
  });

  it('BUF-003 AC5: a duplicate merge moves every serving of the removed record to the kept one', async () => {
    const t = await seedTournament();
    const keep = await addPlayer(t, 'Peter Novák');
    const remove = await addPlayer(t, 'Peter Novak');
    await db.insert(refreshments).values([
      { tournamentId: t, playerId: keep.id, receivedAt: new Date('2026-12-29T10:00:00.000Z') },
      { tournamentId: t, playerId: remove.id, receivedAt: new Date('2026-12-29T12:00:00.000Z') },
      { tournamentId: t, playerId: remove.id, receivedAt: new Date('2026-12-29T15:00:00.000Z') },
    ]);
    await moveRefreshment(db, t, remove.id, keep.id);
    const rows = await db.select().from(refreshments).where(eq(refreshments.playerId, keep.id));
    expect(rows.map((r) => r.receivedAt.toISOString()).sort()).toEqual([
      '2026-12-29T10:00:00.000Z', '2026-12-29T12:00:00.000Z', '2026-12-29T15:00:00.000Z',
    ]);
    expect(await db.select().from(refreshments).where(eq(refreshments.playerId, remove.id))).toEqual([]);
  });

  it('BUF-010 AC1, AC2: any buffet session of the tournament can confirm and undo any of its players; the audit names who', async () => {
    const t = await seedTournament();
    const p = await addPlayer(t, 'Eva Hudáková');
    const one = await signIn(t);
    const two = await signIn(t);
    expect((await req(one, 'POST', `/api/buffet/t/${t}/players/${p.id}`)).status).toBe(200);
    expect((await req(two, 'DELETE', `/api/buffet/t/${t}/players/${p.id}`)).status).toBe(200);
    const audit = await db.select().from(auditEntries).where(eq(auditEntries.playerId, p.id));
    expect(audit.map((a) => a.what).sort()).toEqual(['buffet.confirm', 'buffet.undo']);
    for (const a of audit) expect(a.who).toContain(SERVER);
  });

  it('BUF-007 AC4: the player id opens nothing else for a visitor without a buffet session', async () => {
    const t = await seedTournament();
    const p = await addPlayer(t, 'Zuzana Kráľová');
    for (const path of [`/api/player?token=${p.id}`, `/api/public/t/${t}/player?token=${p.id}`]) {
      const res = await app.request(path);
      expect(res.status, path).not.toBe(200);
    }
  });
});
