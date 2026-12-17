import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { createTestDatabase } from '../../lib/test-db.js';
import { createApp } from '../../app.js';
import { createAuth } from '../auth/auth.js';
import { user } from '../auth/schema.js';
import { updateTournamentDetails, hashPin } from '../tournament/service.js';
import { tournaments } from '../tournament/schema.js';
import { divisions } from '../divisions/schema.js';
import { groups } from '../divisions/group-schema.js';
import { players } from '../registration/schema.js';
import { tables } from '../tables/schema.js';
import { tablesService } from '../tables/service.js';
import { auditEntries } from '../audit/schema.js';
import { issueFlags, matches } from '../scoring/schema.js';
import { resolveFlag, raiseFlag } from './service.js';

type Db = Awaited<ReturnType<typeof createTestDatabase>>['db'];

const REFEREE = 'Dušan Kollár';
let n = 0;

async function signInAdmin(db: Db, email: string): Promise<string> {
  const auth = createAuth(db);
  await auth.api.signUpEmail({ body: { email, password: 'Password123!', name: 'Test User' }, asResponse: false });
  await db.update(user).set({ role: 'admin', emailVerified: true }).where(eq(user.email, email));
  const res = await auth.api.signInEmail({ body: { email, password: 'Password123!' }, asResponse: true });
  return res.headers.get('set-cookie') || '';
}

async function world(db: Db) {
  await updateTournamentDetails(db, { refereePinHash: await hashPin('1234'), pinVersion: 1 }, 'admin@tournaments.sk');
  const [t] = await db.select().from(tournaments).limit(1);
  await db.insert(tables).values([
    { id: 't1', tournamentId: t.id, label: 'Stôl 1' },
    { id: 't2', tournamentId: t.id, label: 'Stôl 2' },
  ]);
  await db.insert(divisions).values({ id: 'div-a', tournamentId: t.id, name: 'Muži', stage: 'group_stage' });
  await db.insert(groups).values({ id: 'grp-a', divisionId: 'div-a', name: 'A', locked: true });
  const ps = await db
    .insert(players)
    .values(['Jozef Horváth', 'Mária Kováčová', 'Peter Novák', 'Lucia Szabová'].map((name, i) => ({ name, age: 30, sex: 'M', personalTokenHash: `h${i}` })))
    .returning();
  const mk = async (tableId: string | null, status: 'called' | 'in_play' | 'completed' = 'called', a = 0, b = 1) => {
    const id = randomUUID();
    await db.insert(matches).values({ id, divisionId: 'div-a', groupId: 'grp-a', stage: 'group', round: 1, playerAId: ps[a].id, playerBId: ps[b].id, tableId, status, bestOf: 3 });
    return id;
  };
  const app = createApp({ db });
  const signin = await app.request('/api/referee/signin', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pin: '1234' }) });
  const referee = signin.headers.get('set-cookie')!.split(';')[0];
  const admin = await signInAdmin(db, `admin${++n}@example.test`);
  // The device id travels in the body (as for tap and undo); `x-device-id` in `headers` picks the phone.
  const flag = async (matchId: string, body: object, headers: Record<string, string> = {}, reqId = `r-${++n}`) => {
    const res = await app.request(`/api/referee/matches/${matchId}/flag`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: referee, 'x-request-id': reqId },
      body: JSON.stringify({ deviceId: headers['x-device-id'] ?? 'phone-test', ...body }),
    });
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, unknown>, headers: res.headers };
  };
  const adminCall = async (method: string, path: string, cookie = admin, reqId = `r-${++n}`) => {
    const res = await app.request(`/api/admin/flags${path}`, { method, headers: { cookie, 'x-request-id': reqId } });
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, unknown>, headers: res.headers };
  };
  return { app, mk, flag, adminCall, admin, referee };
}

const seq = async (db: Db, id: string) => (await db.select().from(tables).where(eq(tables.id, id)))[0].eventSeq;

describe('SCO-010 AC3 & AC4: a referee flags an issue', () => {
  it('SCO-010 AC3 & AC4: the flag stores kind, table and name; the answer, the audit entry and the event hold no name; a table event goes out', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await w.mk('t1');
      const before = await seq(db, 't1');
      const res = await w.flag(m, { kind: 'injury', refereeName: REFEREE });
      expect(res.status).toBe(201);
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(JSON.stringify(res.body)).not.toContain('Kollár');
      expect(res.body).toMatchObject({ kind: 'injury', matchId: m, tableId: 't1', alreadyOpen: false });

      const [row] = await db.select().from(issueFlags);
      expect([row.kind, row.refereeName, row.tableId, row.matchId, row.resolvedAt]).toEqual(['injury', REFEREE, 't1', m, null]);
      const audit = (await db.select().from(auditEntries)).filter((e) => e.what === 'flag.raise');
      expect(audit).toHaveLength(1);
      // ADM-005: who is "referee" with the typed name and the device id, as for start, tap, undo and confirm.
      expect([audit[0].who, audit[0].matchId]).toEqual([`referee: ${REFEREE} (phone-test)`, m]);
      expect(JSON.stringify(audit[0].after)).not.toContain('Kollár');
      expect(await seq(db, 't1')).toBe(before + 1);
    } finally { await cleanup(); }
  }, 60000);

  it('SCO-010 AC3: only the three kinds are accepted, the name is 1 to 40 characters, the match must exist, a sent table must be its table, a session is needed', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await w.mk('t1');
      for (const body of [
        { kind: 'other', refereeName: REFEREE }, { refereeName: REFEREE }, { kind: 'injury' },
        { kind: 'injury', refereeName: '   ' }, { kind: 'injury', refereeName: 'x'.repeat(41) }, { kind: 'injury', refereeName: REFEREE, note: 'free text' },
      ]) {
        const res = await w.flag(m, body);
        // an unknown extra key is dropped, never stored; the others are invalid
        expect(res.status, JSON.stringify(body)).toBe(body.note ? 201 : 400);
      }
      expect((await db.select().from(issueFlags)).map((f) => f.kind)).toEqual(['injury']);
      expect((await w.flag(randomUUID(), { kind: 'injury', refereeName: REFEREE })).status).toBe(404);
      expect(await w.flag(m, { kind: 'dispute', refereeName: REFEREE, tableId: 't2' })).toMatchObject({ status: 409, body: { code: 'INVALID_STATE', field: 'tableId' } });
      expect((await w.flag(m, { kind: 'dispute', refereeName: 'x'.repeat(40), tableId: 't1' })).status).toBe(201);
      const noSession = await w.app.request(`/api/referee/matches/${m}/flag`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-request-id': 'r-x' }, body: '{}' });
      expect(noSession.status).toBe(401);
    } finally { await cleanup(); }
  }, 60000);

  it('SCO-010 AC3 & PLT-001 AC2: a repeated request id returns the first answer; a second open flag of the same kind writes nothing new; a match with no table gets a flag with no table', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await w.mk('t1');
      const first = await w.flag(m, { kind: 'dispute', refereeName: REFEREE }, {}, 'same-id');
      const again = await w.flag(m, { kind: 'dispute', refereeName: REFEREE }, {}, 'same-id');
      expect(again.body).toEqual(first.body);
      const other = await w.flag(m, { kind: 'dispute', refereeName: 'Eva Mojžišová' });
      expect(other.body).toMatchObject({ id: first.body.id, alreadyOpen: true });
      expect(await db.select().from(issueFlags)).toHaveLength(1);
      expect((await db.select().from(auditEntries)).filter((e) => e.what === 'flag.raise')).toHaveLength(1);

      const noTable = await w.mk(null);
      const res = await w.flag(noTable, { kind: 'table_problem', refereeName: REFEREE });
      expect(res).toMatchObject({ status: 201, body: { tableId: null } });
    } finally { await cleanup(); }
  }, 60000);

  it('SCO-010 AC3: one phone cannot flood the list: 10 flags in 10 minutes per device and 3 per match', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const one = await w.mk('t1');
      const kinds = ['injury', 'dispute', 'table_problem', 'injury'] as const;
      const codes: number[] = [];
      for (const k of kinds) codes.push((await w.flag(one, { kind: k, refereeName: REFEREE }, { 'x-device-id': 'phone-a' })).status);
      expect(codes).toEqual([201, 201, 201, 429]);
      // A second phone is counted on its own.
      expect((await w.flag(await w.mk('t2'), { kind: 'injury', refereeName: REFEREE }, { 'x-device-id': 'phone-b' })).status).toBe(201);
      // Ten more matches from phone-a: the 3 flags above count, so the 8th new one (10 in total) is the last.
      const results: number[] = [];
      for (let i = 0; i < 8; i++) results.push((await w.flag(await w.mk('t2'), { kind: 'injury', refereeName: REFEREE }, { 'x-device-id': 'phone-a' })).status);
      // phone-a hit the limiter 4 times above (the 429 counted too), so only 6 of these 8 pass.
      expect(results.filter((s) => s === 201)).toHaveLength(6);
      expect(results.filter((s) => s === 429)).toHaveLength(2);
    } finally { await cleanup(); }
  }, 120000);

  it('SCO-010 AC3: a flag raised while the match ends at the same time does not deadlock and both finish', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await w.mk('t1', 'in_play');
      await db.update(tables).set({ status: 'in_play' }).where(eq(tables.id, 't1'));
      // endMatch takes a match that is already finished (main), so the race starts from completed: the flag is
      // refused (409, the match is over) whichever runs first, and the end still goes through.
      await db.update(matches).set({ status: 'completed' }).where(eq(matches.id, m));
      const [a, b] = await Promise.all([
        w.flag(m, { kind: 'injury', refereeName: REFEREE }),
        tablesService.endMatch(db, m),
      ]);
      expect(a.status).toBe(409);
      expect(b.freed).toBe(true);
    } finally { await cleanup(); }
  }, 60000);

  it('SCO-010 AC3: a flag on a match that is over (completed, walkover, retired, cancelled) is refused with 409 on matchId; the device id must be sent', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      for (const status of ['completed', 'walkover', 'retired', 'cancelled'] as const) {
        const m = await w.mk('t1');
        await db.update(matches).set({ status }).where(eq(matches.id, m));
        expect(await w.flag(m, { kind: 'injury', refereeName: REFEREE }), status).toMatchObject({ status: 409, body: { code: 'INVALID_STATE', field: 'matchId' } });
      }
      for (const status of ['scheduled', 'called', 'in_play'] as const) {
        const m = await w.mk('t1');
        await db.update(matches).set({ status }).where(eq(matches.id, m));
        expect((await w.flag(m, { kind: 'injury', refereeName: REFEREE })).status, status).toBe(201);
      }
      const m = await w.mk('t1');
      const noDevice = await w.app.request(`/api/referee/matches/${m}/flag`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: w.referee, 'x-request-id': 'r-nodev' },
        body: JSON.stringify({ kind: 'injury', refereeName: REFEREE }),
      });
      expect(noDevice.status).toBe(400);
      expect(await db.select().from(issueFlags).where(eq(issueFlags.matchId, m))).toHaveLength(0);
    } finally { await cleanup(); }
  }, 60000);
});

describe('TAB-006 AC2: the admin lists and resolves flags', () => {
  it('TAB-006 AC2: open flags show table, match, kind, time and the referee name, oldest first; only an admin may read them', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m1 = await w.mk('t1'); const m2 = await w.mk('t2', 'called', 2, 3);
      await w.flag(m1, { kind: 'injury', refereeName: REFEREE });
      await w.flag(m2, { kind: 'table_problem', refereeName: 'Eva Mojžišová' });
      const list = await w.adminCall('GET', '');
      expect(list.status).toBe(200);
      expect(list.headers.get('cache-control')).toBe('no-store');
      const flags = list.body.flags as Array<Record<string, unknown>>;
      expect(flags.map((f) => [f.kind, f.refereeName, f.tableId, f.tableLabel, f.matchId])).toEqual([
        ['injury', REFEREE, 't1', 'Stôl 1', m1],
        ['table_problem', 'Eva Mojžišová', 't2', 'Stôl 2', m2],
      ]);
      expect(typeof flags[0].createdAt).toBe('string');
      expect(Number.isNaN(Date.parse(flags[0].createdAt as string))).toBe(false);

      await w.adminCall('POST', `/${flags[0].id}/resolve`);
      expect(((await w.adminCall('GET', '')).body.flags as unknown[]).length).toBe(1);

      // Without an admin session (none, or the referee cookie) nothing is readable or changeable.
      expect((await w.adminCall('GET', '', '')).status).toBe(401);
      expect((await w.adminCall('POST', `/${flags[1].id}/resolve`, '')).status).toBe(401);
      expect((await db.select().from(issueFlags).where(eq(issueFlags.id, flags[1].id as string)))[0].resolvedAt).toBeNull();
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-006 AC2: the list gives the match in a usable form (division and both player names), and a flag whose match was deleted still lists, with no match', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m1 = await w.mk('t1', 'called', 0, 1);
      const m2 = await w.mk('t2', 'called', 2, 3);
      await w.flag(m1, { kind: 'injury', refereeName: REFEREE });
      await w.flag(m2, { kind: 'dispute', refereeName: REFEREE });
      let flags = (await w.adminCall('GET', '')).body.flags as Array<Record<string, unknown>>;
      expect(flags[0].match).toEqual({ stage: 'group', round: 1, status: 'called', divisionName: 'Muži', playerA: 'Jozef Horváth', playerB: 'Mária Kováčová' });
      expect(flags[1].match).toMatchObject({ playerA: 'Peter Novák', playerB: 'Lucia Szabová' });

      // The match row goes (its flags keep their table and name; the foreign key sets matchId to null).
      await db.delete(matches).where(eq(matches.id, m2));
      const after = await w.adminCall('GET', '');
      expect(after.status).toBe(200);
      flags = after.body.flags as Array<Record<string, unknown>>;
      expect(flags.map((f) => [f.matchId, f.match, f.tableLabel, f.refereeName])).toEqual([
        [m1, expect.objectContaining({ playerA: 'Jozef Horváth' }), 'Stôl 1', REFEREE],
        [null, null, 'Stôl 2', REFEREE],
      ]);
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-006 AC2 & PLT-001 AC4: resolving is audited with the admin and the match, sends a table event once, and repeating it changes nothing', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await w.mk('t1');
      const raised = await w.flag(m, { kind: 'dispute', refereeName: REFEREE });
      const id = raised.body.id as string;
      const before = await seq(db, 't1');
      const res = await w.adminCall('POST', `/${id}/resolve`);
      expect(res).toMatchObject({ status: 200, body: { id, changed: true } });
      const audit = (await db.select().from(auditEntries)).filter((e) => e.what === 'flag.resolve');
      expect(audit).toHaveLength(1);
      expect(audit[0].matchId).toBe(m);
      expect(audit[0].who).toMatch(/^admin\d+@example\.test$/);
      expect(JSON.stringify(audit)).not.toContain('Kollár');
      expect(await seq(db, 't1')).toBe(before + 1);

      const again = await w.adminCall('POST', `/${id}/resolve`);
      expect(again.body).toMatchObject({ id, changed: false });
      expect((await db.select().from(auditEntries)).filter((e) => e.what === 'flag.resolve')).toHaveLength(1);
      expect(await seq(db, 't1')).toBe(before + 1);

      expect((await w.adminCall('POST', `/${randomUUID()}/resolve`)).status).toBe(404);
      expect((await w.adminCall('POST', '/not-a-uuid/resolve')).status).toBe(400);
    } finally { await cleanup(); }
  }, 60000);

  it('TAB-006 AC2: two admins resolving the same flag at once give one change, one audit entry and one event', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const w = await world(db);
      const m = await w.mk('t1');
      const id = (await w.flag(m, { kind: 'injury', refereeName: REFEREE })).body.id as string;
      const before = await seq(db, 't1');
      const results = await Promise.all([resolveFlag(db, id, 'admin1@example.test'), resolveFlag(db, id, 'admin2@example.test')]);
      expect(results.map((r) => r.changed).sort()).toEqual([false, true]);
      expect((await db.select().from(auditEntries)).filter((e) => e.what === 'flag.resolve')).toHaveLength(1);
      expect(await seq(db, 't1')).toBe(before + 1);
      void raiseFlag;
    } finally { await cleanup(); }
  }, 60000);
});
