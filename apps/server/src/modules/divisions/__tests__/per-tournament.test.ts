import { randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { Hono } from 'hono';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createConsoleSessionMiddleware } from '../../../lib/admin-middleware.js';
import type { Db } from '../../../lib/db.js';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createAuth } from '../../auth/auth.js';
import { user } from '../../auth/schema.js';
import { tournaments } from '../../tournament/schema.js';
import { players } from '../../registration/schema.js';
import { divisions } from '../schema.js';
import { groups, groupMemberships } from '../group-schema.js';
import { createDivisionsRoutes } from '../routes.js';

/** Fresh secrets per run: no fixed password in the repository. */
const secret = () => `s-${randomUUID()}`;
const send = (method: string, body: unknown) => ({ method, headers: { 'content-type': 'application/json', 'x-request-id': randomUUID() }, body: JSON.stringify(body) });
const post = (body: unknown = {}) => send('POST', body);

const NAMES = ['Jozef Horváth', 'Mária Kováčová', 'Peter Novák', 'Lucia Szabová', 'Martin Tóth', 'Zuzana Balážová'];

describe('Divisions and groups per tournament (ADM-011 items 3 and 4, #1027)', () => {
  let db: Db;
  let cleanup: () => Promise<void>;
  let auth: ReturnType<typeof createAuth>;
  /** The console as #1026 mounts it: the session middleware, then the divisions router under the tournament id. */
  let consoleApp: Hono;
  let ownerA = '';
  let platformAdmin = '';
  const t = { a: '', b: '' };
  /** Per tournament: a division in the pool with four players, one group holding two of them. */
  const div = { a: '', b: '' };
  const grp = { a: '', b: '' };
  const ps: { a: string[]; b: string[] } = { a: [], b: [] };

  async function account(label: string, role: 'organiser' | 'platform_admin'): Promise<{ id: string; cookie: string }> {
    const email = `${label}.${randomUUID().slice(0, 8)}@example.test`;
    const password = secret();
    await auth.api.signUpEmail({ body: { email, password, name: 'Jana Kováčová' }, asResponse: false });
    await db.update(user).set({ role, emailVerified: true, approvalStatus: 'approved' }).where(eq(user.email, email));
    const res = await auth.api.signInEmail({ body: { email, password }, asResponse: true });
    const cookie = res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    const [row] = await db.select({ id: user.id }).from(user).where(eq(user.email, email));
    return { id: row!.id, cookie };
  }

  async function build(key: 'a' | 'b', ownerId: string) {
    t[key] = randomUUID().replace(/-/g, '').slice(0, 10);
    await db.insert(tournaments).values({ id: t[key], name: 'Pohár Kováčovej', date: '2026-12-29', venue: 'Telocvičňa', status: 'Draft', settings: '{}', refereePinHash: 'x', ownerId });
    div[key] = `div-${randomUUID()}`;
    await db.insert(divisions).values({ id: div[key], tournamentId: t[key], name: 'Muži', groupSize: 2 });
    const rows = await db
      .insert(players)
      .values(NAMES.slice(0, 4).map((name, i) => ({ tournamentId: t[key], name, age: 20 + i, sex: 'M', status: 'active' as const, source: 'admin' as const, divisionId: div[key], personalTokenHash: randomUUID() })))
      .returning({ id: players.id });
    ps[key] = rows.map((r) => r.id);
    grp[key] = `grp-${randomUUID()}`;
    await db.insert(groups).values({ id: grp[key], divisionId: div[key], name: 'A' });
    await db.insert(groupMemberships).values([
      { id: randomUUID(), groupId: grp[key], playerId: ps[key][0]!, position: 1, preAssigned: true },
      { id: randomUUID(), groupId: grp[key], playerId: ps[key][1]!, position: 2, preAssigned: true },
    ]);
  }

  const asA = (path: string, init: RequestInit = {}) =>
    consoleApp.request(`/api/admin/t/${t.a}/divisions${path}`, { ...init, headers: { ...(init.headers as Record<string, string>), cookie: ownerA } });

  /** Everything about tournament B that a refused request must leave as it was. */
  async function snapshotB() {
    return {
      divisions: await db.select().from(divisions).where(eq(divisions.tournamentId, t.b)),
      groups: await db.select().from(groups).where(eq(groups.divisionId, div.b)),
      memberships: await db.select().from(groupMemberships).where(inArray(groupMemberships.playerId, ps.b)),
      players: await db.select().from(players).where(eq(players.tournamentId, t.b)),
    };
  }

  beforeAll(async () => {
    ({ db, cleanup } = await createTestDatabase());
    auth = createAuth(db);
    consoleApp = new Hono()
      .use('*', createConsoleSessionMiddleware(auth) as never)
      .route('/api/admin/t/:tournamentId/divisions', createDivisionsRoutes(db)) as unknown as Hono;
    const a = await account('jana.kovacova', 'organiser');
    const b = await account('peter.horvath', 'organiser');
    ownerA = a.cookie;
    platformAdmin = (await account('admin.jedna', 'platform_admin')).cookie;
    await build('a', a.id);
    await build('b', b.id);
  });

  afterAll(async () => {
    await cleanup();
  });

  it('ADM-011 AC3: the divisions list shows the chosen tournament\'s divisions only, whatever the query says', async () => {
    for (const query of ['', `?tournamentId=${t.b}`]) {
      const res = await asA(query);
      expect(res.status).toBe(200);
      expect(((await res.json()) as Array<{ id: string }>).map((d) => d.id)).toEqual([div.a]);
    }
  });

  it('ADM-011 AC3: a new division joins the chosen tournament even when the body names another', async () => {
    const id = `div-${randomUUID()}`;
    const res = await asA('', post({ id, name: 'Ženy', tournamentId: t.b }));
    expect(res.status).toBe(201);
    const [row] = await db.select().from(divisions).where(eq(divisions.id, id));
    expect(row!.tournamentId).toBe(t.a);
    await db.delete(divisions).where(eq(divisions.id, id));
  });

  it('ADM-011 AC3: the split suggestion and its acceptance use the chosen tournament\'s players only', async () => {
    const suggestion = await asA(`/suggestion?includeAssigned=true&tournamentId=${t.b}`);
    expect(suggestion.status).toBe(200);
    const text = await suggestion.text();
    for (const id of ps.b) expect(text).not.toContain(id);
    // Accepting another tournament's player is refused and changes nothing.
    const before = await snapshotB();
    const res = await asA('/suggestion/accept', post({ assignments: [{ playerId: ps.b[2], divisionId: div.a }] }));
    expect(res.status).toBe(404);
    expect(await snapshotB()).toEqual(before);
  });

  it('ADM-011 AC4: another tournament\'s division id in the path is 404 NOT_FOUND, the same as an unknown id, and nothing changes', async () => {
    const before = await snapshotB();
    const unknown = await asA(`/div-${randomUUID()}/groups`);
    expect(unknown.status).toBe(404);
    const refusals: Array<[string, RequestInit | undefined]> = [
      [`/${div.b}/groups`, undefined],
      [`/${div.b}/group-sizes`, undefined],
      [`/${div.b}`, send('PATCH', { name: 'Zmenené' })],
      [`/${div.b}`, send('DELETE', {})],
      [`/${div.b}/draw`, post({ seed: 7 })],
      [`/${div.b}/start`, post({ seed: 7 })],
      [`/${div.b}/lock`, post({})],
      [`/${div.b}/stage`, send('PATCH', { stage: 'started' })],
      [`/${div.b}/pin-group`, post({ groupId: grp.b, pinned: true })],
    ];
    for (const [path, init] of refusals) {
      const res = await asA(path, init);
      expect(res.status, `${init?.method ?? 'GET'} ${path}`).toBe(404);
      expect(await res.json()).toEqual({ code: 'NOT_FOUND' });
    }
    expect(await snapshotB()).toEqual(before);
  });

  it('ADM-011 AC4: another tournament\'s players, groups or divisions in the body are 404 and nothing changes in either tournament', async () => {
    const beforeB = await snapshotB();
    const beforeA = await db.select().from(groupMemberships).where(inArray(groupMemberships.playerId, ps.a));
    const refusals: Array<[string, unknown]> = [
      ['/move-players', { playerIds: [ps.b[2]], targetDivisionId: div.a }],
      ['/move-players', { playerIds: [ps.a[2]], targetDivisionId: div.b }],
      ['/move-players', { playerIds: [ps.a[2]], targetDivisionId: div.a, targetGroupId: grp.b }],
      ['/merge', { sourceDivisionIds: [div.b], targetDivisionId: div.a }],
      ['/split', { sourceDivisionId: div.b, newDivision: { id: `div-${randomUUID()}`, name: 'Nová' }, playerIds: [ps.b[2]] }],
      ['/split', { sourceDivisionId: div.a, newDivision: { id: `div-${randomUUID()}`, name: 'Nová' }, playerIds: [ps.b[2]] }],
      ['/swap', { player1Id: ps.a[0], player2Id: ps.b[0] }],
      ['/move', { playerId: ps.a[2], targetGroupId: grp.b }],
      ['/move', { playerId: ps.b[2], targetGroupId: grp.a }],
      [`/${div.a}/place-player`, { playerId: ps.b[2], groupId: grp.a }],
      [`/${div.a}/place-player`, { playerId: ps.a[2], groupId: grp.b }],
      [`/${div.a}/pin-player`, { playerId: ps.b[0], pinned: true }],
      [`/${div.a}/pin-group`, { groupId: grp.b, pinned: true }],
    ];
    for (const [path, body] of refusals) {
      const res = await asA(path, post(body));
      expect(res.status, `${path} ${JSON.stringify(body)}`).toBe(404);
    }
    expect(await snapshotB()).toEqual(beforeB);
    expect(await db.select().from(groupMemberships).where(inArray(groupMemberships.playerId, ps.a))).toEqual(beforeA);
  });

  it('ADM-011 AC3: within its own tournament the same requests work: a player is placed and the groups board shows only that tournament\'s players', async () => {
    const placed = await asA(`/${div.a}/place-player`, post({ playerId: ps.a[2], groupId: grp.a }));
    expect(placed.status).toBe(200);
    const board = await asA(`/${div.a}/groups`);
    expect(board.status).toBe(200);
    const text = await board.text();
    expect(text).toContain(ps.a[2]!);
    for (const id of ps.b) expect(text).not.toContain(id);
  });

  it('ADM-011 AC4: an organiser cannot reach another owner\'s tournament (403); a platform admin can', async () => {
    const foreign = await consoleApp.request(`/api/admin/t/${t.b}/divisions`, { headers: { cookie: ownerA } });
    expect(foreign.status).toBe(403);
    const asAdmin = await consoleApp.request(`/api/admin/t/${t.b}/divisions`, { headers: { cookie: platformAdmin } });
    expect(asAdmin.status).toBe(200);
    expect(((await asAdmin.json()) as Array<{ id: string }>).map((d) => d.id)).toEqual([div.b]);
    expect((await consoleApp.request(`/api/admin/t/${t.a}/divisions`)).status).toBe(401);
  });
});
