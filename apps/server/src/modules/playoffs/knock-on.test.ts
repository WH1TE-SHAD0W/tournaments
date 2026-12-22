import { randomInt, randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { createTestDatabase } from '../../lib/test-db.js';
import { createAuth } from '../auth/auth.js';
import { user } from '../auth/schema.js';
import { auditEntries } from '../audit/schema.js';
import { divisions } from '../divisions/schema.js';
import { games, matches } from '../scoring/schema.js';
import { hashPin, updateTournamentDetails } from '../tournament/service.js';
import { addGroup, addPlayers, beat, seedBase, type Db } from './helpers.test-util.js';

/**
 * #415 (ADM-006 item 2, SCO-012 item 3): before a result change that alters who advances is stored, the admin's
 * `POST /api/admin/t/:tournamentId/matches/:id/edit/preview` and the referee's `POST /api/referee/matches/:id/correct/preview`
 * show its knock-on effect (the group's standings, the qualifiers, the bracket matches); the change itself needs `confirm`.
 * A new bracket winner's later matches are reset on confirm (BRK-005 item 3, #429, more in `reset.test.ts`); a group change
 * that would need the bracket built again is shown and refused.
 */

/** An admin session, with a password made for this run (never a literal). */
async function adminCookie(db: Db): Promise<string> {
  const auth = createAuth(db);
  const email = 'organizator.a@example.test';
  const password = randomUUID();
  await auth.api.signUpEmail({ body: { email, password, name: 'Test User' }, asResponse: false });
  await db.update(user).set({ role: 'platform_admin', emailVerified: true, approvalStatus: 'approved' }).where(eq(user.email, email));
  const res = await auth.api.signInEmail({ body: { email, password }, asResponse: true });
  return res.headers.get('set-cookie') || '';
}

interface World {
  db: Db;
  app: ReturnType<typeof createApp>;
  admin: string;
  referee: string;
  p: Record<string, string>;
  /** a1 beat a2 (2-0) in group ga. */
  m12: string;
}

/**
 * Division d1, one qualifier per group. Group ga: a1 beats a2 and a3, a2 beats a3 (so a1 advances). Group gb alike, with
 * b1 first. Flipping a1–a2 makes a2 first of ga, so a2 advances instead of a1.
 */
async function withWorld(fn: (w: World) => Promise<void>, stage: 'group_stage' | 'playoffs' = 'group_stage') {
  const t = await createTestDatabase();
  try {
    const db = t.db;
    await seedBase(db, { mode: 'per_group', count: 1, stage });
    const pin = String(randomInt(100000, 999999));
    await updateTournamentDetails(db, { refereePinHash: await hashPin(pin), pinVersion: 1 }, 'organizator.a@example.test');
    const app = createApp({ db });
    const admin = await adminCookie(db);
    const signin = await app.request('/api/referee/signin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin }) });
    const referee = signin.headers.get('set-cookie')!.split(';')[0]!;
    const p = await addPlayers(db, ['a1', 'a2', 'a3', 'b1', 'b2', 'b3']);
    await addGroup(db, 'ga', [p.a1!, p.a2!, p.a3!]);
    const m12 = await beat(db, 'ga', p.a1!, p.a2!);
    await beat(db, 'ga', p.a1!, p.a3!);
    await beat(db, 'ga', p.a2!, p.a3!);
    await addGroup(db, 'gb', [p.b1!, p.b2!, p.b3!]);
    await beat(db, 'gb', p.b1!, p.b2!);
    await beat(db, 'gb', p.b1!, p.b3!);
    await beat(db, 'gb', p.b2!, p.b3!);
    await fn({ db, app, admin, referee, p, m12 });
  } finally {
    await t.cleanup();
  }
}

async function post(w: World, path: string, body: unknown, cookie: string | null) {
  const headers: Record<string, string> = { 'content-type': 'application/json', 'x-request-id': randomUUID() };
  if (cookie) headers.cookie = cookie;
  const res = await w.app.request(path, { method: 'POST', headers, body: JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
const editPreview = (w: World, id: string, body: unknown, cookie: string | null = w.admin) => post(w, `/api/admin/t/current/matches/${id}/edit/preview`, body, cookie);
const edit = (w: World, id: string, body: unknown) => post(w, `/api/admin/t/current/matches/${id}/edit`, body, w.admin);
const correctPreview = (w: World, id: string, body: unknown, cookie: string | null = w.referee) => post(w, `/api/referee/matches/${id}/correct/preview`, body, cookie);
const correct = (w: World, id: string, body: unknown) => post(w, `/api/referee/matches/${id}/correct`, body, w.referee);

const FLIP = { version: 1, status: 'completed', sets: [{ pointsA: 5, pointsB: 11 }, { pointsA: 7, pointsB: 11 }] };
const SCORES = { version: 1, status: 'completed', sets: [{ pointsA: 11, pointsB: 9 }, { pointsA: 11, pointsB: 9 }] };
const row = async (db: Db, id: string) => (await db.select().from(matches).where(eq(matches.id, id)))[0]!;
const ids = (xs: Array<{ playerId: string }>) => xs.map((x) => x.playerId);

describe('ADM-006 AC2: an edit that alters who advances shows its knock-on effect first', () => {
  it('ADM-006 AC2: the preview lists the group\'s new order and who advances instead of whom, and writes nothing', async () => {
    await withWorld(async (w) => {
      const { status, body } = await editPreview(w, w.m12, FLIP);
      expect(status).toBe(200);
      const preview = body.preview;
      expect(preview).toMatchObject({ advancesChange: true, needsReset: false, bracket: { notStarted: [], started: [] } });
      expect(preview.standings).toHaveLength(1);
      expect(preview.standings[0]).toMatchObject({ groupId: 'ga', groupName: 'Skupina ga' });
      expect(ids(preview.standings[0].before)).toEqual([w.p.a1, w.p.a2, w.p.a3]);
      expect(ids(preview.standings[0].after)).toEqual([w.p.a2, w.p.a1, w.p.a3]);
      expect(ids(preview.qualifiers.added)).toEqual([w.p.a2]);
      expect(ids(preview.qualifiers.removed)).toEqual([w.p.a1]);
      expect(preview.qualifiers.added[0].name).toMatch(/ a2$/);
      // Nothing written: same version and winner, same sets, no audit entry.
      expect(await row(w.db, w.m12)).toMatchObject({ version: 1, winnerId: w.p.a1 });
      const sets = await w.db.select().from(games).where(eq(games.matchId, w.m12));
      expect(sets.map((g) => g.pointsA).sort()).toEqual([11, 11]);
      expect(await w.db.select().from(auditEntries).where(eq(auditEntries.matchId, w.m12))).toHaveLength(0);
    });
  });

  it('ADM-006 AC2 / PRV-001: the preview names players by id and name only (no age, sex or contact details)', async () => {
    await withWorld(async (w) => {
      const { body } = await editPreview(w, w.m12, FLIP);
      const briefs = [...body.preview.standings[0].before, ...body.preview.qualifiers.added, ...body.preview.qualifiers.removed];
      for (const b of briefs) expect(Object.keys(b).sort()).toEqual(['name', 'nickname', 'playerId']);
      const text = JSON.stringify(body);
      expect(text).not.toContain('example.test');
      expect(text).not.toContain('+421');
    });
  });

  it('ADM-006 AC2: a change of scores that keeps who advances needs no confirm; a seed order it moves is shown', async () => {
    await withWorld(async (w) => {
      const { status, body } = await editPreview(w, w.m12, SCORES);
      expect(status).toBe(200);
      // a1 and b1 were level; 11-9 sets give a1 the smaller points difference, so the seed order moves. No bracket
      // exists yet, so that changes nobody's next match.
      expect(body.preview).toMatchObject({ advancesChange: false, needsReset: false, standings: [], qualifiers: { added: [], removed: [], seedsChanged: true } });
      expect((await edit(w, w.m12, SCORES)).status).toBe(200);
    });
  });

  it('ADM-006 AC2: without confirm the edit is refused (409 KNOCK_ON_CONFIRM_REQUIRED); with confirm it is stored and the audit names who moved', async () => {
    await withWorld(async (w) => {
      const refused = await edit(w, w.m12, FLIP);
      expect(refused.status).toBe(409);
      expect(refused.body).toMatchObject({ code: 'KNOCK_ON_CONFIRM_REQUIRED' });
      expect(await row(w.db, w.m12)).toMatchObject({ version: 1, winnerId: w.p.a1 });

      const done = await edit(w, w.m12, { ...FLIP, confirm: true });
      expect(done.status).toBe(200);
      expect(await row(w.db, w.m12)).toMatchObject({ version: 2, winnerId: w.p.a2 });
      const [audit] = await w.db.select().from(auditEntries).where(and(eq(auditEntries.matchId, w.m12), eq(auditEntries.what, 'match.edit')));
      expect(audit!.after).toMatchObject({ knockOn: { confirmed: true, added: [w.p.a2], removed: [w.p.a1] } });
      expect(JSON.stringify(audit!.after)).not.toMatch(/ a[12]"/); // ids only, no names
    });
  });

  it('ADM-006 AC2: the preview has the edit\'s checks: 401 without a session, 404 for an unknown match, 409 STALE_VERSION, 400 outside RUL-001', async () => {
    await withWorld(async (w) => {
      expect((await editPreview(w, w.m12, FLIP, null)).status).toBe(401);
      expect((await editPreview(w, randomUUID(), FLIP)).status).toBe(404);
      const stale = await editPreview(w, w.m12, { ...FLIP, version: 7 });
      expect(stale.status).toBe(409);
      expect(stale.body).toMatchObject({ code: 'STALE_VERSION' });
      const bad = await editPreview(w, w.m12, { ...FLIP, sets: [{ pointsA: 11, pointsB: 10 }, { pointsA: 11, pointsB: 5 }] });
      expect(bad.status).toBe(400);
    });
  });

  it('ADM-006 AC2 / BRK-005 AC3: once a later match exists, a group change that moves who advances is shown with needsReset and refused even when confirmed (the bracket would need drawing again)', async () => {
    await withWorld(async (w) => {
      await w.db.insert(matches).values({ id: randomUUID(), divisionId: 'd1', round: 1, stage: 'playoff', playerAId: w.p.a1, playerBId: w.p.b1, status: 'scheduled', bestOf: 3 });
      const { body } = await editPreview(w, w.m12, FLIP);
      expect(body.preview).toMatchObject({ advancesChange: true, needsReset: true });
      const refused = await edit(w, w.m12, { ...FLIP, confirm: true });
      expect(refused.status).toBe(409);
      expect(refused.body).toMatchObject({ code: 'CORRECTION_WINNER_BLOCKED' });
      expect(await row(w.db, w.m12)).toMatchObject({ version: 1, winnerId: w.p.a1 });
    });
  });

  it('ADM-006 AC2 / BRK-005 AC3: a new semi-final winner lists the final whose slot it changes; confirmed, the final gets the new player', async () => {
    await withWorld(async (w) => {
      await w.db.update(divisions).set({ stage: 'playoffs' }).where(eq(divisions.id, 'd1'));
      const final = randomUUID();
      const semi = randomUUID();
      await w.db.insert(matches).values({ id: final, divisionId: 'd1', round: 2, stage: 'playoff', playerAId: w.p.a1, playerBId: null, status: 'scheduled', bestOf: 3 });
      await w.db.insert(matches).values({ id: semi, divisionId: 'd1', round: 1, stage: 'playoff', playerAId: w.p.a1, playerBId: w.p.b2, status: 'completed', winnerId: w.p.a1, bestOf: 3, nextMatchId: final, nextMatchSlot: 'A' });
      await w.db.insert(games).values([1, 2].map((index) => ({ id: randomUUID(), matchId: semi, index, pointsA: 11, pointsB: 5 })));

      const { status, body } = await editPreview(w, semi, FLIP);
      expect(status).toBe(200);
      expect(body.preview).toMatchObject({ advancesChange: true, needsReset: false, replaysStarted: false, standings: [], bracket: { started: [] } });
      expect(body.preview.bracket.notStarted).toHaveLength(1);
      expect(body.preview.bracket.notStarted[0]).toMatchObject({ matchId: final, round: 2, status: 'scheduled', completed: false });
      expect(body.preview.bracket.notStarted[0].changes).toEqual([
        { slot: 'A', before: { playerId: w.p.a1, name: expect.stringMatching(/ a1$/), nickname: null }, after: { playerId: w.p.b2, name: expect.stringMatching(/ b2$/), nickname: null } },
      ]);

      expect((await edit(w, semi, FLIP)).body).toMatchObject({ code: 'KNOCK_ON_CONFIRM_REQUIRED' });
      expect(await row(w.db, final)).toMatchObject({ playerAId: w.p.a1, version: 1 });
      const done = await edit(w, semi, { ...FLIP, confirm: true });
      expect(done.status).toBe(200);
      expect(await row(w.db, final)).toMatchObject({ playerAId: w.p.b2, version: 2 });
    });
  });
});

describe('SCO-012 AC3: a referee\'s correction that changes who advances shows the knock-on effect before confirming', () => {
  it('SCO-012 AC3: the referee\'s preview shows the same effect; the correction needs confirm, then is stored and audited', async () => {
    await withWorld(async (w) => {
      const body = { ...FLIP, refereeName: 'Martin Tóth' };
      const { status, body: shown } = await correctPreview(w, w.m12, body);
      expect(status).toBe(200);
      expect(shown.preview).toMatchObject({ advancesChange: true, needsReset: false });
      expect(ids(shown.preview.qualifiers.added)).toEqual([w.p.a2]);
      expect(ids(shown.preview.qualifiers.removed)).toEqual([w.p.a1]);
      expect(await row(w.db, w.m12)).toMatchObject({ version: 1, winnerId: w.p.a1 });

      const refused = await correct(w, w.m12, body);
      expect(refused.status).toBe(409);
      expect(refused.body).toMatchObject({ code: 'KNOCK_ON_CONFIRM_REQUIRED' });

      const done = await correct(w, w.m12, { ...body, confirm: true });
      expect(done.status).toBe(200);
      expect(await row(w.db, w.m12)).toMatchObject({ version: 2, winnerId: w.p.a2 });
      const [audit] = await w.db.select().from(auditEntries).where(and(eq(auditEntries.matchId, w.m12), eq(auditEntries.what, 'match.correct')));
      expect(audit!.after).toMatchObject({ knockOn: { confirmed: true, added: [w.p.a2], removed: [w.p.a1] } });
    });
  });

  it('SCO-012 AC3: the referee\'s preview needs the referee cookie (401) and writes nothing', async () => {
    await withWorld(async (w) => {
      const body = { ...FLIP, refereeName: 'Martin Tóth' };
      expect((await correctPreview(w, w.m12, body, null)).status).toBe(401);
      await correctPreview(w, w.m12, body);
      expect(await row(w.db, w.m12)).toMatchObject({ version: 1, winnerId: w.p.a1 });
      expect(await w.db.select().from(auditEntries).where(eq(auditEntries.matchId, w.m12))).toHaveLength(0);
    });
  });

  it('SCO-012 AC3 / BRK-005 AC3: a group correction that would need the bracket drawn again is shown and refused even when confirmed', async () => {
    await withWorld(async (w) => {
      await w.db.insert(matches).values({ id: randomUUID(), divisionId: 'd1', round: 1, stage: 'playoff', playerAId: w.p.a1, playerBId: w.p.b1, status: 'scheduled', bestOf: 3 });
      const body = { ...FLIP, refereeName: 'Martin Tóth', confirm: true };
      expect((await correctPreview(w, w.m12, body)).body.preview).toMatchObject({ needsReset: true });
      const refused = await correct(w, w.m12, body);
      expect(refused.status).toBe(409);
      expect(refused.body).toMatchObject({ code: 'CORRECTION_WINNER_BLOCKED' });
    });
  });
});
