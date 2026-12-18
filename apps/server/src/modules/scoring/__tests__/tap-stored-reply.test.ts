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
import { idempotencyRequests } from '../../idempotency/schema.js';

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

describe('LIV-003 AC3 & PLT-001 AC2: a repeated tap is answered with its first result, stored with the tap', () => {
  it('LIV-003 AC3: the same request id twice gives the same status and the same bytes, and the point is applied once', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const first = await tap(f, tapBody(), 'req-362-ok');
      expect(first.status).toBe(200);
      const firstText = await first.text();
      const again = await tap(f, tapBody(), 'req-362-ok');
      expect(again.status).toBe(200);
      expect(again.headers.get('X-Idempotent-Replay')).toBe('true');
      expect(await again.text()).toBe(firstText);
      expect(await live(f)).toMatchObject({ pointsA: 1, lastTapSeq: 1 });
      expect(await tableSeq(f)).toBe(1);
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC2: the reply of the applied tap is stored in its own transaction, as a finished row (not a claim)', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      await tap(f, tapBody(), 'req-362-stored');
      const [row] = await db.select().from(idempotencyRequests).where(eq(idempotencyRequests.requestId, 'req-362-stored'));
      expect(row.status).toBe(200);
      expect(row.route).toBe(`POST /api/referee/matches/${f.id}/tap`);
      // The stored reply is encrypted at rest and holds no referee name.
      expect(row.responseBody).not.toContain('Dušan');
      expect(row.responseBody).not.toContain('"points"');
    } finally {
      await cleanup();
    }
  });

  it('LIV-003 AC3: a repeat of a refused tap (409 CONFLICT, a gap in the sequence) gets the same 409 body and changes nothing', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const refused = await tap(f, tapBody({ seq: 5 }), 'req-362-refused');
      expect(refused.status).toBe(409);
      const refusedText = await refused.text();
      expect(JSON.parse(refusedText)).toMatchObject({ code: 'CONFLICT', match: { id: f.id, live: { lastTapSeq: 0 } } });

      // The same request id again, now with a valid body: still the first answer, nothing applied.
      const repeat = await tap(f, tapBody({ seq: 1 }), 'req-362-refused');
      expect(repeat.status).toBe(409);
      expect(repeat.headers.get('X-Idempotent-Replay')).toBe('true');
      expect(await repeat.text()).toBe(refusedText);
      expect(await live(f)).toMatchObject({ pointsA: 0, lastTapSeq: 0 });
      expect(await tableSeq(f)).toBe(0);
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC2: a refused tap stores its 409 under its request id, so the id answers the same later', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      await tap(f, tapBody({ seq: 3 }), 'req-362-409-row');
      const [row] = await db.select().from(idempotencyRequests).where(eq(idempotencyRequests.requestId, 'req-362-409-row'));
      expect(row.status).toBe(409);
      expect(row.responseBody).not.toContain('Dušan');
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC2: a stored-route request that fails with SERVER_BUSY (not a conflict) is not stored, and a retry with the same request id runs again', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      // Another connection holds the match row, so the tap waits for its lock until the lock timeout (503, nothing changed).
      const holder = await db.$client.connect();
      try {
        await holder.query('BEGIN');
        await holder.query('SELECT id FROM matches WHERE id = $1 FOR UPDATE', [f.id]);
        const busy = await tap(f, tapBody(), 'req-362-busy');
        expect(busy.status).toBe(503);
        expect(await busy.json()).toMatchObject({ code: 'SERVER_BUSY' });
      } finally {
        await holder.query('ROLLBACK');
        holder.release();
      }
      // Nothing was stored under the id, so the claim is gone and the same id runs the tap now.
      const rows = await db.select().from(idempotencyRequests).where(eq(idempotencyRequests.requestId, 'req-362-busy'));
      expect(rows).toHaveLength(0);
      expect(await live(f)).toMatchObject({ pointsA: 0, lastTapSeq: 0 });

      const retry = await tap(f, tapBody(), 'req-362-busy');
      expect(retry.status).toBe(200);
      expect(retry.headers.get('X-Idempotent-Replay')).toBeNull();
      expect(await live(f)).toMatchObject({ pointsA: 1, lastTapSeq: 1 });
      expect(await tableSeq(f)).toBe(1);
    } finally {
      await cleanup();
    }
  });
});
