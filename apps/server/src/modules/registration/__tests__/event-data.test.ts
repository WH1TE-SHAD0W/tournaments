import { createHash, randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createConsoleSessionMiddleware } from '../../../lib/admin-middleware.js';
import type { Db } from '../../../lib/db.js';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createAuth } from '../../auth/auth.js';
import { user } from '../../auth/schema.js';
import { auditEntries } from '../../audit/schema.js';
import { auditService } from '../../audit/service.js';
import { divisions } from '../../divisions/schema.js';
import { groups, groupMemberships } from '../../divisions/group-schema.js';
import { idempotencyRequests } from '../../idempotency/schema.js';
import { createIdempotencyService, openStoredReply } from '../../idempotency/service.js';
import { matches } from '../../scoring/schema.js';
import { tournaments } from '../../tournament/schema.js';
import { players } from '../schema.js';
import { addPlayerByHand, editPlayer } from '../service.js';
import { createRegistrationRoutes } from '../routes.js';

/** Fresh secrets per run: no fixed password, key or token in the repository. */
const secret = () => `s-${randomUUID()}`;
const sha = (v: string) => createHash('sha256').update(v).digest('hex');
const post = (body: unknown, requestId = randomUUID()) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-request-id': requestId },
  body: JSON.stringify(body),
});

const PHONE = '+421 900 222 333';
const EMAIL = 'zuzana.balazova@example.test';
const OTHER_PHONE = '+421 900 444 555';

/** Every row of every table in the public schema, as text, that contains the needle. */
async function rowsContaining(db: Db, needle: string): Promise<string[]> {
  const res = await db.execute(sql`select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`);
  const hits: string[] = [];
  for (const { table_name } of res.rows as { table_name: string }[]) {
    const found = await db.execute(sql`select count(*)::int as n from ${sql.identifier(table_name)} as r where strpos(r::text, ${needle}) > 0`);
    const n = (found.rows[0] as { n: number }).n;
    if (n > 0) hits.push(`${table_name}:${n}`);
  }
  return hits;
}

/** Every value of an age, sex, phone or email key anywhere inside a JSON value. */
function eventValues(value: unknown, out: unknown[] = []): unknown[] {
  if (Array.isArray(value)) value.forEach((v) => eventValues(v, out));
  else if (value !== null && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (['age', 'sex', 'phone', 'email'].includes(k)) out.push(v);
      else eventValues(v, out);
    }
  }
  return out;
}

describe('PRV-003: age, sex, phone and email are removed after the event (#438)', () => {
  let db: Db;
  let cleanup: () => Promise<void>;
  let consoleApp: Hono;
  let owner = '';
  let stranger = '';
  const ids = { a: '', b: '' };
  const people = { zuzana: '', maria: '', lucia: '', other: '' };
  let divisionId = '';

  const asOwner = (path: string, init: RequestInit = {}) =>
    consoleApp.request(`/api/admin/t/${ids.a}/players${path}`, { ...init, headers: { ...(init.headers as Record<string, string>), cookie: owner } });

  async function account(auth: ReturnType<typeof createAuth>, label: string): Promise<{ id: string; cookie: string }> {
    const email = `${label}.${randomUUID().slice(0, 8)}@example.test`;
    const password = secret();
    await auth.api.signUpEmail({ body: { email, password, name: 'Jana Kováčová' }, asResponse: false });
    await db.update(user).set({ role: 'organiser', emailVerified: true, approvalStatus: 'approved' }).where(eq(user.email, email));
    const res = await auth.api.signInEmail({ body: { email, password }, asResponse: true });
    const cookie = res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    const [row] = await db.select({ id: user.id }).from(user).where(eq(user.email, email));
    return { id: row!.id, cookie };
  }

  async function tournament(ownerId: string, status: 'Running' | 'Completed'): Promise<string> {
    const id = randomUUID().replace(/-/g, '').slice(0, 10);
    await db.insert(tournaments).values({
      id, name: 'Pohár Kováčovej', date: '2026-12-29', venue: 'Telocvičňa', status,
      settings: '{}', registrationKeyHash: sha(secret()), refereePinHash: 'x', ownerId,
    });
    return id;
  }

  beforeAll(async () => {
    ({ db, cleanup } = await createTestDatabase());
    const auth = createAuth(db);
    consoleApp = new Hono()
      .use('*', createConsoleSessionMiddleware(auth) as never)
      .route('/api/admin/t/:tournamentId/players', createRegistrationRoutes(db)) as unknown as Hono;
    const a = await account(auth, 'jana.kovacova');
    owner = a.cookie;
    stranger = (await account(auth, 'peter.horvath')).cookie;
    ids.a = await tournament(a.id, 'Running');
    ids.b = await tournament(a.id, 'Completed');

    // Tournament A: three players added by hand (audit entries `player.add_admin` copy their data), one edited.
    const z = await addPlayerByHand(db, { name: 'Zuzana Balážová', age: 15, sex: 'F', phone: PHONE, email: EMAIL, parentConsent: true }, 'admin@example.test', false, ids.a);
    const m = await addPlayerByHand(db, { name: 'Mária Kováčová', age: 34, sex: 'F' }, 'admin@example.test', false, ids.a);
    const l = await addPlayerByHand(db, { name: 'Lucia Szabová', age: 41, sex: 'F' }, 'admin@example.test', false, ids.a);
    await editPlayer(db, z.player.id, { phone: PHONE, age: 16 }, 'admin@example.test', ids.a);
    // Tournament B: a player whose data must stay.
    const o = await addPlayerByHand(db, { name: 'Ján Mrkvička', age: 52, sex: 'M', phone: OTHER_PHONE }, 'admin@example.test', false, ids.b);
    people.zuzana = z.player.id;
    people.maria = m.player.id;
    people.lucia = l.player.id;
    people.other = o.player.id;

    // A's results: a division, a group and a finished match, and final placings.
    divisionId = `d-${randomUUID().slice(0, 8)}`;
    await db.insert(divisions).values({ id: divisionId, tournamentId: ids.a, name: 'Ženy', stage: 'playoffs' });
    await db.update(players).set({ divisionId }).where(sql`${players.id} in ${[z.player.id, m.player.id, l.player.id]}`);
    await db.insert(groups).values({ id: `${divisionId}-g`, divisionId, name: 'A', locked: true });
    await db.insert(groupMemberships).values([
      { id: `${divisionId}-m1`, groupId: `${divisionId}-g`, playerId: z.player.id, position: 1 },
      { id: `${divisionId}-m2`, groupId: `${divisionId}-g`, playerId: m.player.id, position: 2 },
    ]);
    await db.insert(matches).values({
      id: `${divisionId}-x`, divisionId, groupId: `${divisionId}-g`, round: 1,
      playerAId: z.player.id, playerBId: m.player.id, status: 'completed', winnerId: z.player.id,
    });
    await db.update(players).set({ finalPlacing: 1 }).where(eq(players.id, z.player.id));

    // An entry about several players (no player_id) and an entry about B's player.
    await auditService.record(db, {
      who: 'admin@example.test',
      what: 'division.move_players',
      after: { moved: [{ id: z.player.id, name: 'Zuzana Balážová', age: 16, sex: 'F' }, { id: o.player.id, name: 'Ján Mrkvička', age: 52 }] },
    });
    // Stored replies: one that copies Zuzana's record, one about B's player.
    const service = createIdempotencyService(db);
    await service.checkAndStore('req-zuzana', 'POST /api/x', async () => ({ status: 201, body: { player: { id: z.player.id, age: 16, email: EMAIL } } }));
    await service.checkAndStore('req-other', 'POST /api/x', async () => ({ status: 201, body: { player: { id: o.player.id, age: 52 } } }));
  });

  afterAll(async () => {
    await cleanup();
  });

  it('PRV-003 AC1: while the tournament runs the action is not offered and is refused (409); nothing changes', async () => {
    const status = await asOwner('/event-data');
    expect(status.status).toBe(200);
    expect(await status.json()).toEqual({ available: false, reason: 'tournament_not_completed', playersWithData: 3 });
    const refused = await asOwner('/event-data/remove', post({ confirm: true }));
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ code: 'INVALID_STATE', field: 'tournament' });
    const [z] = await db.select().from(players).where(eq(players.id, people.zuzana));
    expect(z).toMatchObject({ age: 16, sex: 'F', phone: PHONE, email: EMAIL });
  });

  it('PRV-003 AC1: a completed tournament with a division still in play is refused (409, divisions)', async () => {
    await db.update(tournaments).set({ status: 'Completed' }).where(eq(tournaments.id, ids.a));
    expect(await (await asOwner('/event-data')).json()).toEqual({ available: false, reason: 'divisions_not_completed', playersWithData: 3 });
    const refused = await asOwner('/event-data/remove', post({ confirm: true }));
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ code: 'INVALID_STATE', field: 'divisions' });
    expect(await rowsContaining(db, EMAIL)).not.toEqual([]);
  });

  it('PRV-003 AC1: it runs only with confirmation, and another organiser cannot reach it (403)', async () => {
    await db.update(divisions).set({ stage: 'completed' }).where(eq(divisions.id, divisionId));
    expect(await (await asOwner('/event-data')).json()).toEqual({ available: true, reason: null, playersWithData: 3 });
    for (const body of [{}, { confirm: false }, { confirm: 'true' }]) {
      expect((await asOwner('/event-data/remove', post(body))).status).toBe(400);
    }
    const foreign = await consoleApp.request(`/api/admin/t/${ids.a}/players/event-data/remove`, { ...post({ confirm: true }), headers: { ...post({}).headers, cookie: stranger } });
    expect(foreign.status).toBe(403);
    expect((await consoleApp.request(`/api/admin/t/${ids.a}/players/event-data`, { headers: { cookie: stranger } })).status).toBe(403);
    const [z] = await db.select().from(players).where(eq(players.id, people.zuzana));
    expect(z!.phone).toBe(PHONE);
  });

  it('PRV-003 AC1: confirmed, it removes every player\'s age, sex, phone and email, also from audit entries and stored replies', async () => {
    const links = () => db.select({ id: players.id, hash: players.personalTokenHash, copy: players.personalTokenEncrypted }).from(players).orderBy(players.id);
    const linksBefore = await links();
    const requestId = randomUUID();
    const res = await asOwner('/event-data/remove', post({ confirm: true }, requestId));
    expect(res.status).toBe(200);
    const answer = (await res.json()) as { players: number; auditEntries: number; storedReplies: number };
    expect(answer.players).toBe(3);
    expect(answer.auditEntries).toBeGreaterThanOrEqual(5); // three adds, one edit, the move
    expect(answer.storedReplies).toBeGreaterThanOrEqual(1);

    const own = await db.select().from(players).where(eq(players.tournamentId, ids.a));
    for (const p of own) expect(p).toMatchObject({ age: null, sex: null, phone: null, email: null });
    // PRV-003 AC2 (#1643): the link stays, with its hash and its encrypted copy.
    expect(linksBefore.every((link) => link.copy !== null)).toBe(true);
    expect(await links()).toEqual(linksBefore);
    // Her phone and email are nowhere in the database any more.
    expect(await rowsContaining(db, PHONE)).toEqual([]);
    expect(await rowsContaining(db, EMAIL)).toEqual([]);
    // The audit entries about A's players hold no age, sex, phone or email values; who and what stay.
    const about = await db.select().from(auditEntries).where(sql`${auditEntries.playerId} in ${[people.zuzana, people.maria, people.lucia]}`);
    expect(about.map((e) => e.what).sort()).toEqual(['player.add_admin', 'player.add_admin', 'player.add_admin', 'player.edit']);
    for (const e of about) expect(eventValues([e.before, e.after]).filter((v) => v !== null)).toEqual([]);
    // In the shared entry only A's player loses those values; B's player keeps them.
    const [move] = await db.select().from(auditEntries).where(eq(auditEntries.what, 'division.move_players'));
    expect((move!.after as { moved: unknown[] }).moved).toEqual([
      { id: people.zuzana, name: 'Zuzana Balážová', age: null, sex: null },
      { id: people.other, name: 'Ján Mrkvička', age: 52 },
    ]);
    // Her stored reply is cleared (the request id still answers); B's stays.
    const [hers] = await db.select().from(idempotencyRequests).where(eq(idempotencyRequests.requestId, 'req-zuzana'));
    expect(await openStoredReply(db, hers!, 'POST /api/x')).toMatchObject({ body: { cleared: true } });
    const [other] = await db.select().from(idempotencyRequests).where(eq(idempotencyRequests.requestId, 'req-other'));
    expect(await openStoredReply(db, other!, 'POST /api/x')).toMatchObject({ body: { player: { id: people.other, age: 52 } } });
    // One audit entry with counts only.
    const [entry] = await db.select().from(auditEntries).where(eq(auditEntries.what, 'players.event_data_remove'));
    expect(entry!.after).toEqual(answer);
    expect(entry!.playerId).toBeNull();
    // The same request id answers the same, and changes nothing.
    const repeat = await asOwner('/event-data/remove', post({ confirm: true }, requestId));
    expect(await repeat.json()).toEqual(answer);
    expect(await db.select().from(auditEntries).where(eq(auditEntries.what, 'players.event_data_remove'))).toHaveLength(1);
    // A new run removes nothing more.
    expect(await (await asOwner('/event-data')).json()).toEqual({ available: true, reason: null, playersWithData: 0 });
    const again = (await (await asOwner('/event-data/remove', post({ confirm: true }))).json()) as { players: number };
    expect(again.players).toBe(0);
  });

  it('PRV-003 AC1: another tournament\'s players keep their data', async () => {
    const [o] = await db.select().from(players).where(eq(players.id, people.other));
    expect(o).toMatchObject({ age: 52, sex: 'M', phone: OTHER_PHONE, tournamentId: ids.b });
    const [add] = await db.select().from(auditEntries).where(eq(auditEntries.playerId, people.other));
    expect(eventValues(add!.after)).toContain(52);
  });

  it('PRV-003 AC2: names and results stay', async () => {
    const own = await db.select().from(players).where(eq(players.tournamentId, ids.a)).orderBy(players.name);
    expect(own.map((p) => [p.name, p.status, p.divisionId, p.finalPlacing])).toEqual([
      ['Lucia Szabová', 'active', divisionId, null],
      ['Mária Kováčová', 'active', divisionId, null],
      ['Zuzana Balážová', 'active', divisionId, 1],
    ]);
    expect(await db.select().from(groupMemberships).where(eq(groupMemberships.groupId, `${divisionId}-g`))).toHaveLength(2);
    const [match] = await db.select().from(matches).where(eq(matches.id, `${divisionId}-x`));
    expect(match).toMatchObject({ status: 'completed', winnerId: people.zuzana, playerAId: people.zuzana, playerBId: people.maria });
    const list = (await (await asOwner('')).json()) as { players: Array<{ name: string }> };
    expect(list.players.map((p) => p.name).sort()).toEqual(['Lucia Szabová', 'Mária Kováčová', 'Zuzana Balážová']);
  });
});
