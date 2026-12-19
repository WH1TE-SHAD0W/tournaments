import { createHash, randomUUID } from 'node:crypto';
import { and, eq, ne } from 'drizzle-orm';
import { Hono } from 'hono';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../app.js';
import { createConsoleSessionMiddleware } from '../../../lib/admin-middleware.js';
import type { Db } from '../../../lib/db.js';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createAuth } from '../../auth/auth.js';
import { user } from '../../auth/schema.js';
import { tournaments } from '../../tournament/schema.js';
import { players } from '../schema.js';
import { hashPersonalToken } from '../service.js';
import { createRegistrationRoutes } from '../routes.js';

/** Fresh secrets per run: no fixed password, key or token in the repository. */
const secret = () => `s-${randomUUID()}`;
const sha = (v: string) => createHash('sha256').update(v).digest('hex');
const json = (body: unknown) => ({ method: 'POST', headers: { 'content-type': 'application/json', 'x-request-id': randomUUID() }, body: JSON.stringify(body) });
const patch = (body: unknown) => ({ ...json(body), method: 'PATCH' });

describe('Registration and players per tournament (REG-001 item 5, REG-003 item 5, ADM-011 items 3 and 4, #1027)', () => {
  let db: Db;
  let cleanup: () => Promise<void>;
  let auth: ReturnType<typeof createAuth>;
  /** The console as #1026 mounts it: the session middleware, then the players router under the tournament id. */
  let consoleApp: Hono;
  /** The whole app, for the public routes under `/api/public/t/<id>/…`. */
  let app: ReturnType<typeof createApp>;
  const keyA = secret();
  const keyB = secret();
  const tokenA = secret();
  const tokenB = secret();
  let ownerA = '';
  let ownerB = '';
  let ownerBId = '';
  let platformAdmin = '';
  const ids = { a: '', b: '' };
  const playerA = { id: '' };
  const playerB = { id: '' };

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

  /** A tournament whose window is open (a stored marker) or closed (`null`). */
  async function tournament(ownerId: string, key: string | null): Promise<string> {
    const id = randomUUID().replace(/-/g, '').slice(0, 10);
    await db.insert(tournaments).values({
      id, name: 'Pohár Kováčovej', date: '2026-12-29', venue: 'Telocvičňa', status: 'Draft',
      settings: '{}', registrationKeyHash: key === null ? null : sha(key), refereePinHash: 'x', ownerId,
    });
    return id;
  }

  const asOwnerA = (path: string, init: RequestInit = {}) =>
    consoleApp.request(`/api/admin${path}`, { ...init, headers: { ...(init.headers as Record<string, string>), cookie: ownerA } });

  beforeAll(async () => {
    ({ db, cleanup } = await createTestDatabase());
    auth = createAuth(db);
    app = createApp({ db });
    consoleApp = new Hono()
      .use('*', createConsoleSessionMiddleware(auth) as never)
      .route('/api/admin/t/:tournamentId/players', createRegistrationRoutes(db)) as unknown as Hono;
    const a = await account('jana.kovacova', 'organiser');
    const b = await account('peter.horvath', 'organiser');
    ownerA = a.cookie;
    ownerB = b.cookie;
    ownerBId = b.id;
    platformAdmin = (await account('admin.jedna', 'platform_admin')).cookie;
    ids.a = await tournament(a.id, keyA);
    ids.b = await tournament(b.id, keyB);
    const [pa] = await db.insert(players).values({ tournamentId: ids.a, name: 'Mária Kováčová', age: 30, sex: 'F', status: 'active', source: 'admin', personalTokenHash: hashPersonalToken(tokenA) }).returning();
    const [pb] = await db.insert(players).values({ tournamentId: ids.b, name: 'Mária Kováčová', age: 30, sex: 'F', status: 'pending', source: 'qr', personalTokenHash: hashPersonalToken(tokenB) }).returning();
    playerA.id = pa!.id;
    playerB.id = pb!.id;
  });

  afterAll(async () => {
    await cleanup();
  });

  it('REG-001 AC5: each tournament has its own window: one tournament\'s closed window does not close another\'s form', async () => {
    const own = await app.request(`/api/public/t/${ids.a}/register`);
    expect(own.status).toBe(200);
    expect(await own.json()).toEqual({ open: true, fields: { phone: false, email: false } });
    // A closed window on C, while A stays open: C's form is the closed page, its submission refused.
    const closedId = await tournament(ownerBId, null);
    expect(await (await app.request(`/api/public/t/${closedId}/register`)).json()).toEqual({ open: false, fields: { phone: false, email: false } });
    const body = { name: 'Ján Mrkvička', age: 25, sex: 'M', cfTurnstileToken: 'test-valid-turnstile-token' };
    const refused = await app.request(`/api/public/t/${closedId}/register`, json(body));
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ code: 'REGISTRATION_CLOSED' });
    expect(await db.select().from(players).where(eq(players.name, 'Ján Mrkvička'))).toHaveLength(0);
    // An unknown tournament is not found and reveals nothing.
    expect((await app.request('/api/public/t/neznamy123/register')).status).toBe(404);
  });

  it('REG-001 AC5: a tournament\'s form registers into that tournament only, and an old key of another tournament is ignored', async () => {
    const body = { name: 'Ján Mrkvička', age: 25, sex: 'M', cfTurnstileToken: 'test-valid-turnstile-token' };
    const ok = await app.request(`/api/public/t/${ids.b}/register`, json({ ...body, t: keyA }));
    expect(ok.status).toBe(201);
    const answer = (await ok.json()) as { player: { id: string }; personalToken: string; tournamentId: string };
    // REG-003 item 1: the answer names the tournament the personal link lives under.
    expect(answer.tournamentId).toBe(ids.b);
    const [row] = await db.select().from(players).where(eq(players.id, answer.player.id));
    expect(row!.tournamentId).toBe(ids.b);
    // The new link works under B only.
    expect((await app.request(`/api/public/t/${ids.b}/player?token=${answer.personalToken}`)).status).toBe(200);
    expect((await app.request(`/api/public/t/${ids.a}/player?token=${answer.personalToken}`)).status).toBe(404);
  });

  it('REG-003 AC5: a personal link works only under its own tournament; elsewhere it is the same 404 as an unknown token', async () => {
    const own = await app.request(`/api/public/t/${ids.a}/player?token=${tokenA}`);
    expect(own.status).toBe(200);
    expect(((await own.json()) as { player: { name: string } }).player.name).toBe('Mária Kováčová');
    const elsewhere = await app.request(`/api/public/t/${ids.b}/player?token=${tokenA}`);
    const unknown = await app.request(`/api/public/t/${ids.b}/player?token=${secret()}`);
    expect(elsewhere.status).toBe(404);
    expect(unknown.status).toBe(404);
    expect(await elsewhere.text()).toBe(await unknown.text());
    expect((await app.request(`/api/public/t/neznamy123/player?token=${tokenA}`)).status).toBe(404);
  });

  it('ADM-011 AC3: the players list, its search and the duplicate pairs show the chosen tournament\'s players only', async () => {
    const list = await asOwnerA(`/t/${ids.a}/players`);
    expect(list.status).toBe(200);
    const listed = ((await list.json()) as { players: Array<{ id: string }> }).players.map((p) => p.id);
    expect(listed).toContain(playerA.id);
    expect(listed).not.toContain(playerB.id);
    const search = ((await (await asOwnerA(`/t/${ids.a}/players?q=Kovac`)).json()) as { players: Array<{ id: string }> }).players;
    expect(search.map((p) => p.id)).toEqual([playerA.id]);
    // The same name, age and sex in two tournaments is no duplicate pair (REG-004 within one tournament).
    const pairs = (await (await asOwnerA(`/t/${ids.a}/players/duplicates`)).json()) as { pairs: unknown[] };
    expect(pairs.pairs).toEqual([]);
  });

  it('ADM-011 AC3: a player added by hand joins the chosen tournament, and the duplicate check looks only there', async () => {
    const res = await asOwnerA(`/t/${ids.a}/players`, json({ name: 'Mária Kováčová', age: 30, sex: 'F' }));
    expect(res.status).toBe(201);
    const { player } = (await res.json()) as { player: { id: string; isDuplicate: boolean } };
    const [row] = await db.select().from(players).where(eq(players.id, player.id));
    expect(row!.tournamentId).toBe(ids.a);
    // Flagged against A's Mária only; B's identical player is not counted.
    expect(player.isDuplicate).toBe(true);
    const pairs = (await (await asOwnerA(`/t/${ids.a}/players/duplicates`)).json()) as { pairs: Array<{ a: { id: string }; b: { id: string } }> };
    expect(pairs.pairs).toHaveLength(1);
    expect([pairs.pairs[0]!.a.id, pairs.pairs[0]!.b.id].sort()).toEqual([playerA.id, player.id].sort());
    await db.delete(players).where(eq(players.id, player.id));
  });

  it('ADM-011 AC3: an import previews against and saves into the chosen tournament only', async () => {
    const content = 'meno,vek,pohlavie\nMária Kováčová,30,F\nEva Hudáková,40,F\n';
    const preview = await asOwnerA(`/t/${ids.a}/players/import/preview`, json({ content }));
    expect(preview.status).toBe(200);
    const rows = ((await preview.json()) as { rows: Array<{ status: string; matchesPlayerId?: string }> }).rows;
    expect(rows[0]).toMatchObject({ status: 'possible_duplicate', matchesPlayerId: playerA.id });
    expect(rows[1]).toMatchObject({ status: 'valid' });
    const saved = await asOwnerA(`/t/${ids.a}/players/import/execute`, json({ content }));
    expect(saved.status).toBe(201);
    const eva = await db.select().from(players).where(eq(players.name, 'Eva Hudáková'));
    expect(eva.map((p) => p.tournamentId)).toEqual([ids.a]);
    // Tidy up the two imported rows; A's own player stays.
    await db.delete(players).where(and(eq(players.tournamentId, ids.a), ne(players.id, playerA.id)));
  });

  it('ADM-011 AC4: an organiser\'s request about a tournament they do not own is 403 FORBIDDEN, an unknown id 404 (owner\'s answer, 2026-12-18)', async () => {
    const foreign = await asOwnerA(`/t/${ids.b}/players`);
    const unknown = await asOwnerA('/t/neznamy123/players');
    expect(foreign.status).toBe(403);
    expect(unknown.status).toBe(404);
    expect(await foreign.json()).toEqual({ code: 'FORBIDDEN' });
    // Writes too: nothing is created in B.
    const before = await db.select().from(players).where(eq(players.tournamentId, ids.b));
    expect((await asOwnerA(`/t/${ids.b}/players`, json({ name: 'Peter Novák', age: 30, sex: 'M' }))).status).toBe(403);
    expect(await db.select().from(players).where(eq(players.tournamentId, ids.b))).toHaveLength(before.length);
    // Without a session: 401.
    expect((await consoleApp.request(`/api/admin/t/${ids.a}/players`)).status).toBe(401);
  });

  it('ADM-011 AC4: under its own tournament, another tournament\'s player id is not found: edit, withdraw, accept, merge and delete change nothing', async () => {
    const [before] = await db.select().from(players).where(eq(players.id, playerB.id));
    const base = `/t/${ids.a}/players`;
    expect((await asOwnerA(`${base}/${playerB.id}`, patch({ name: 'Zmenené Meno' }))).status).toBe(404);
    expect((await asOwnerA(`${base}/${playerB.id}/withdraw`, json({}))).status).toBe(404);
    expect((await asOwnerA(`${base}/${playerB.id}/accept`, json({}))).status).toBe(404);
    expect((await asOwnerA(`${base}/merge`, json({ keepId: playerA.id, removeId: playerB.id }))).status).toBe(404);
    // The real version of B's record: the refusal is about the tournament, not a stale version.
    expect((await asOwnerA(`${base}/${playerB.id}/delete`, json({ version: before!.updatedAt.toISOString() }))).status).toBe(404);
    const [after] = await db.select().from(players).where(eq(players.id, playerB.id));
    expect(after).toEqual(before);
  });

  it('ADM-011 AC4: the owner and a platform admin reach a tournament; the owner of the other one does not', async () => {
    const asB = await consoleApp.request(`/api/admin/t/${ids.b}/players`, { headers: { cookie: ownerB } });
    expect(asB.status).toBe(200);
    expect(((await asB.json()) as { players: Array<{ id: string }> }).players.map((p) => p.id)).toContain(playerB.id);
    const asAdmin = await consoleApp.request(`/api/admin/t/${ids.b}/players`, { headers: { cookie: platformAdmin } });
    expect(asAdmin.status).toBe(200);
    // B's owner accepts B's pending player; A's owner could not (previous test).
    const accepted = await consoleApp.request(`/api/admin/t/${ids.b}/players/${playerB.id}/accept`, { ...json({}), headers: { ...json({}).headers, cookie: ownerB } });
    expect(accepted.status).toBe(200);
    expect(await accepted.json()).toEqual({ player: { id: playerB.id, status: 'active' } });
  });

  it('ADM-011 AC3, AC4: through the app\'s console mount (/api/admin/t/<id>/…) an organiser reaches the players and divisions of their own tournament only', async () => {
    const at = (path: string, cookie: string) => app.request(path, { headers: { cookie } });
    const own = await at(`/api/admin/t/${ids.a}/players`, ownerA);
    expect(own.status).toBe(200);
    expect(((await own.json()) as { players: Array<{ id: string }> }).players.map((p) => p.id)).toEqual([playerA.id]);
    expect((await at(`/api/admin/t/${ids.a}/divisions`, ownerA)).status).toBe(200);
    for (const path of [`/api/admin/t/${ids.b}/players`, `/api/admin/t/${ids.b}/divisions`]) {
      const res = await at(path, ownerA);
      expect(res.status, path).toBe(403);
      expect(await res.json()).toEqual({ code: 'FORBIDDEN' });
    }
    expect((await at(`/api/admin/t/${ids.b}/players`, platformAdmin)).status).toBe(200);
  });
});
