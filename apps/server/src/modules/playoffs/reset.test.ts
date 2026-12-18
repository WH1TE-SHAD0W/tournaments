import { randomInt, randomUUID } from 'node:crypto';
import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { createTestDatabase } from '../../lib/test-db.js';
import { createAuth } from '../auth/auth.js';
import { user } from '../auth/schema.js';
import { auditEntries } from '../audit/schema.js';
import { players } from '../registration/schema.js';
import { liveMatchStates } from '../scoring/live-schema.js';
import { games, matches } from '../scoring/schema.js';
import { tables } from '../tables/schema.js';
import { hashPin, updateTournamentDetails } from '../tournament/service.js';
import { addPlayers, seedBase, type Db } from './helpers.test-util.js';

/**
 * #429 (BRK-005 item 3): a confirmed new winner of a bracket match resets the later matches it affects. Those not
 * started get the new players; those that started or finished are played again (sets and live score removed, status
 * back to `scheduled`, row kept). Only the admin can confirm a replay; a referee's correction is refused then.
 */

type Status = 'scheduled' | 'called' | 'in_play' | 'completed';

interface Bracket {
  db: Db;
  app: ReturnType<typeof createApp>;
  admin: string;
  referee: string;
  p: Record<string, string>;
  semi1: string;
  semi2: string;
  final: string;
  third: string;
}

async function adminCookie(db: Db): Promise<string> {
  const auth = createAuth(db);
  const email = 'organizator.a@example.test';
  const password = randomUUID(); // made for this run, never a literal
  await auth.api.signUpEmail({ body: { email, password, name: 'Test User' }, asResponse: false });
  await db.update(user).set({ role: 'platform_admin', emailVerified: true, approvalStatus: 'approved' }).where(eq(user.email, email));
  const res = await auth.api.signInEmail({ body: { email, password }, asResponse: true });
  return res.headers.get('set-cookie') || '';
}

const T = new Date('2026-12-29T12:00:00Z');
async function sets(db: Db, matchId: string, list: Array<[number, number]>) {
  await db.insert(games).values(list.map(([a, b], i) => ({ id: randomUUID(), matchId, index: i + 1, pointsA: a, pointsB: b, startedAt: T, endedAt: T })));
}

/**
 * A four-player bracket of division d1 at `playoffs`: semi 1 a1 beat b2, semi 2 b1 beat a2 (both 2-0). The final is
 * a1 v b1, the third-place match b2 v a2, each in the state given. Flipping semi 1 puts b2 in the final and a1 in the
 * third-place match.
 */
async function withBracket(states: { final: Status; third: Status }, fn: (b: Bracket) => Promise<void>) {
  const t = await createTestDatabase();
  try {
    const db = t.db;
    await seedBase(db, { stage: 'playoffs' });
    const pin = String(randomInt(100000, 999999));
    await updateTournamentDetails(db, { refereePinHash: await hashPin(pin), pinVersion: 1 }, 'organizator.a@example.test');
    const app = createApp({ db });
    const admin = await adminCookie(db);
    const signin = await app.request('/api/referee/signin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin }) });
    const referee = signin.headers.get('set-cookie')!.split(';')[0]!;
    const p = await addPlayers(db, ['a1', 'a2', 'b1', 'b2']);
    const [semi1, semi2, final, third] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const decided = (s: Status, winner: string) => (s === 'completed' ? winner : null);
    await db.insert(matches).values([
      { id: final, divisionId: 'd1', round: 2, stage: 'playoff', playerAId: p.a1, playerBId: p.b1, status: states.final, winnerId: decided(states.final, p.a1!), bestOf: 3 },
      { id: third, divisionId: 'd1', round: 2, stage: 'playoff', playerAId: p.b2, playerBId: p.a2, status: states.third, winnerId: decided(states.third, p.b2!), bestOf: 3 },
      { id: semi1, divisionId: 'd1', round: 1, stage: 'playoff', playerAId: p.a1, playerBId: p.b2, status: 'completed', winnerId: p.a1, bestOf: 3, nextMatchId: final, nextMatchSlot: 'A', loserNextMatchId: third, loserNextMatchSlot: 'A' },
      { id: semi2, divisionId: 'd1', round: 1, stage: 'playoff', playerAId: p.b1, playerBId: p.a2, status: 'completed', winnerId: p.b1, bestOf: 3, nextMatchId: final, nextMatchSlot: 'B', loserNextMatchId: third, loserNextMatchSlot: 'B' },
    ]);
    await sets(db, semi1, [[11, 5], [11, 5]]);
    await sets(db, semi2, [[11, 5], [11, 5]]);
    if (states.final === 'completed') await sets(db, final, [[11, 7], [11, 7]]);
    if (states.third === 'completed') await sets(db, third, [[11, 7], [11, 7]]);
    if (states.final === 'completed' && states.third === 'completed') {
      for (const [k, place] of [['a1', 1], ['b1', 2], ['b2', 3], ['a2', 4]] as const) await db.update(players).set({ finalPlacing: place }).where(eq(players.id, p[k]!));
    }
    if (states.final === 'in_play' || states.final === 'called') {
      await db.update(tables).set({ status: states.final === 'in_play' ? 'in_play' : 'free' }).where(eq(tables.id, 'tbl-1'));
      await db.update(matches).set({ tableId: 'tbl-1', queuePosition: 1, refereeName: 'Martin Tóth', lockDeviceId: states.final === 'in_play' ? 'device-1' : null }).where(eq(matches.id, final));
      if (states.final === 'in_play') {
        await sets(db, final, [[11, 3]]);
        await db.insert(liveMatchStates).values({ matchId: final, currentSet: 2, pointsA: 4, pointsB: 2 });
      }
    }
    await fn({ db, app, admin, referee, p, semi1, semi2, final, third });
  } finally {
    await t.cleanup();
  }
}

async function post(b: Bracket, path: string, body: unknown, cookie: string) {
  const res = await b.app.request(path, { method: 'POST', headers: { 'content-type': 'application/json', cookie, 'x-request-id': randomUUID() }, body: JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
const FLIP = { version: 1, status: 'completed', sets: [{ pointsA: 5, pointsB: 11 }, { pointsA: 7, pointsB: 11 }] };
const edit = (b: Bracket, id: string, body: unknown) => post(b, `/api/admin/t/current/matches/${id}/edit`, body, b.admin);
const editPreview = (b: Bracket, id: string, body: unknown) => post(b, `/api/admin/t/current/matches/${id}/edit/preview`, body, b.admin);
const correct = (b: Bracket, id: string, body: unknown) => post(b, `/api/referee/matches/${id}/correct`, { refereeName: 'Martin Tóth', ...(body as object) }, b.referee);
const row = async (db: Db, id: string) => (await db.select().from(matches).where(eq(matches.id, id)))[0]!;
const resets = (db: Db) => db.select().from(auditEntries).where(eq(auditEntries.what, 'playoffs.reset'));

describe('BRK-005 AC3: a confirmed new winner resets the later matches not yet started', () => {
  it('BRK-005 AC3: the final and the third-place match get the new players; each change is audited by id; nothing before the confirm', async () => {
    await withBracket({ final: 'scheduled', third: 'scheduled' }, async (b) => {
      const { body } = await editPreview(b, b.semi1, FLIP);
      expect(body.preview).toMatchObject({ advancesChange: true, needsReset: false, replaysStarted: false, bracket: { started: [] } });
      expect(body.preview.bracket.notStarted.map((m: { matchId: string }) => m.matchId).sort()).toEqual([b.final, b.third].sort());

      expect((await edit(b, b.semi1, FLIP)).body).toMatchObject({ code: 'KNOCK_ON_CONFIRM_REQUIRED' });
      expect(await resets(b.db)).toHaveLength(0);
      expect(await row(b.db, b.final)).toMatchObject({ playerAId: b.p.a1, version: 1 });

      expect((await edit(b, b.semi1, { ...FLIP, confirm: true })).status).toBe(200);
      expect(await row(b.db, b.semi1)).toMatchObject({ winnerId: b.p.b2 });
      expect(await row(b.db, b.final)).toMatchObject({ playerAId: b.p.b2, playerBId: b.p.b1, winnerId: null, version: 2 });
      expect(await row(b.db, b.third)).toMatchObject({ playerAId: b.p.a1, playerBId: b.p.a2, winnerId: null, version: 2 });
      const audit = await resets(b.db);
      expect(audit.map((a) => a.matchId).sort()).toEqual([b.final, b.third].sort());
      const finalAudit = audit.find((a) => a.matchId === b.final)!;
      expect(finalAudit.before).toMatchObject({ playerAId: b.p.a1, status: 'scheduled' });
      expect(finalAudit.after).toMatchObject({ playerAId: b.p.b2, replayed: false, fromMatchId: b.semi1 });
      expect(JSON.stringify(audit.map((a) => [a.before, a.after]))).not.toMatch(/Horváth|Kováčová|Novák|Szabová/);
      const [edited] = await b.db.select().from(auditEntries).where(and(eq(auditEntries.matchId, b.semi1), eq(auditEntries.what, 'match.edit')));
      expect(edited!.after).toMatchObject({ knockOn: { confirmed: true, reset: expect.arrayContaining([b.final, b.third]) } });
    });
  });

  it('BRK-005 AC3: a referee\'s confirmed correction resets matches not yet started, including a called one, which leaves its table', async () => {
    await withBracket({ final: 'called', third: 'scheduled' }, async (b) => {
      const res = await correct(b, b.semi1, { ...FLIP, confirm: true });
      expect(res.status).toBe(200);
      const final = await row(b.db, b.final);
      expect(final).toMatchObject({ playerAId: b.p.b2, playerBId: b.p.b1, refereeName: null });
      expect(final.version).toBeGreaterThan(1);
      const [audit] = (await resets(b.db)).filter((a) => a.matchId === b.final);
      expect(audit!.before).toMatchObject({ status: 'called', tableId: 'tbl-1' });
      expect(audit!.after).toMatchObject({ status: 'scheduled', replayed: true });
      expect(audit!.who).toBe('referee: Martin Tóth');
    });
  });
});

describe('BRK-005 AC3 Default: matches that started or finished are shown and replayed only when the admin confirms', () => {
  it('BRK-005 AC3: a finished final is played again: its sets go, its winner and the placings are cleared, its row stays', async () => {
    await withBracket({ final: 'completed', third: 'completed' }, async (b) => {
      const { body } = await editPreview(b, b.semi1, FLIP);
      expect(body.preview).toMatchObject({ replaysStarted: true, bracket: { notStarted: [] } });
      expect(body.preview.bracket.started.map((m: { matchId: string }) => m.matchId).sort()).toEqual([b.final, b.third].sort());

      expect((await edit(b, b.semi1, { ...FLIP, confirm: true })).status).toBe(200);
      const final = await row(b.db, b.final);
      expect(final).toMatchObject({ status: 'scheduled', winnerId: null, playerAId: b.p.b2, playerBId: b.p.b1 });
      expect(await b.db.select().from(games).where(inArray(games.matchId, [b.final, b.third]))).toHaveLength(0);
      expect(await row(b.db, b.third)).toMatchObject({ status: 'scheduled', winnerId: null, playerAId: b.p.a1, playerBId: b.p.a2 });
      expect(await b.db.select().from(players).where(isNotNull(players.finalPlacing))).toHaveLength(0);
      const [audit] = (await resets(b.db)).filter((a) => a.matchId === b.final);
      expect(audit!.before).toMatchObject({ status: 'completed', winnerId: b.p.a1, games: [{ index: 1, pointsA: 11, pointsB: 7 }, { index: 2, pointsA: 11, pointsB: 7 }] });
      expect(audit!.after).toMatchObject({ status: 'scheduled', winnerId: null, replayed: true });
    });
  });

  it('BRK-005 AC3: a final in play is stopped and played again: its live score and sets go and its table is no longer in play for it', async () => {
    await withBracket({ final: 'in_play', third: 'scheduled' }, async (b) => {
      expect((await edit(b, b.semi1, { ...FLIP, confirm: true })).status).toBe(200);
      const final = await row(b.db, b.final);
      expect(final).toMatchObject({ winnerId: null, lockDeviceId: null, playerAId: b.p.b2 });
      expect(['scheduled', 'called']).toContain(final.status);
      expect(final.version).toBeGreaterThan(1);
      expect(await b.db.select().from(liveMatchStates).where(eq(liveMatchStates.matchId, b.final))).toHaveLength(0);
      expect(await b.db.select().from(games).where(eq(games.matchId, b.final))).toHaveLength(0);
      const [table] = await b.db.select().from(tables).where(eq(tables.id, 'tbl-1'));
      expect(table!.status).not.toBe('in_play');
    });
  });

  it('BRK-005 AC3: a referee cannot confirm a replay: refused with 409 CORRECTION_WINNER_BLOCKED, even with confirm, and nothing changes', async () => {
    await withBracket({ final: 'in_play', third: 'scheduled' }, async (b) => {
      for (const body of [FLIP, { ...FLIP, confirm: true }]) {
        const res = await correct(b, b.semi1, body);
        expect(res.status).toBe(409);
        expect(res.body).toMatchObject({ code: 'CORRECTION_WINNER_BLOCKED' });
      }
      expect(await row(b.db, b.semi1)).toMatchObject({ winnerId: b.p.a1, version: 1 });
      expect(await row(b.db, b.final)).toMatchObject({ status: 'in_play', playerAId: b.p.a1, version: 1 });
      expect(await b.db.select().from(liveMatchStates).where(eq(liveMatchStates.matchId, b.final))).toHaveLength(1);
      expect(await resets(b.db)).toHaveLength(0);
    });
  });

  it('BRK-005 AC3: if the admin does not confirm, the correction is not made', async () => {
    await withBracket({ final: 'completed', third: 'completed' }, async (b) => {
      const res = await edit(b, b.semi1, FLIP);
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({ code: 'KNOCK_ON_CONFIRM_REQUIRED' });
      expect(await row(b.db, b.final)).toMatchObject({ status: 'completed', winnerId: b.p.a1, version: 1 });
      expect(await b.db.select().from(players).where(isNotNull(players.finalPlacing))).toHaveLength(4);
    });
  });
});
