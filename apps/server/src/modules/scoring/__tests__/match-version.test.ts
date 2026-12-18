import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { eq } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import { validateRequest } from '../../../lib/validator.js';
import { createIdempotencyMiddleware } from '../../idempotency/service.js';
import { divisions } from '../../divisions/schema.js';
import { tournaments } from '../../tournament/schema.js';
import { liveMatchStates } from '../live-schema.js';
import { games, matches } from '../schema.js';
import { runMatchMutation, updateMatchGuarded, withMatchVersion, matchVersionSchema, MatchConflictError } from '../service.js';
import { readRefereeMatchState } from '../match-version.js';
import { z } from 'zod';

type TestDb = Awaited<ReturnType<typeof createTestDatabase>>['db'];

async function seed(db: TestDb) {
  const [t] = await db.insert(tournaments).values({ id: 'current', name: 'Rally', date: '2026-12-29', venue: 'Bratislava', refereePinHash: 'hash' }).returning();
  await db.insert(divisions).values({ id: 'div-1', tournamentId: t.id, name: 'Open' });
  await db.insert(matches).values({ id: 'match-1', divisionId: 'div-1', round: 1, status: 'in_play', lockDeviceId: 'device-secret-1', lockExpiry: new Date(Date.now() + 60000) });
}

// Test-only route standing in for the coming scoring endpoints: it is the shape they will all use
// (idempotency first, then zod, then the guarded mutation). The scoring routes are not mounted in createApp yet.
function buildApp(db: TestDb) {
  const body = withMatchVersion({ refereeName: z.string().min(1).max(60) });
  // The auth check (admin or referee cookie) always comes BEFORE idempotency: a replayed request id skips
  // everything after the idempotency middleware, so anything placed after it would not run on a replay.
  // This test-only route has no auth, so none is shown here.
  const app = new Hono()
    .post(
      '/api/referee/matches/:id/name',
      createIdempotencyMiddleware(db),
      validateRequest({ body }),
      async (c) => {
        const input = body.parse(await c.req.json());
        const result = await runMatchMutation(db, async (tx) =>
          updateMatchGuarded(tx, c.req.param('id'), input.version, { refereeName: input.refereeName }),
        );
        if (!result.ok) return c.json(result.body, result.status);
        return c.json({ id: result.value.id, version: result.value.version });
      },
    );
  // A route that forgets runMatchMutation: the conflict is still a 409 with the code (no state).
  app.post('/api/referee/matches/:id/unwrapped', async (c) => {
    const input = withMatchVersion({ refereeName: z.string().min(1) }).parse(await c.req.json());
    await db.transaction(async (tx) => {
      await tx.insert(games).values({ id: 'g-unwrapped', matchId: c.req.param('id'), index: 1 });
      await updateMatchGuarded(tx, c.req.param('id'), input.version, { refereeName: input.refereeName });
    });
    return c.json({ ok: true });
  });
  registerErrorHandlers(app);
  return app;
}

function post(app: Hono, requestId: string, payload: unknown) {
  return app.request('/api/referee/matches/match-1/name', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-request-id': requestId },
    body: JSON.stringify(payload),
  });
}

describe('PLT-001 AC3: optimistic locking by match version', () => {
  it('PLT-001 AC3: a successful mutation increases the version by one', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const app = buildApp(db);
      const res = await post(app, 'r1', { version: 1, refereeName: 'Jana Nováková' });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ id: 'match-1', version: 2 });
      const [row] = await db.select().from(matches).where(eq(matches.id, 'match-1'));
      expect(row.version).toBe(2);
      expect(row.refereeName).toBe('Jana Nováková');
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC3: a stale version gets 409 with the current state and changes nothing', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      await db.insert(liveMatchStates).values({ matchId: 'match-1', currentSet: 2, pointsA: 5, pointsB: 3, lastTapSeq: 9, undoHistory: [{ secret: 'taps' }] });
      await db.insert(games).values({ id: 'g1', matchId: 'match-1', index: 1, pointsA: 11, pointsB: 7, endedAt: new Date() });
      const app = buildApp(db);
      expect((await post(app, 'r1', { version: 1, refereeName: 'Peter Horváth' })).status).toBe(200);

      const res = await post(app, 'r2', { version: 1, refereeName: 'Zuzana Kováčová' });
      expect(res.status).toBe(409);
      const body = (await res.json()) as { code: string; match: Record<string, unknown> };
      expect(body.code).toBe('STALE_VERSION');
      expect(body.match).not.toHaveProperty('refereeName');
      expect(body.match).toMatchObject({
        id: 'match-1',
        version: 2,
        status: 'in_play',
        locked: true,
        live: { currentSet: 2, pointsA: 5, pointsB: 3, lastTapSeq: 9 },
        games: [{ index: 1, pointsA: 11, pointsB: 7 }],
      });
      const [row] = await db.select().from(matches).where(eq(matches.id, 'match-1'));
      expect(row.version).toBe(2);
      expect(row.refereeName).toBe('Peter Horváth');
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC3: the 409 body holds no private field (no age, sex, contact, token hash, device id)', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      await db.insert(liveMatchStates).values({ matchId: 'match-1', undoHistory: [{ secret: 'taps' }] });
      const app = buildApp(db);
      const res = await post(app, 'r1', { version: 7, refereeName: 'Jana Nováková' });
      expect(res.status).toBe(409);
      const text = JSON.stringify(await res.json());
      expect(text).not.toMatch(/device-secret-1|lockDeviceId|undoHistory|"(age|sex|email|phone|token\w*|hash\w*|pin\w*|contact\w*)"/i);
      const body = JSON.parse(text) as { code: string; match: Record<string, unknown> };
      expect(Object.keys(body).sort()).toEqual(['code', 'match']);
      expect(Object.keys(body.match).sort()).toEqual([
        'bestOf', 'games', 'id', 'live', 'locked', 'playerAId', 'playerBId', 'queuePosition',
        'round', 'stage', 'startLeft', 'status', 'tableId', 'version', 'winnerId',
      ]);
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC3: two concurrent writers with the same version give exactly one success', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const app = buildApp(db);
      const results = await Promise.all(
        Array.from({ length: 8 }, (_, i) => post(app, `c${i}`, { version: 1, refereeName: `Referee ${i}` })),
      );
      const statuses = results.map((r) => r.status).sort();
      expect(statuses.filter((s) => s === 200)).toHaveLength(1);
      expect(statuses.filter((s) => s === 409)).toHaveLength(7);
      const [row] = await db.select().from(matches).where(eq(matches.id, 'match-1'));
      expect(row.version).toBe(2);
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC3 & AC2: a replayed request id returns its first result, not a 409', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const app = buildApp(db);
      const first = await post(app, 'same-id', { version: 1, refereeName: 'Jana Nováková' });
      expect(first.status).toBe(200);
      const replay = await post(app, 'same-id', { version: 1, refereeName: 'Jana Nováková' });
      expect(replay.status).toBe(200);
      expect(replay.headers.get('X-Idempotent-Replay')).toBe('true');
      expect(await replay.json()).toEqual({ id: 'match-1', version: 2 });
      const [row] = await db.select().from(matches).where(eq(matches.id, 'match-1'));
      expect(row.version).toBe(2);
      // A new request id with the same, now stale, version is a real conflict.
      expect((await post(app, 'other-id', { version: 1, refereeName: 'Jana Nováková' })).status).toBe(409);
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC3: a missing or malformed version is 400 VALIDATION_ERROR on field version, never 409', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const app = buildApp(db);
      let i = 0;
      for (const bad of [undefined, null, '1', 1.5, 0, -1, 2147483648, true, [1]]) {
        const res = await post(app, `bad-${i++}`, { refereeName: 'Jana Nováková', ...(bad === undefined ? {} : { version: bad }) });
        expect(res.status).toBe(400);
        expect(await res.json()).toEqual({ code: 'VALIDATION_ERROR', field: 'version' });
      }
      const [row] = await db.select().from(matches).where(eq(matches.id, 'match-1'));
      expect(row.version).toBe(1);
      expect(matchVersionSchema.safeParse(1).success).toBe(true);
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC3: an unknown match is 404, and a stale version rolls back everything the callback wrote', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const app = buildApp(db);
      const missing = await app.request('/api/referee/matches/nope/name', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'nf' },
        body: JSON.stringify({ version: 1, refereeName: 'Jana Nováková' }),
      });
      expect(missing.status).toBe(404);

      const result = await runMatchMutation(db, async (tx) => {
        await tx.insert(games).values({ id: 'g-rollback', matchId: 'match-1', index: 1 });
        return updateMatchGuarded(tx, 'match-1', 99, { status: 'completed' });
      });
      expect(result.ok).toBe(false);
      expect(await db.select().from(games).where(eq(games.id, 'g-rollback'))).toHaveLength(0);
      const [row] = await db.select().from(matches).where(eq(matches.id, 'match-1'));
      expect(row.status).toBe('in_play');
    } finally {
      await cleanup();
    }
  });
});

describe('PLT-001 AC3: guard edge cases', () => {
  it('PLT-001 AC3: the same request id after a 409 returns the same 409 with X-Idempotent-Replay', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const app = buildApp(db);
      const first = await post(app, 'conflict-id', { version: 5, refereeName: 'Jana Nováková' });
      expect(first.status).toBe(409);
      const firstBody = await first.json();
      const replay = await post(app, 'conflict-id', { version: 1, refereeName: 'Jana Nováková' });
      expect(replay.status).toBe(409);
      expect(replay.headers.get('X-Idempotent-Replay')).toBe('true');
      expect(await replay.json()).toEqual(firstBody);
      const [row] = await db.select().from(matches).where(eq(matches.id, 'match-1'));
      expect(row.version).toBe(1);
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC3: an expired lock gives locked: false', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      await db.update(matches).set({ lockExpiry: new Date(Date.now() - 1000) }).where(eq(matches.id, 'match-1'));
      const state = await readRefereeMatchState(db, 'match-1');
      expect(state?.locked).toBe(false);
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC3: a route that runs the guard in its own transaction still gets 409 STALE_VERSION and rolls back other writes', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const app = buildApp(db);
      const res = await app.request('/api/referee/matches/match-1/unwrapped', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ version: 42, refereeName: 'Jana Nováková' }),
      });
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ code: 'STALE_VERSION' });
      expect(await db.select().from(games).where(eq(games.id, 'g-unwrapped'))).toHaveLength(0);
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC3: another conflict code is answered with the current state, and the guard needs a transaction', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const result = await runMatchMutation(db, async () => {
        throw new MatchConflictError('match-1', 'MATCH_LOCKED');
      });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.body.code).toBe('MATCH_LOCKED');
        expect(result.body.match.id).toBe('match-1');
      }
      // @ts-expect-error a bare db is not a transaction
      const bare = updateMatchGuarded(db, 'match-1', 1, {});
      await bare.catch(() => undefined);
    } finally {
      await cleanup();
    }
  });
});
