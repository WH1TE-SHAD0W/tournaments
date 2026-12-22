import { theTournamentId } from '../../../lib/test-tournament.js';
import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { eq } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import { createRefereeAuthRoutes } from '../auth.js';
import { updateTournamentDetails, hashPin } from '../../tournament/service.js';
import { divisions } from '../../divisions/schema.js';
import { players } from '../../registration/schema.js';
import { tables } from '../../tables/schema.js';
import { tournaments } from '../../tournament/schema.js';
import { games, matches } from '../schema.js';
import { liveMatchStates } from '../live-schema.js';

type TestDb = Awaited<ReturnType<typeof createTestDatabase>>['db'];

interface Fx {
  app: Hono;
  cookie: string;
  id: string;
  db: TestDb;
}

/** A match in play at 0:0 with a referee holding its lock, reached through the referee routes only. */
async function setup(db: TestDb): Promise<Fx> {
  await updateTournamentDetails(db, { refereePinHash: await hashPin('1234'), pinVersion: 1 }, 'admin@tournaments.sk');
  const app = new Hono().route('/api/referee', createRefereeAuthRoutes(db));
  registerErrorHandlers(app);
  const signin = await app.request('/api/referee/signin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: '1234' }),
  });
  const cookie = signin.headers.get('set-cookie')!.split(';')[0];
  const [t] = await db.select().from(tournaments).limit(1);
  await db.insert(divisions).values({ id: 'div-a', tournamentId: t.id, name: 'Muži', stage: 'group_stage' });
  await db.insert(tables).values({ id: 't1', tournamentId: t.id, label: '1', status: 'in_play' });
  const ps = await db.insert(players).values(
    ['Jozef Horváth', 'Mária Kováčová'].map((name, i) => ({ tournamentId: theTournamentId, name, age: 20, sex: 'M', email: `p${i}@example.test`, personalTokenHash: `test-hash-not-real-${i}` })),
  ).returning();
  const id = randomUUID();
  await db.insert(matches).values({
    id, divisionId: 'div-a', round: 1, playerAId: ps[0].id, playerBId: ps[1].id, tableId: 't1', status: 'in_play',
    bestOf: 3, refereeName: 'Dušan', lockDeviceId: 'device-1', lockExpiry: new Date(Date.now() + 60_000),
  });
  await db.insert(liveMatchStates).values({ matchId: id, currentSet: 1, firstServer: 'A' });
  await db.insert(games).values({ id: randomUUID(), matchId: id, index: 1, startedAt: new Date() });
  return { app, cookie, id, db };
}

const tapBody = (over: Record<string, unknown> = {}) => ({ version: 1, seq: 1, player: 'A', deviceId: 'device-1', ...over });

function tap(f: Fx, payload: unknown, requestId: string): Promise<Response> {
  return Promise.resolve(
    f.app.request(`/api/referee/matches/${f.id}/tap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie: f.cookie, 'x-request-id': requestId },
      body: JSON.stringify(payload),
    }),
  );
}

async function live(f: Fx) {
  return (await f.db.select().from(liveMatchStates).where(eq(liveMatchStates.matchId, f.id)))[0];
}

async function tableSeq(f: Fx): Promise<number> {
  return (await f.db.select().from(tables).where(eq(tables.id, 't1')))[0].eventSeq;
}

// SCO-013 item 5 (#1443): the phone sends its waiting taps before it signs out; a tap that meets the sign-out on the
// way (its answer lost, sent again) is applied once by its request id, and nothing is applied once the cookie is gone.
describe('SCO-013 item 5: an action arriving during the sign-out', () => {
  it('SCO-013 AC5: a tap sent together with the sign-out and repeated with the same request id is applied once', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const [first, signout] = await Promise.all([
        tap(f, tapBody(), 'req-1443-pred-odhlasenim'),
        f.app.request('/api/referee/signout', { method: 'POST', headers: { cookie: f.cookie } }),
      ]);
      expect(first.status).toBe(200);
      expect(signout.status).toBe(200);
      expect(await signout.json()).toEqual({ success: true });
      // the phone lost the first answer and sends the same tap again before the cookie is dropped
      const again = await tap(f, tapBody(), 'req-1443-pred-odhlasenim');
      expect(again.status).toBe(200);
      expect(again.headers.get('X-Idempotent-Replay')).toBe('true');
      expect(await live(f)).toMatchObject({ pointsA: 1, lastTapSeq: 1 });
      expect(await tableSeq(f)).toBe(1);
    } finally {
      await cleanup();
    }
  });

  it('SCO-013 AC5, AC6: after the sign-out the browser holds no referee cookie, and a tap without it is refused and changes nothing', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const signout = await f.app.request('/api/referee/signout', { method: 'POST', headers: { cookie: f.cookie } });
      expect(signout.status).toBe(200);
      // the sign-out tells the browser to drop the cookie
      expect(signout.headers.get('set-cookie')).toMatch(/Max-Age=0|Expires=Thu, 01 Jan 1970/i);
      const late = await f.app.request(`/api/referee/matches/${f.id}/tap`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-1443-po-odhlaseni' },
        body: JSON.stringify(tapBody()),
      });
      expect(late.status).toBe(401);
      expect(await live(f)).toMatchObject({ pointsA: 0, lastTapSeq: 0 });
      expect(await tableSeq(f)).toBe(0);
    } finally {
      await cleanup();
    }
  });
});
