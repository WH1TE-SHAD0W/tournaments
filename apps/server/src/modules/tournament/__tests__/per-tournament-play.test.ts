import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDatabase, type TestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { createAuth } from '../../auth/auth.js';
import { user } from '../../auth/schema.js';
import { tournaments } from '../schema.js';
import { divisions } from '../../divisions/schema.js';
import { tables } from '../../tables/schema.js';
import { issueFlags, matches } from '../../scoring/schema.js';
import { auditEntries } from '../../audit/schema.js';
import { auditService } from '../../audit/service.js';

/**
 * #1028 (ADM-011 items 3 and 5, DSH-001 item 5): tables, flags, playoffs, exports, takeover and the audit log act
 * on the route's tournament, and a second tournament's rows stay apart. Two organisers, each owning one tournament.
 */

type Db = TestDatabase['db'];

/** Sign up and sign in with a password made for this run (never a literal). */
async function signIn(db: Db, email: string, role: 'platform_admin' | 'organiser'): Promise<{ cookie: string; id: string }> {
  const auth = createAuth(db);
  const password = randomUUID();
  await auth.api.signUpEmail({ body: { email, password, name: 'Test User' }, asResponse: false });
  await db.update(user).set({ role, emailVerified: true, approvalStatus: 'approved' }).where(eq(user.email, email));
  const res = await auth.api.signInEmail({ body: { email, password }, asResponse: true });
  const [row] = await db.select({ id: user.id }).from(user).where(eq(user.email, email));
  return { cookie: res.headers.get('set-cookie') || '', id: row!.id };
}

const A = 'zimny';
const B = 'jarny';
const ids = { matchA: randomUUID(), matchB: randomUUID(), flagA: randomUUID(), flagB: randomUUID() };

async function seed(db: Db, ownerA: string, ownerB: string) {
  await db.insert(tournaments).values([
    { id: A, ownerId: ownerA, name: 'Zimný turnaj', date: '2026-12-29', venue: 'Žilina', status: 'Running', settings: '{}', registrationKeyHash: 'h', refereePinHash: 'h', pinVersion: 1 },
    { id: B, ownerId: ownerB, name: 'Jarný turnaj', date: '2027-04-10', venue: 'Košice', status: 'Running', settings: '{}', registrationKeyHash: 'h', refereePinHash: 'h', pinVersion: 1 },
  ]);
  await db.insert(divisions).values([
    { id: 'd-a', tournamentId: A, name: 'Muži 18–35', stage: 'group_stage' },
    { id: 'd-b', tournamentId: B, name: 'Ženy', stage: 'group_stage' },
  ]);
  await db.insert(tables).values([
    { id: 't-a', tournamentId: A, label: '1' },
    { id: 't-b', tournamentId: B, label: '1' },
  ]);
  await db.insert(matches).values([
    { id: ids.matchA, divisionId: 'd-a', round: 1, tableId: 't-a' },
    { id: ids.matchB, divisionId: 'd-b', round: 1, tableId: 't-b' },
  ]);
  await db.insert(issueFlags).values([
    { id: ids.flagA, kind: 'dispute', refereeName: 'Peter Novák', tableId: 't-a', matchId: ids.matchA },
    { id: ids.flagB, kind: 'table_problem', refereeName: 'Martin Tóth', tableId: 't-b', matchId: null },
  ]);
}

let t: TestDatabase;
let app: ReturnType<typeof createApp>;
let ownerA: { cookie: string; id: string };
let ownerB: { cookie: string; id: string };

beforeEach(async () => {
  t = await createTestDatabase();
  app = createApp({ db: t.db });
  ownerA = await signIn(t.db, 'organizator.a@example.test', 'organiser');
  ownerB = await signIn(t.db, 'organizator.b@example.test', 'organiser');
  await seed(t.db, ownerA.id, ownerB.id);
});
afterEach(async () => {
  await t.cleanup();
});

function call(who: { cookie: string }, method: string, path: string, body?: unknown) {
  const headers: Record<string, string> = { cookie: who.cookie, 'x-request-id': randomUUID() };
  if (body !== undefined) headers['content-type'] = 'application/json';
  return app.request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

describe('ADM-011 AC3: tables, flags, playoffs, exports and takeover act on the route\'s tournament (#1028)', () => {
  it('ADM-011 AC3: the tables list and board show the tournament\'s own tables; another tournament\'s table is 404 to change; a new table lands in the route\'s tournament', async () => {
    const list = await call(ownerA, 'GET', `/api/admin/t/${A}/tables`);
    expect(list.status).toBe(200);
    expect(((await list.json()) as Array<{ id: string }>).map((x) => x.id)).toEqual(['t-a']);

    const board = await call(ownerA, 'GET', `/api/admin/t/${A}/tables/board`);
    expect(board.status).toBe(200);
    expect(((await board.json()) as { tables: Array<{ id: string }> }).tables.map((x) => x.id)).toEqual(['t-a']);

    // Owner A cannot reach B at all (403), and B's table under A's id is unknown (404).
    expect((await call(ownerA, 'GET', `/api/admin/t/${B}/tables`)).status).toBe(403);
    expect((await call(ownerA, 'PATCH', `/api/admin/t/${A}/tables/t-b`, { label: '9' })).status).toBe(404);
    expect((await call(ownerA, 'DELETE', `/api/admin/t/${A}/tables/t-b`)).status).toBe(404);
    const [tb] = await t.db.select().from(tables).where(eq(tables.id, 't-b'));
    expect(tb!.label).toBe('1');
    expect((await call(ownerA, 'PATCH', `/api/admin/t/${A}/tables/t-a`, { label: '2' })).status).toBe(200);

    const created = await call(ownerA, 'POST', `/api/admin/t/${A}/tables`, { label: '3', tournamentId: B });
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: string };
    const [row] = await t.db.select().from(tables).where(eq(tables.id, id));
    expect(row!.tournamentId).toBe(A);
  });

  it('ADM-011 AC3: open flags are the tournament\'s own; another tournament\'s flag is 404 to resolve', async () => {
    const list = await call(ownerA, 'GET', `/api/admin/t/${A}/flags`);
    expect(list.status).toBe(200);
    expect(((await list.json()) as { flags: Array<{ id: string }> }).flags.map((f) => f.id)).toEqual([ids.flagA]);
    const listB = await call(ownerB, 'GET', `/api/admin/t/${B}/flags`);
    expect(((await listB.json()) as { flags: Array<{ id: string }> }).flags.map((f) => f.id)).toEqual([ids.flagB]);

    expect((await call(ownerA, 'POST', `/api/admin/t/${A}/flags/${ids.flagB}/resolve`)).status).toBe(404);
    const [fb] = await t.db.select().from(issueFlags).where(eq(issueFlags.id, ids.flagB));
    expect(fb!.resolvedAt).toBeNull();
    expect((await call(ownerA, 'POST', `/api/admin/t/${A}/flags/${ids.flagA}/resolve`)).status).toBe(200);
  });

  it('ADM-011 AC3: playoffs, division exports and a takeover of another tournament\'s division or match are 404; the matches export holds the tournament\'s own matches', async () => {
    expect((await call(ownerA, 'GET', `/api/admin/t/${A}/playoffs/d-b/qualifiers`)).status).toBe(404);
    expect((await call(ownerA, 'GET', `/api/admin/t/${A}/playoffs/d-b/group-stage`)).status).toBe(404);
    expect((await call(ownerA, 'GET', `/api/admin/t/${A}/playoffs/d-a/group-stage`)).status).toBe(200);
    expect((await call(ownerA, 'GET', `/api/admin/t/${A}/export/divisions/d-b/placings.csv`)).status).toBe(404);
    expect((await call(ownerA, 'GET', `/api/admin/t/${A}/export/divisions/d-b/results.pdf`)).status).toBe(404);
    expect((await call(ownerA, 'POST', `/api/admin/t/${A}/matches/${ids.matchB}/takeover`, { version: 1, deviceId: randomUUID() })).status).toBe(404);

    const csv = await call(ownerA, 'GET', `/api/admin/t/${A}/export/matches.csv`);
    expect(csv.status).toBe(200);
    const text = await csv.text();
    expect(text).toContain('Muži 18–35');
    expect(text).not.toContain('Ženy');
  });
});

describe('ADM-011 AC5: audit entries carry their tournament; the log reads one tournament (#1028)', () => {
  it('ADM-011 AC5: entries are written with the tournament of the route, the match or the player; each tournament\'s log holds only its own', async () => {
    expect((await call(ownerA, 'POST', `/api/admin/t/${A}/tables`, { label: '5' })).status).toBe(201);
    expect((await call(ownerB, 'POST', `/api/admin/t/${B}/tables`, { label: '5' })).status).toBe(201);
    // Derived from the match when no tournament is passed; a platform entry (no match, no player) has none.
    await auditService.record(t.db, { who: 'admin', what: 'test.match_entry', matchId: ids.matchB });
    await auditService.record(t.db, { who: 'system', what: 'test.platform_entry' });

    const rows = await t.db.select({ what: auditEntries.what, tournamentId: auditEntries.tournamentId }).from(auditEntries);
    expect(rows).toEqual(expect.arrayContaining([
      { what: 'table.create', tournamentId: A },
      { what: 'table.create', tournamentId: B },
      { what: 'test.match_entry', tournamentId: B },
      { what: 'test.platform_entry', tournamentId: null },
    ]));

    const logA = (await (await call(ownerA, 'GET', `/api/admin/t/${A}/audit`)).json()) as { entries: Array<{ what: string; tournamentId: string }>; total: number };
    expect(logA.total).toBe(1);
    expect(logA.entries.map((e) => [e.what, e.tournamentId])).toEqual([['table.create', A]]);
    const logB = (await (await call(ownerB, 'GET', `/api/admin/t/${B}/audit`)).json()) as { entries: Array<{ what: string; tournamentId: string }>; total: number };
    expect(logB.entries.map((e) => e.what).sort()).toEqual(['table.create', 'test.match_entry']);
    expect(logB.entries.every((e) => e.tournamentId === B)).toBe(true);
    expect((await call(ownerA, 'GET', `/api/admin/t/${B}/audit`)).status).toBe(403);
  });
});

describe('DSH-001 AC5: public reads under /api/public/t/<id> show that tournament only (#1028)', () => {
  it('DSH-001 AC5: tournament, tables, standings, matches and bracket answer for the tournament named; another tournament\'s table is 404; an unknown id is 404', async () => {
    const tour = await app.request(`/api/public/t/${B}/tournament`);
    expect(tour.status).toBe(200);
    expect(((await tour.json()) as { name: string }).name).toBe('Jarný turnaj');

    const tablesA = (await (await app.request(`/api/public/t/${A}/tables`)).json()) as { tables: Array<{ id: string }> };
    expect(tablesA.tables.map((x) => x.id)).toEqual(['t-a']);
    expect((await app.request(`/api/public/t/${A}/tables/t-a`)).status).toBe(200);
    expect((await app.request(`/api/public/t/${A}/tables/t-b`)).status).toBe(404);

    const matchesB = (await (await app.request(`/api/public/t/${B}/matches`)).json()) as { matches: Array<{ id: string }> };
    expect(matchesB.matches.map((m) => m.id)).toEqual([ids.matchB]);

    for (const path of ['tournament', 'tables', 'standings', 'matches', 'bracket']) {
      expect((await app.request(`/api/public/t/${A}/${path}`)).status, path).toBe(200);
      expect((await app.request(`/api/public/t/neznamy/${path}`)).status, path).toBe(404);
    }
    expect((await app.request(`/api/public/t/${encodeURIComponent('zlé id;')}/tournament`)).status).toBe(400);
  });
});
