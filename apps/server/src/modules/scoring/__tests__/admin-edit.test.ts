import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { createAuth } from '../../auth/auth.js';
import { user } from '../../auth/schema.js';
import { tournaments } from '../../tournament/schema.js';
import { divisions } from '../../divisions/schema.js';
import { players } from '../../registration/schema.js';
import { tables } from '../../tables/schema.js';
import { auditEntries } from '../../audit/schema.js';
import { games, matches } from '../schema.js';
import { liveMatchStates } from '../live-schema.js';

/**
 * #197 (ADM-006 items 1 and 3): the admin sets any match's result through
 * `POST /api/admin/t/:tournamentId/matches/:id/edit`. Item 2 (the knock-on preview, #415) is tested in
 * `knock-on.test.ts`; the confirm and the refusal of a change that needs a reset (#429) are pinned here too.
 */

type Db = TestDatabase['db'];

/** Sign up and sign in with a password made for this run (never a literal). */
async function signIn(db: Db, email: string): Promise<{ cookie: string; id: string }> {
  const auth = createAuth(db);
  const password = randomUUID();
  await auth.api.signUpEmail({ body: { email, password, name: 'Test User' }, asResponse: false });
  await db.update(user).set({ role: 'organiser', emailVerified: true, approvalStatus: 'approved' }).where(eq(user.email, email));
  const res = await auth.api.signInEmail({ body: { email, password }, asResponse: true });
  const [row] = await db.select({ id: user.id }).from(user).where(eq(user.email, email));
  return { cookie: res.headers.get('set-cookie') || '', id: row!.id };
}

const T = 'zimny';
const OTHER = 'jarny';
const ADMIN = 'organizator.a@example.test';

let t: TestDatabase;
let app: ReturnType<typeof createApp>;
let owner: { cookie: string; id: string };
let pA: string;
let pB: string;

beforeEach(async () => {
  t = await createTestDatabase();
  app = createApp({ db: t.db });
  owner = await signIn(t.db, ADMIN);
  const other = await signIn(t.db, 'organizator.b@example.test');
  await t.db.insert(tournaments).values([
    { id: T, ownerId: owner.id, name: 'Zimný turnaj', date: '2026-12-29', venue: 'Žilina', status: 'Running', settings: '{}', registrationKeyHash: 'h', refereePinHash: 'h', pinVersion: 1 },
    { id: OTHER, ownerId: other.id, name: 'Jarný turnaj', date: '2027-04-10', venue: 'Košice', status: 'Running', settings: '{}', registrationKeyHash: 'h', refereePinHash: 'h', pinVersion: 1 },
  ]);
  await t.db.insert(divisions).values([
    { id: 'd-a', tournamentId: T, name: 'Muži 18–35', stage: 'group_stage' },
    { id: 'd-b', tournamentId: OTHER, name: 'Ženy', stage: 'group_stage' },
  ]);
  await t.db.insert(tables).values([{ id: 't-a', tournamentId: T, label: '1', status: 'in_play' }]);
  const ps = await t.db
    .insert(players)
    .values(
      ['Jozef Horváth', 'Mária Kováčová'].map((name, i) => ({ tournamentId: T, name, age: 20, sex: 'M', email: `p${i}@example.test`, personalTokenHash: `test-hash-not-real-${i}` })),
    )
    .returning();
  pA = ps[0]!.id;
  pB = ps[1]!.id;
});
afterEach(async () => {
  await t.cleanup();
});

/** A finished group match 2-0 for A (11-5, 11-7), not at a table. */
async function finishedMatch(over: Partial<typeof matches.$inferInsert> = {}): Promise<string> {
  const id = randomUUID();
  await t.db.insert(matches).values({ id, divisionId: 'd-a', round: 1, playerAId: pA, playerBId: pB, status: 'completed', winnerId: pA, bestOf: 3, ...over });
  const at = new Date('2026-12-29T09:00:00Z');
  await t.db.insert(games).values([
    { id: randomUUID(), matchId: id, index: 1, pointsA: 11, pointsB: 5, startedAt: at, endedAt: at },
    { id: randomUUID(), matchId: id, index: 2, pointsA: 11, pointsB: 7, startedAt: at, endedAt: at },
  ]);
  return id;
}

/** A match in play at table t-a, locked by a referee's phone, with a live row and one unfinished set. */
async function matchInPlay(): Promise<string> {
  const id = randomUUID();
  await t.db.insert(matches).values({
    id, divisionId: 'd-a', round: 1, playerAId: pA, playerBId: pB, tableId: 't-a', status: 'in_play', bestOf: 3,
    refereeName: 'Dušan', lockDeviceId: 'device-1', lockExpiry: new Date(Date.now() + 60_000),
  });
  await t.db.insert(liveMatchStates).values({ matchId: id, currentSet: 1, firstServer: 'A', pointsA: 4, pointsB: 2 });
  await t.db.insert(games).values({ id: randomUUID(), matchId: id, index: 1, startedAt: new Date() });
  return id;
}

function edit(matchId: string, body: unknown, opts: { cookie?: string | null; requestId?: string; tournament?: string } = {}) {
  const cookie = opts.cookie === undefined ? owner.cookie : opts.cookie;
  const headers: Record<string, string> = { 'content-type': 'application/json', 'x-request-id': opts.requestId ?? randomUUID() };
  if (cookie) headers.cookie = cookie;
  return app.request(`/api/admin/t/${opts.tournament ?? T}/matches/${matchId}/edit`, { method: 'POST', headers, body: JSON.stringify(body) });
}

const row = async (id: string) => (await t.db.select().from(matches).where(eq(matches.id, id)))[0]!;
const setsOf = async (id: string) =>
  (await t.db.select().from(games).where(eq(games.matchId, id))).sort((a, b) => a.index - b.index).map((g) => [g.pointsA, g.pointsB, g.endedAt !== null]);

describe('ADM-006 AC1: the admin can edit any match within RUL-001', () => {
  it('ADM-006 AC1: a finished match gets new set scores; the version rises and the sets are replaced', async () => {
    const id = await finishedMatch();
    const res = await edit(id, { version: 1, status: 'completed', sets: [{ pointsA: 11, pointsB: 9 }, { pointsA: 8, pointsB: 11 }, { pointsA: 12, pointsB: 10 }] });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { edit: { version: number; winner: string; sets: number[]; status: string } };
    expect(body.edit).toMatchObject({ version: 2, winner: 'A', sets: [2, 1], status: 'completed' });
    expect(JSON.stringify(body)).not.toContain('Horváth');
    const m = await row(id);
    expect(m.version).toBe(2);
    expect(m.winnerId).toBe(pA);
    expect(await setsOf(id)).toEqual([[11, 9, true], [8, 11, true], [12, 10, true]]);
  });

  it('ADM-006 AC4: a match in play is ended by the edit: lock and live row cleared, its table freed', async () => {
    const id = await matchInPlay();
    const res = await edit(id, { version: 1, status: 'completed', sets: [{ pointsA: 5, pointsB: 11 }, { pointsA: 9, pointsB: 11 }] });
    expect(res.status).toBe(200);
    const m = await row(id);
    expect(m).toMatchObject({ status: 'completed', winnerId: pB, lockDeviceId: null, lockExpiry: null });
    expect(await t.db.select().from(liveMatchStates).where(eq(liveMatchStates.matchId, id))).toHaveLength(0);
    const [table] = await t.db.select().from(tables).where(eq(tables.id, 't-a'));
    expect(table!.status).toBe('free');
  });

  it('ADM-006 AC1: the admin sets a walkover (no sets, the sets needed credited) and a retirement mid-set', async () => {
    const w = await finishedMatch();
    const res = await edit(w, { version: 1, status: 'walkover', winner: 'B', sets: [] });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { edit: { sets: number[] } }).edit.sets).toEqual([0, 2]);
    expect(await row(w)).toMatchObject({ status: 'walkover', winnerId: pB });
    expect(await setsOf(w)).toEqual([]);

    const r = await finishedMatch();
    const res2 = await edit(r, { version: 1, status: 'retired', winner: 'A', sets: [{ pointsA: 11, pointsB: 5 }, { pointsA: 3, pointsB: 6 }] });
    expect(res2.status).toBe(200);
    expect(((await res2.json()) as { edit: { sets: number[] } }).edit.sets).toEqual([1, 0]);
    expect(await row(r)).toMatchObject({ status: 'retired', winnerId: pA });
    // The unfinished last set is kept without an end.
    expect(await setsOf(r)).toEqual([[11, 5, true], [3, 6, false]]);
  });

  it('ADM-006 AC1: a result outside RUL-001 is 400 with the field and changes nothing', async () => {
    const id = await finishedMatch();
    const bad = [
      { body: { version: 1, status: 'completed', sets: [{ pointsA: 11, pointsB: 10 }, { pointsA: 11, pointsB: 5 }] }, field: 'sets' }, // not won by two
      { body: { version: 1, status: 'completed', sets: [{ pointsA: 11, pointsB: 5 }] }, field: 'sets' }, // match not won
      { body: { version: 1, status: 'completed', sets: [{ pointsA: 11, pointsB: 5 }, { pointsA: 11, pointsB: 5 }, { pointsA: 11, pointsB: 5 }] }, field: 'sets' }, // a set after the win
      { body: { version: 1, status: 'completed', winner: 'B', sets: [{ pointsA: 11, pointsB: 5 }, { pointsA: 11, pointsB: 5 }] }, field: 'winner' },
      { body: { version: 1, status: 'walkover', sets: [] }, field: 'winner' },
      { body: { version: 1, status: 'walkover', winner: 'A', sets: [{ pointsA: 11, pointsB: 5 }] }, field: 'sets' },
      { body: { version: 1, status: 'retired', winner: 'A', sets: [{ pointsA: 11, pointsB: 5 }, { pointsA: 11, pointsB: 5 }] }, field: 'sets' }, // already won
    ];
    for (const { body, field } of bad) {
      const res = await edit(id, body);
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ code: 'VALIDATION_ERROR', field });
    }
    // The body's own shape is checked too (an unknown status).
    expect((await edit(id, { version: 1, status: 'cancelled', sets: [] })).status).toBe(400);
    expect((await row(id)).version).toBe(1);
    expect(await setsOf(id)).toEqual([[11, 5, true], [11, 7, true]]);
  });

  it('ADM-006 AC1: a stale version is 409 STALE_VERSION; a repeated request id answers the first reply without a second edit', async () => {
    const id = await finishedMatch();
    const body = { version: 1, status: 'completed', sets: [{ pointsA: 11, pointsB: 9 }, { pointsA: 11, pointsB: 9 }] };
    const rid = randomUUID();
    const first = await edit(id, body, { requestId: rid });
    expect(first.status).toBe(200);
    const again = await edit(id, body, { requestId: rid });
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual(await first.json());
    expect((await row(id)).version).toBe(2);

    const stale = await edit(id, body);
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ code: 'STALE_VERSION' });
    const audits = await t.db.select().from(auditEntries).where(and(eq(auditEntries.matchId, id), eq(auditEntries.what, 'match.edit')));
    expect(audits).toHaveLength(1);
  });

  it('ADM-006 AC1: without a session the edit is 401; a match of another tournament is 404; nothing changes', async () => {
    const id = await finishedMatch();
    const body = { version: 1, status: 'completed', sets: [{ pointsA: 11, pointsB: 9 }, { pointsA: 11, pointsB: 9 }] };
    expect((await edit(id, body, { cookie: null })).status).toBe(401);
    const theirs = randomUUID();
    await t.db.insert(matches).values({ id: theirs, divisionId: 'd-b', round: 1, playerAId: pA, playerBId: pB, status: 'completed', winnerId: pA, bestOf: 3 });
    expect((await edit(theirs, body)).status).toBe(404);
    expect((await edit(randomUUID(), body)).status).toBe(404);
    expect((await row(id)).version).toBe(1);
    expect((await row(theirs)).version).toBe(1);
  });

  it('ADM-006 AC4: a cancelled match is refused with 409 INVALID_STATE', async () => {
    const id = await finishedMatch({ status: 'cancelled', winnerId: null });
    const res = await edit(id, { version: 1, status: 'walkover', winner: 'A', sets: [] });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'INVALID_STATE' });
  });

  it('ADM-006 AC5: a group match may change winner before the playoffs; once a playoff match exists, new scores are allowed and a new winner is refused (the reset is #429)', async () => {
    const id = await finishedMatch();
    const flip = await edit(id, { version: 1, status: 'completed', sets: [{ pointsA: 5, pointsB: 11 }, { pointsA: 7, pointsB: 11 }] });
    expect(flip.status).toBe(200);
    expect((await row(id)).winnerId).toBe(pB);

    await t.db.insert(matches).values({ id: randomUUID(), divisionId: 'd-a', round: 1, stage: 'playoff', playerAId: pA, playerBId: pB, status: 'scheduled', bestOf: 3 });
    const scores = await edit(id, { version: 2, status: 'completed', sets: [{ pointsA: 9, pointsB: 11 }, { pointsA: 7, pointsB: 11 }] });
    expect(scores.status).toBe(200);
    const blocked = await edit(id, { version: 3, status: 'completed', confirm: true, sets: [{ pointsA: 11, pointsB: 9 }, { pointsA: 11, pointsB: 7 }] });
    expect(blocked.status).toBe(409);
    expect(await blocked.json()).toMatchObject({ code: 'CORRECTION_WINNER_BLOCKED' });
    expect((await row(id))).toMatchObject({ version: 3, winnerId: pB });
  });

  it('ADM-006 AC2 / AC5: a final keeps its scores freely; a new winner needs confirm, then is stored', async () => {
    const id = await finishedMatch({ stage: 'playoff' });
    const same = await edit(id, { version: 1, status: 'completed', sets: [{ pointsA: 11, pointsB: 9 }, { pointsA: 11, pointsB: 9 }] });
    expect(same.status).toBe(200);
    const flip = await edit(id, { version: 2, status: 'walkover', winner: 'B', sets: [] });
    expect(flip.status).toBe(409);
    expect(await flip.json()).toMatchObject({ code: 'KNOCK_ON_CONFIRM_REQUIRED' });
    expect((await row(id))).toMatchObject({ version: 2, winnerId: pA });
    const confirmed = await edit(id, { version: 2, status: 'walkover', winner: 'B', sets: [], confirm: true });
    expect(confirmed.status).toBe(200);
    expect((await row(id))).toMatchObject({ version: 3, winnerId: pB, status: 'walkover' });
  });
});

describe('ADM-006 AC3: every edit is audited with the old and new values', () => {
  it('ADM-006 AC3: one match.edit entry names the admin and holds the old and new status, winner and sets, and no player names', async () => {
    const id = await matchInPlay();
    const res = await edit(id, { version: 1, status: 'retired', winner: 'A', sets: [{ pointsA: 4, pointsB: 2 }] });
    expect(res.status).toBe(200);
    const audits = await t.db.select().from(auditEntries).where(and(eq(auditEntries.matchId, id), eq(auditEntries.what, 'match.edit')));
    expect(audits).toHaveLength(1);
    const a = audits[0]!;
    expect(a.who).toBe(ADMIN);
    expect(a.before).toMatchObject({ version: 1, status: 'in_play', winnerId: null, games: [{ index: 1, pointsA: 0, pointsB: 0 }], live: { currentSet: 1, pointsA: 4, pointsB: 2 } });
    expect(a.after).toMatchObject({ version: 2, status: 'retired', winnerId: pA, winner: 'A', sets: [0, 0], games: [{ index: 1, pointsA: 4, pointsB: 2 }], tableFreed: true });
    expect(JSON.stringify(a)).not.toMatch(/Horváth|Kováčová/);
  });
});
