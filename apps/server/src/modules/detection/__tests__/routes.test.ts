import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../../app.js';
import { createTestDatabase, type TestDatabase } from '../../../lib/test-db.js';
import { auditEntries } from '../../audit/schema.js';
import { createAuth } from '../../auth/auth.js';
import { user } from '../../auth/schema.js';
import { deletePlayerData, playerVersion } from '../../registration/delete.js';
import { divisions } from '../../divisions/schema.js';
import { players } from '../../registration/schema.js';
import { editPlayer, registerPlayer } from '../../registration/service.js';
import { getOrCreateTournament } from '../../tournament/service.js';
import { tournaments } from '../../tournament/schema.js';
import { holdQueue, queueState } from '../queue.js';
import { playerDetections, registrySearches } from '../schema.js';
import type { DetectionPlayerView, QueueView } from '../view.js';
import { detectionOf, harness, person, register } from './queue.test-util.js';

const DAY = 24 * 60 * 60 * 1000;
interface Answer { detectionOn: boolean; available: boolean; registerUrl: string; queue: QueueView; players: DetectionPlayerView[] }

describe('/api/admin/t/:tournamentId/detections', () => {
  let t: TestDatabase;
  let app: ReturnType<typeof createApp>;
  let tid: string;
  let owner: string;
  let stranger: string;

  async function signIn(email: string): Promise<{ id: string; cookie: string }> {
    const auth = createAuth(t.db);
    const body = { email, password: `pw-${randomUUID()}` };
    await auth.api.signUpEmail({ body: { ...body, name: 'Test User' }, asResponse: false });
    const [row] = await t.db.update(user).set({ role: 'organiser', approvalStatus: 'approved', emailVerified: true }).where(eq(user.email, email)).returning();
    return { id: row!.id, cookie: (await auth.api.signInEmail({ body, asResponse: true })).headers.get('set-cookie') || '' };
  }

  beforeEach(async () => {
    t = await createTestDatabase();
    tid = (await getOrCreateTournament(t.db)).id;
    app = createApp({ db: t.db });
    const own = await signIn('owner@example.test');
    owner = own.cookie;
    stranger = (await signIn('stranger@example.test')).cookie;
    await t.db.update(tournaments).set({ date: '2026-12-29', ownerId: own.id }).where(eq(tournaments.id, tid));
  });
  afterEach(() => t.cleanup());

  const call = (method: string, path = '', body?: unknown, cookie = owner, requestId = randomUUID()) =>
    app.request(`/api/admin/t/${tid}/detections${path}`, {
      method, headers: { Cookie: cookie, 'x-request-id': requestId, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body),
    });
  const read = async () => (await (await call('GET')).json()) as Answer;
  const rowOf = async (id: string) => (await read()).players.find((p) => p.id === id)!;
  const audits = async () => (await t.db.select().from(auditEntries)).filter((e) => e.what.startsWith('detection.'));
  const WRITES = (id: string): Array<[string, string, unknown?]> => [
    ['POST', '/check-all'], ['POST', '/run'], ['PUT', '/switch', { on: false }], ['POST', `/${id}/check`], ['PUT', `/${id}/licence`, { override: true }], ['PUT', `/${id}/auto-check`, { on: false }],
  ];

  it('DET-006 AC1: 401 without a session, 403 for another organiser, 404 for a player of another tournament, unknown or deleted', async () => {
    const id = await register(t.db, 'Ján Vlček');
    for (const [method, path, body] of [['GET', ''] as [string, string, unknown?], ...WRITES(id)]) {
      expect((await call(method, path, body, '')).status, path).toBe(401);
      expect((await call(method, path, body, stranger)).status, path).toBe(403);
    }
    await t.db.insert(tournaments).values({ id: 'other', name: 'Iný', date: '2027-01-10', venue: 'Košice', refereePinHash: 'h' });
    const [foreign] = await t.db.insert(players).values({ tournamentId: 'other', name: 'Peter Novák', personalTokenHash: 'x' }).returning();
    const gone = await register(t.db, 'Jozef Hruška');
    await deletePlayerData(t.db, gone, playerVersion((await t.db.select().from(players).where(eq(players.id, gone)))[0]!.updatedAt));
    for (const other of [foreign!.id, randomUUID(), gone]) {
      for (const [method, path, body] of WRITES(other).slice(3)) expect((await call(method, path, body)).status, path).toBe(404);
    }
    expect((await read()).players.map((p) => p.name)).toEqual(['Ján Vlček']);
    expect(await audits()).toEqual([]);
  });

  it('DET-006 AC3, AC7: every player with what was found, in Slovak order, and the progress', async () => {
    const jan = await register(t.db, 'Ján Vlček');
    await harness(t.db, [person('Vlček Ján', { number: '900001' })]).drive();
    await register(t.db, 'Čestmír Novák');
    await register(t.db, 'Cyril Novák');
    await t.db.insert(players).values({ tournamentId: tid, name: 'Dana Mlynárová', personalTokenHash: 'old' });
    const answer = await read();
    expect(answer).toMatchObject({ detectionOn: true, available: true, registerUrl: 'https://www.sstz.sk/hraci', queue: { state: 'running', waitUntil: null, checked: 1, total: 3 } });
    expect(answer.players.map((p) => [p.name, p.state])).toEqual([['Cyril Novák', 'waiting'], ['Čestmír Novák', 'waiting'], ['Dana Mlynárová', 'unchecked'], ['Ján Vlček', 'found']]);
    expect(answer.players.find((p) => p.id === jan)).toMatchObject({
      age: 36, sex: 'M', status: 'active', memberState: 'off', group: 'to_check', clarity: 'clear', flag: 'clear', verification: 'found', foundCount: 1,
      licence: { status: 'active', until: '2027-06-30', byHand: false }, checkedAt: expect.any(String) as string,
      people: [{ number: '900001', name: 'Vlček Ján', birthYear: 1990, club: 'STK Vzorový', licenceUntil: '2027-06-30', licence: 'active', likely: true, notes: [], registerUrl: null }],
    });
    expect((await call('GET')).headers.get('cache-control')).toBe('no-store');
  });

  it('DET-006 AC7: a waiting and a stopped queue are told apart, and a tournament without waiting players is idle', async () => {
    expect((await read()).queue).toEqual({ state: 'idle', waitUntil: null, checked: 0, total: 0 });
    await register(t.db, 'Ján Vlček');
    const until = new Date(Date.now() + 60_000);
    await holdQueue(t.db, until, new Date());
    expect((await read()).queue).toEqual({ state: 'waiting', waitUntil: until.toISOString(), checked: 0, total: 1 });
    await holdQueue(t.db, 'stopped', new Date());
    expect((await read()).queue).toMatchObject({ state: 'stopped', waitUntil: null });
  });

  it('DET-001 AC3: "check all" queues players without a decision whose result is missing, failed or older than the cache', async () => {
    const ids: Record<string, string> = {};
    for (const name of ['fresh', 'old', 'failed', 'missing', 'decided', 'manual', 'withdrawn']) ids[name] = await register(t.db, `${name} Hruška`);
    const set = (name: string, values: Partial<typeof playerDetections.$inferInsert>) => t.db.update(playerDetections).set({ nextAttemptAt: null, ...values }).where(eq(playerDetections.playerId, ids[name]!));
    await set('fresh', { state: 'none', checkedAt: new Date(Date.now() - 6 * DAY) });
    await set('old', { state: 'none', checkedAt: new Date(Date.now() - 8 * DAY) });
    await set('failed', { state: 'manual_review', reason: 'TIMEOUT', checkedAt: new Date() });
    await t.db.delete(playerDetections).where(eq(playerDetections.playerId, ids.missing!));
    await set('decided', { state: 'found', decision: 'rejected', checkedAt: new Date(Date.now() - 8 * DAY) });
    await set('manual', { state: 'unchecked', autoCheck: false });
    await set('withdrawn', { state: 'unchecked' });
    await t.db.update(players).set({ status: 'withdrawn' }).where(eq(players.id, ids.withdrawn!));
    const res = await call('POST', '/check-all');
    expect([res.status, await res.json()]).toEqual([200, { queued: 3 }]);
    const waiting = (await t.db.select().from(playerDetections).where(eq(playerDetections.state, 'waiting'))).map((d) => d.playerId);
    expect(waiting.sort()).toEqual([ids.old, ids.failed, ids.missing].sort());
    expect(await (await call('POST', '/check-all')).json()).toEqual({ queued: 0 });
    expect((await audits()).map((e) => [e.what, e.after, e.playerId])).toEqual([['detection.check_all', { players: 3 }, null], ['detection.check_all', { players: 0 }, null]]);
  });

  it('DET-001 AC4: "check again" does not use the stored searches of the name and leaves those of others', async () => {
    const id = await register(t.db, 'Ján Vlček');
    await register(t.db, 'Peter Novák');
    const people = [person('Vlček Ján')];
    await harness(t.db, people).drive();
    const res = await call('POST', `/${id}/check`);
    expect(res.status).toBe(200);
    // What was found before stays until there is a new result.
    expect(((await res.json()) as { player: DetectionPlayerView }).player).toMatchObject({ id, state: 'waiting', group: 'waiting', flag: 'clear' });
    expect((await t.db.select().from(registrySearches)).map((r) => r.word)).toEqual(['novak']);
    const h = harness(t.db, people);
    await h.drive();
    expect(h.asked.map((q) => q.term)).toEqual(['vlcek']);
    await t.db.update(players).set({ status: 'withdrawn' }).where(eq(players.id, id));
    const refused = await call('POST', `/${id}/check`);
    expect([refused.status, await refused.json()]).toMatchObject([409, { code: 'INVALID_STATE', field: 'status' }]);
  });

  it('DET-006 AC10: "run now" restarts a stopped queue, keeps a wait, adds nobody and is audited each time', async () => {
    await register(t.db, 'Ján Vlček');
    await t.db.insert(players).values({ tournamentId: tid, name: 'Dana Mlynárová', personalTokenHash: 'old' });
    await holdQueue(t.db, 'stopped', new Date());
    expect(await (await call('POST', '/run')).json()).toEqual({ queue: { state: 'running', waitUntil: null, checked: 0, total: 1 } });
    const until = new Date(Date.now() + 60_000);
    await holdQueue(t.db, until, new Date());
    expect(await (await call('POST', '/run')).json()).toMatchObject({ queue: { state: 'waiting', waitUntil: until.toISOString() } });
    expect(await queueState(t.db, new Date())).toEqual({ state: 'waiting', until });
    expect((await audits()).map((e) => e.what)).toEqual(['detection.run', 'detection.run']);
  });

  it('DET-003 AC5: "check all" and "check again" are a person asking, so a stopped queue goes on', async () => {
    const id = await register(t.db, 'Ján Vlček');
    for (const path of ['/check-all', `/${id}/check`]) {
      await holdQueue(t.db, 'stopped', new Date());
      expect((await call('POST', path)).status).toBe(200);
      expect((await queueState(t.db, new Date())).state).toBe('running');
    }
  });

  it('DET-011 AC5: the switch empties the queue of this tournament only, keeps what was found, and queues the unchecked when on again', async () => {
    const found = await register(t.db, 'Ján Vlček');
    await harness(t.db, [person('Vlček Ján')]).drive();
    const waiting = await register(t.db, 'Peter Novák');
    await t.db.insert(tournaments).values({ id: 'other', name: 'Iný', date: '2027-01-10', venue: 'Košice', refereePinHash: 'h' });
    const [foreign] = await t.db.insert(players).values({ tournamentId: 'other', name: 'Jozef Hruška', personalTokenHash: 'x' }).returning();
    await t.db.insert(playerDetections).values({ playerId: foreign!.id, state: 'waiting', nextAttemptAt: new Date() });

    expect(await (await call('PUT', '/switch', { on: false })).json()).toEqual({ detectionOn: false, queued: 0 });
    expect(await (await call('PUT', '/switch', { on: false })).json()).toEqual({ detectionOn: false, queued: 0 });
    expect(await read()).toMatchObject({ detectionOn: false, queue: { state: 'idle' } });
    expect([(await rowOf(found)).state, (await rowOf(waiting)).state, (await detectionOf(t.db, foreign!.id))!.state]).toEqual(['found', 'unchecked', 'waiting']);
    // DET-001 AC6: while it is off nothing can be asked for.
    for (const path of ['/check-all', '/run', `/${waiting}/check`]) {
      const res = await call('POST', path);
      expect([res.status, await res.json()], path).toMatchObject([409, { code: 'INVALID_STATE', field: 'detectionOn' }]);
    }
    expect(await (await call('PUT', '/switch', { on: true })).json()).toEqual({ detectionOn: true, queued: 1 });
    expect((await rowOf(waiting)).state).toBe('waiting');
    expect((await audits()).map((e) => [e.what, e.before, e.after])).toEqual([['detection.switch', { on: true }, { on: false }], ['detection.switch', { on: false }, { on: true }]]);
  });

  it('DET-011 AC2, AC6: a licence set by hand works for every player, wins over a later check and can be given back', async () => {
    const id = await register(t.db, 'Ján Vlček');
    expect((await (await call('PUT', `/${id}/licence`, { override: false })).json()) as unknown).toMatchObject({ player: { licenceOverride: false, licence: { status: 'inactive', until: null, byHand: true } } });
    await harness(t.db, [person('Vlček Ján')]).drive();
    expect(await rowOf(id)).toMatchObject({ licenceOverride: false, licence: { status: 'inactive', byHand: true }, flag: null });
    await call('PUT', `/${id}/licence`, { override: false }); // the same again: no entry
    await call('PUT', `/${id}/licence`, { override: null });
    expect(await rowOf(id)).toMatchObject({ licenceOverride: null, licence: { status: 'active', until: '2027-06-30', byHand: false }, flag: 'clear' });
    expect((await audits()).map((e) => [e.what, e.playerId, e.before, e.after])).toEqual([
      ['detection.licence', id, { licence: 'register' }, { licence: 'inactive' }],
      ['detection.licence', id, { licence: 'inactive' }, { licence: 'register' }],
    ]);
  });

  it('DET-011 AC4: without the automatic check a player leaves the queue, "check again" still works, and turned on they are queued', async () => {
    const id = await register(t.db, 'Ján Vlček');
    const put = async (on: boolean) => ((await (await call('PUT', `/${id}/auto-check`, { on })).json()) as { player: DetectionPlayerView }).player;
    expect(await put(false)).toMatchObject({ autoCheck: false, state: 'unchecked' });
    expect(await put(true)).toMatchObject({ autoCheck: true, state: 'waiting' });
    await put(false);
    expect((await call('POST', `/${id}/check`)).status).toBe(200);
    await harness(t.db, [person('Vlček Ján')]).drive();
    expect(await rowOf(id)).toMatchObject({ autoCheck: false, state: 'found' });
    expect((await audits()).filter((e) => e.what === 'detection.auto_check').map((e) => [e.before, e.after])).toEqual([[{ on: true }, { on: false }], [{ on: false }, { on: true }], [{ on: true }, { on: false }]]);
  });

  it('DET-011 AC7, DET-006 AC10: the organiser sees every entry in the audit log of the tournament', async () => {
    const id = await register(t.db, 'Ján Vlček');
    for (const [method, path, body] of [...WRITES(id).slice(3), ...WRITES(id).slice(0, 3)]) await call(method, path, body);
    const res = await app.request(`/api/admin/t/${tid}/audit?limit=50`, { headers: { Cookie: owner } });
    const seen = JSON.stringify(await res.json());
    for (const what of ['check', 'licence', 'auto_check', 'check_all', 'run', 'switch']) expect(seen, what).toContain(`"detection.${what}"`);
  });

  it('DET-011 AC2: a licence set by hand beside "check all" for a player without a row ends in no error', async () => {
    const rows = await t.db.insert(players).values(Array.from({ length: 12 }, (_, i) => ({ tournamentId: tid, name: `Jozef Hruška${i}`, personalTokenHash: `old-${i}` }))).returning();
    const answers = await Promise.all([
      ...rows.map((p) => call('PUT', `/${p.id}/licence`, { override: true })),
      call('POST', '/check-all'),
      ...rows.map((p) => editPlayer(t.db, p.id, { name: `${p.name} Vlček` }).then(() => ({ status: 200 }))),
    ]);
    expect(answers.map((a) => a.status)).toEqual(answers.map(() => 200));
    expect((await read()).players.every((p) => p.licenceOverride === true)).toBe(true);
  });

  it('DET-011 AC7: no audit entry holds a name, a registration number or a birth year', async () => {
    const id = await register(t.db, 'Ján Vlček');
    await harness(t.db, [person('Vlček Ján', { number: '900001' })]).drive();
    for (const [method, path, body] of [...WRITES(id).slice(3), ...WRITES(id).slice(0, 3)]) expect((await call(method, path, body)).status, path).toBe(200);
    const entries = await audits();
    expect(new Set(entries.map((e) => e.what))).toEqual(new Set(['detection.check', 'detection.licence', 'detection.auto_check', 'detection.check_all', 'detection.run', 'detection.switch']));
    expect(entries.every((e) => e.who === 'owner@example.test')).toBe(true);
    expect(JSON.stringify(entries)).not.toMatch(/Vl[cč]ek|900001|1990/i);
  });

  it('PLT-001: a write needs a request id and a valid body, and a repeat changes nothing', async () => {
    const id = await register(t.db, 'Ján Vlček');
    expect((await app.request(`/api/admin/t/${tid}/detections/check-all`, { method: 'POST', headers: { Cookie: owner } })).status).toBe(400);
    for (const [path, body] of [['/switch', {}], ['/switch', { on: 'yes' }], ['/switch', { on: true, more: 1 }], [`/${id}/licence`, {}], [`/${id}/licence`, { override: 'active' }], [`/${id}/auto-check`, { on: null }], ['/not-an-id/licence', { override: true }]] as const) {
      expect((await call('PUT', path, body)).status, path).toBe(400);
    }
    const requestId = randomUUID();
    const first = await (await call('PUT', '/switch', { on: false }, owner, requestId)).json();
    await call('PUT', '/switch', { on: true });
    expect(await (await call('PUT', '/switch', { on: false }, owner, requestId)).json()).toEqual(first);
    expect((await read()).detectionOn).toBe(true);
  });

  it('DET-007 AC1, AC7: the players list carries the flag and the column, and a deleted player none', async () => {
    const id = await register(t.db, 'Ján Vlček');
    await harness(t.db, [person('Vlček Ján')]).drive();
    await register(t.db, 'Peter Novák');
    await t.db.insert(players).values({ tournamentId: tid, name: 'Anonymný hráč', personalTokenHash: 'deleted' });
    const res = await app.request(`/api/admin/t/${tid}/players`, { headers: { Cookie: owner } });
    const list = ((await res.json()) as { players: Array<{ id: string; name: string; detection: unknown }> }).players;
    expect(Object.fromEntries(list.map((p) => [p.name, p.detection]))).toEqual({
      'Ján Vlček': { flag: 'clear', verification: 'found', confirmed: false },
      'Peter Novák': { flag: null, verification: 'waiting', confirmed: false },
      'Anonymný hráč': { flag: null, verification: 'unchecked', confirmed: false },
    });
    expect(list.some((p) => p.id === id)).toBe(true);
  });

  it('DET-009 AC2, PRV-001 AC8: no public answer and no export carries anything of the checks', async () => {
    await register(t.db, 'Ján Vlček');
    await harness(t.db, [person('Vlček Ján', { number: '987654', club: 'STK Tajný' })]).drive();
    expect(JSON.stringify(await read())).toMatch(/987654.*STK Tajný/);
    await t.db.insert(divisions).values({ id: 'd1', tournamentId: tid, name: 'Muži', stage: 'completed' });
    await t.db.update(players).set({ divisionId: 'd1', finalPlacing: 1 });
    const { personalToken } = await registerPlayer(t.db, { name: 'Mária Kováčová', age: 30, sex: 'F' } as Parameters<typeof registerPlayer>[1]);
    // Every public address of a tournament that the app has, so a new one is covered too.
    const publicPaths = [...new Set(app.routes.filter((r) => r.method === 'GET' && /^\/api\/public\/t\/:tournamentId\/[a-z-]+$/.test(r.path)).map((r) => r.path.replace(':tournamentId', tid)))];
    expect(publicPaths.length).toBeGreaterThanOrEqual(6);
    const paths = [
      ...publicPaths.map((path) => (path.endsWith('/player') ? `${path}?token=${personalToken}` : path)),
      `/api/admin/t/${tid}/export/matches.csv`,
      `/api/admin/t/${tid}/export/divisions/d1/placings.csv`,
      '/api/config',
    ];
    for (const path of paths) {
      const res = await app.request(path, { headers: path.startsWith('/api/admin') ? { Cookie: owner } : {} });
      expect(res.status, path).toBe(200);
      expect(await res.text(), path).not.toMatch(/987654|Tajný|licence|"detection|verification|"flag/i);
    }
  });

  const decide = (id: string, body: unknown) => call('PUT', `/${id}/decision`, body);
  const stateOf = async (id: string) => (await t.db.select().from(players).where(eq(players.id, id)))[0]!.memberState;
  const people = (...list: Array<Parameters<typeof person>[1]>) => list.map((over) => person('Vlček Ján', over));
  /** A checked player with the given people in the register. */
  async function found(...list: Array<Parameters<typeof person>[1]>): Promise<string> {
    const id = await register(t.db, 'Ján Vlček');
    await harness(t.db, people(...list)).drive();
    return id;
  }
  const active = { number: '900001', licenceUntil: '2027-06-30' };
  const expired = { number: '900002', licenceUntil: '2025-06-30' };

  it('DET-008 AC1: confirming a person with an active licence sets "SSTZ" in the same step; an inactive one changes no toggle', async () => {
    const id = await found(active, expired);
    const body = (await (await decide(id, { decision: 'confirmed', number: '900001', sstz: true })).json()) as { player: DetectionPlayerView };
    expect(body.player).toMatchObject({ decision: 'confirmed', decidedNumbers: ['900001'], memberState: 'sstz', group: 'confirmed', verification: 'verified', flag: null });
    expect(await stateOf(id)).toBe('sstz');

    await decide(id, { decision: null });
    expect((await decide(id, { decision: 'confirmed', number: '900002', sstz: false })).status).toBe(200);
    expect(await stateOf(id)).toBe('off');
    expect(await rowOf(id)).toMatchObject({ decision: 'confirmed', verification: 'licence_inactive', licence: { status: 'inactive', until: '2025-06-30' } });
  });

  it('DET-008 AC1: a "Klub" player becomes "SSTZ" only with the confirmation; a refused state change stores nothing', async () => {
    const id = await found(active);
    await t.db.update(players).set({ memberState: 'club', clubPlayer: true }).where(eq(players.id, id));
    const refused = await decide(id, { decision: 'confirmed', number: '900001', sstz: true });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ code: 'INVALID_STATE', field: 'club' });
    expect(await rowOf(id)).toMatchObject({ decision: null, memberState: 'club' });
    expect((await decide(id, { decision: 'confirmed', number: '900001', confirmClub: true, sstz: true })).status).toBe(200);
    expect(await stateOf(id)).toBe('sstz');

    const other = await register(t.db, 'Peter Novák');
    await t.db.update(players).set({ status: 'withdrawn' }).where(eq(players.id, other));
    await decide(other, { decision: 'confirmed', number: '900001', typed: true, sstz: false });
    await call('PUT', `/${other}/licence`, { override: true });
    await decide(other, { decision: null });
    const no = await decide(other, { decision: 'confirmed', sstz: true });
    expect(no.status).toBe(409);
    expect(await no.json()).toMatchObject({ code: 'INVALID_STATE', field: 'state' });
    expect(await rowOf(other)).toMatchObject({ decision: null });
  });

  it('DET-008 AC2: "Iná osoba" rejects all; a later check with a new number asks again, the same numbers do not', async () => {
    const id = await found(expired);
    expect((await decide(id, { decision: 'rejected' })).status).toBe(200);
    expect(await rowOf(id)).toMatchObject({ decision: 'rejected', group: 'rejected', decidedNumbers: ['900002'], flag: null, licence: { status: 'none' } });

    await call('POST', `/${id}/check`);
    await harness(t.db, people(expired)).drive();
    expect(await rowOf(id)).toMatchObject({ decision: 'rejected', group: 'rejected' });

    await call('POST', `/${id}/check`);
    await harness(t.db, people(expired, active)).drive();
    expect(await rowOf(id)).toMatchObject({ decision: null, group: 'to_check', verification: 'found' });
  });

  it('DET-008 AC2: a confirmed person whose licence becomes active puts the player back to "Na kontrolu"', async () => {
    const id = await found(expired);
    await decide(id, { decision: 'confirmed', number: '900002', sstz: false });
    await call('POST', `/${id}/check`);
    await harness(t.db, people({ number: '900002', licenceUntil: '2027-06-30' })).drive();
    expect(await rowOf(id)).toMatchObject({ decision: null, group: 'to_check', verification: 'found', memberState: 'off' });
  });

  it('DET-008 AC3: taking back a confirmation that set "SSTZ" sets "Off"; a state set by hand before it stays', async () => {
    const id = await found(active);
    await decide(id, { decision: 'confirmed', number: '900001', sstz: true });
    await decide(id, { decision: null });
    expect(await rowOf(id)).toMatchObject({ decision: null, memberState: 'off', group: 'to_check', flag: 'clear' });

    await t.db.update(players).set({ memberState: 'sstz' }).where(eq(players.id, id));
    await decide(id, { decision: 'confirmed', number: '900001', sstz: true });
    await decide(id, { decision: null });
    expect(await stateOf(id)).toBe('sstz');
  });

  it('DET-008 AC4: a player marked "Klub" or "SSTZ" by hand is listed under "Potvrdení"', async () => {
    const id = await register(t.db, 'Mária Kováčová');
    await t.db.update(players).set({ memberState: 'club', clubPlayer: true }).where(eq(players.id, id));
    expect(await rowOf(id)).toMatchObject({ group: 'confirmed', decision: null, memberState: 'club' });
  });

  it('DET-008 AC6, DET-011 AC7: each decision writes an audit entry with the player id and the decision, no number or name', async () => {
    const id = await found(active);
    await decide(id, { decision: 'confirmed', number: '900001', sstz: true });
    await decide(id, { decision: null });
    await decide(id, { decision: 'rejected' });
    const entries = (await audits()).filter((e) => e.what === 'detection.decision');
    expect(entries.map((e) => [e.playerId, e.before, e.after])).toEqual(expect.arrayContaining([
      [id, { decision: null }, { decision: 'confirmed', movedToSstz: true }],
      [id, { decision: 'confirmed' }, { decision: null }],
      [id, { decision: null }, { decision: 'rejected' }],
    ]));
    expect(JSON.stringify(entries)).not.toContain('900001');
    expect(JSON.stringify(entries)).not.toContain('Vlček');
  });

  it('DET-008 AC7: a number no longer among the people is 409 CONFLICT unless typed; invalid input is 400; a repeat is safe', async () => {
    const id = await found(active);
    const stale = await decide(id, { decision: 'confirmed', number: '123', sstz: true });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ code: 'CONFLICT', field: 'number' });
    for (const body of [{ decision: 'confirmed', number: '12345678901' }, { decision: 'confirmed', number: '1a' }, { decision: 'maybe' }, {}]) {
      expect((await decide(id, body)).status, JSON.stringify(body)).toBe(400);
    }
    const requestId = randomUUID();
    const body = { decision: 'confirmed', number: '900001', sstz: true };
    expect((await call('PUT', `/${id}/decision`, body, owner, requestId)).status).toBe(200);
    expect((await call('PUT', `/${id}/decision`, body, owner, requestId)).status).toBe(200);
    expect((await decide(id, { decision: 'rejected' })).status).toBe(409);
    expect((await call('PUT', `/${id}/decision`, body, '')).status).toBe(401);
    expect((await call('PUT', `/${id}/decision`, body, stranger)).status).toBe(403);
    expect((await call('PUT', `/${randomUUID()}/decision`, body)).status).toBe(404);
  });

  it('DET-011 AC1, AC3: anyone can be confirmed by hand, with or without a number; a typed number is not looked up', async () => {
    const none = await register(t.db, 'Peter Novák');
    expect((await decide(none, { decision: 'confirmed', sstz: false })).status).toBe(200);
    expect(await rowOf(none)).toMatchObject({ decision: 'confirmed', decidedNumbers: [], memberState: 'off', verification: 'licence_unknown', group: 'confirmed' });
    await decide(none, { decision: null });
    await call('PUT', `/${none}/licence`, { override: true });
    await decide(none, { decision: 'confirmed', number: '4242', typed: true, sstz: true });
    expect(await rowOf(none)).toMatchObject({ decidedNumbers: ['4242'], memberState: 'sstz', licence: { status: 'active', byHand: true } });

    const several = await found(active, { number: '900003', licenceUntil: '2027-06-30' });
    await decide(several, { decision: 'confirmed', number: '900003', sstz: true });
    expect(await rowOf(several)).toMatchObject({ decidedNumbers: ['900003'], memberState: 'sstz' });
  });

  it('DET-008 AC1: a button that no longer says the truth changes nothing', async () => {
    const id = await found(active);
    const stale = await decide(id, { decision: 'confirmed', number: '900001', sstz: false });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ code: 'CONFLICT', field: 'sstz' });
    expect(await rowOf(id)).toMatchObject({ decision: null, memberState: 'off' });
  });

  it('DET-008 AC2: a "Klub" player whose decision is asked again is in "Na kontrolu"; a confirmed "SSTZ" one keeps it', async () => {
    const id = await found(expired);
    await t.db.update(players).set({ memberState: 'club', clubPlayer: true }).where(eq(players.id, id));
    await decide(id, { decision: 'rejected' });
    await call('POST', `/${id}/check`);
    await harness(t.db, people(expired, active)).drive();
    expect(await rowOf(id)).toMatchObject({ decision: null, group: 'to_check' });

    await t.db.update(players).set({ memberState: 'sstz', clubPlayer: false }).where(eq(players.id, id));
    await decide(id, { decision: 'confirmed', number: '900002', sstz: false });
    await call('POST', `/${id}/check`);
    await harness(t.db, people({ number: '900002', licenceUntil: '2027-06-30' })).drive();
    expect(await rowOf(id)).toMatchObject({ decision: 'confirmed', group: 'confirmed' });
  });

  it('DET-008 AC3: taking back is refused by the state\'s own rules, and then nothing changes', async () => {
    const id = await found(active);
    await decide(id, { decision: 'confirmed', number: '900001', sstz: true });
    const [division] = await t.db.insert(divisions).values({ id: randomUUID(), tournamentId: tid, name: 'SSTZ muži', pool: 'sstz', stage: 'playoffs', groupSize: 4, qualifiersCount: 2 }).returning();
    await t.db.update(players).set({ divisionId: division!.id }).where(eq(players.id, id));
    const no = await decide(id, { decision: null });
    expect(no.status).toBe(409);
    expect(await no.json()).toMatchObject({ code: 'INVALID_STATE', field: 'state' });
    expect(await rowOf(id)).toMatchObject({ decision: 'confirmed', memberState: 'sstz' });
  });
});
