import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { registerErrorHandlers } from '../../lib/errors.js';
import { auditEntries } from '../audit/schema.js';
import { divisions } from '../divisions/schema.js';
import { idempotencyRequests } from '../idempotency/schema.js';
import { answerLostAfterCommit, serverBackTenMinutesLater } from '../idempotency/__tests__/lost-answer.js';
import { matches } from '../scoring/schema.js';
import { createTestDatabase } from '../../lib/test-db.js';
import { createPlayoffsRoutes } from './routes.js';
import { addPlayers, seedBase, symmetricGroup, type Db, type Reply } from './helpers.test-util.js';

/** The playoffs router on a database whose idempotency middleware can no longer save the reply after the commit. */
const lostAnswerApp = (db: Db) => registerErrorHandlers(new Hono().route('/api/playoffs', createPlayoffsRoutes(answerLostAfterCommit(db)))) as unknown as Hono;

const post = (requestId: string, body?: unknown) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'x-request-id': requestId },
  body: body === undefined ? undefined : JSON.stringify(body),
});

/**
 * Sends the request, checks its reply committed as final, lets the server come back, and repeats it; `rows` counts what
 * the change creates (matches, draws, audit entries), which the repeat must not add to.
 */
async function sendLoseAndRepeat(db: Db, app: Hono, path: string, requestId: string, body: unknown, status: number, rows: () => Promise<number>): Promise<Reply['body']> {
  const first = await app.request(path, post(requestId, body));
  expect(first.status).toBe(status);
  const firstBody = (await first.json()) as Reply['body'];
  const [row] = await db.select().from(idempotencyRequests).where(eq(idempotencyRequests.requestId, requestId));
  expect(row!.status).toBe(status);
  const created = await rows();
  expect(created).toBeGreaterThan(0);
  await serverBackTenMinutesLater(db);
  const repeat = await app.request(path, post(requestId, body));
  expect(repeat.status).toBe(status);
  expect(repeat.headers.get('X-Idempotent-Replay')).toBe('true');
  expect(await repeat.json()).toEqual(firstBody);
  expect(await rows()).toBe(created);
  return firstBody;
}

const audits = async (db: Db, what: string) => db.select().from(auditEntries).where(eq(auditEntries.what, what));
const auditCount = (db: Db, what: string) => async () => (await audits(db, what)).length;
const matchesOf = (db: Db, stage: 'playoff' | 'decider') => db.select().from(matches).where(and(eq(matches.divisionId, 'd1'), eq(matches.stage, stage)));

/** Three alike groups of three, top 2 advance: the six qualifiers wait for a seed draw. */
async function seedDrawPending(db: Db) {
  await seedBase(db, { mode: 'per_group', count: 2 });
  const p = await addPlayers(db, ['a1', 'a2', 'a3', 'b1', 'b2', 'b3', 'c1', 'c2', 'c3']);
  await symmetricGroup(db, 'ga', [p.a1!, p.a2!, p.a3!]);
  await symmetricGroup(db, 'gb', [p.b1!, p.b2!, p.b3!]);
  await symmetricGroup(db, 'gc', [p.c1!, p.c2!, p.c3!]);
}

async function withDb(fn: (db: Db) => Promise<void>) {
  const t = await createTestDatabase();
  try {
    await fn(t.db);
  } finally {
    await t.cleanup();
  }
}

describe('PLT-001 AC2 (#1193): the playoffs routes that create a draw or matches store their reply in their own transaction', () => {
  it('PLT-001 AC2: a seed draw whose answer is lost after the commit is replayed, not drawn again', async () => {
    await withDb(async (db) => {
      await seedDrawPending(db);
      const app = lostAnswerApp(db);
      const tieDraw = async () => (await db.select().from(divisions).where(eq(divisions.id, 'd1')))[0]!.tieDraw;
      let drawnFirst: unknown;
      const body = await sendLoseAndRepeat(db, app, '/api/playoffs/d1/seed-draw', 'req-1193-seed', undefined, 200, async () => {
        drawnFirst ??= await tieDraw(); // the stored draw right after the first request
        return (await audits(db, 'playoffs.seed_draw')).length;
      });
      expect(body.drawn).toBeGreaterThan(0);
      expect(drawnFirst).not.toBeNull();
      expect(await tieDraw()).toEqual(drawnFirst); // the repeat did not draw again
    });
  });

  it('PLT-001 AC2: a tie decider whose answer is lost after the commit is replayed, and its matches are not created again', async () => {
    await withDb(async (db) => {
      await seedBase(db, { mode: 'total', count: 3 }); // a2 and b2 are level for the last of 3 spots
      const p = await addPlayers(db, ['a1', 'a2', 'a3', 'b1', 'b2', 'b3']);
      await symmetricGroup(db, 'ga', [p.a1!, p.a2!, p.a3!]);
      await symmetricGroup(db, 'gb', [p.b1!, p.b2!, p.b3!]);
      const app = lostAnswerApp(db);
      const body = await sendLoseAndRepeat(db, app, '/api/playoffs/d1/tie-decider', 'req-1193-decider', { decider: 'play_in' }, 200, async () => (await matchesOf(db, 'decider')).length + (await audits(db, 'playoffs.tie_decider')).length);
      expect(body.matchIds).toHaveLength(1);
      expect(await matchesOf(db, 'decider')).toHaveLength(1);
    });
  });

  it('PLT-001 AC2: confirming the bracket whose answer is lost after the commit is answered with the first 201, its matches not created again', async () => {
    await withDb(async (db) => {
      await seedDrawPending(db);
      const app = lostAnswerApp(db);
      expect((await app.request('/api/playoffs/d1/seed-draw', post('req-1193-pre'))).status).toBe(200);
      const preview = (await (await app.request('/api/playoffs/d1/bracket-preview')).json()) as { canConfirm: boolean; version: string };
      expect(preview.canConfirm).toBe(true);
      await sendLoseAndRepeat(db, app, '/api/playoffs/d1/bracket', 'req-1193-bracket', { mode: 'byes', version: preview.version }, 201, async () => (await matchesOf(db, 'playoff')).length);
      expect(await audits(db, 'playoffs.confirm_bracket')).toHaveLength(1);
    });
  });

  it('PLT-001 AC2: a straight bracket draw whose answer is lost after the commit is replayed, not drawn again', async () => {
    await withDb(async (db) => {
      await seedBase(db);
      await db.update(divisions).set({ stage: 'started', smallDivisionChoice: 'straight_to_bracket' }).where(eq(divisions.id, 'd1'));
      await addPlayers(db, ['s1', 's2', 's3', 's4', 's5']);
      const app = lostAnswerApp(db);
      const body = await sendLoseAndRepeat(db, app, '/api/playoffs/d1/bracket-draw', 'req-1193-straight', undefined, 200, auditCount(db, 'playoffs.bracket_draw'));
      const [stored] = await db.select().from(divisions).where(eq(divisions.id, 'd1'));
      expect(stored!.bracketDraw).toMatchObject({ order: body.order });
      expect(await audits(db, 'playoffs.bracket_draw')).toHaveLength(1);
    });
  });
});
