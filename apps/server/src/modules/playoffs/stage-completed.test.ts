import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { describe, it, expect } from 'vitest';
import { createApp } from '../../app.js';
import { createTestDatabase } from '../../lib/test-db.js';
import { divisions } from '../divisions/schema.js';
import { emitBracketChanged } from '../live/service.js';
import { matches } from '../scoring/schema.js';
import { addPlayers, seedBase, signIn, symmetricGroup, type Db } from './helpers.test-util.js';
import { advanceDecidedMatches, placingsFixed } from './service.js';

/** #936: the divisions stage route moves a division to `completed` only once its final placings are fixed. */

interface Reply { status: number; body: any } // eslint-disable-line @typescript-eslint/no-explicit-any

async function withAdmin<R>(fn: (db: Db, call: (method: string, path: string, body?: unknown) => Promise<Reply>) => Promise<R>): Promise<R> {
  const t = await createTestDatabase();
  try {
    const app = createApp({ db: t.db });
    const cookie = await signIn(t.db, 'admin@example.test', 'platform_admin');
    const call = async (method: string, path: string, body?: unknown): Promise<Reply> => {
      const res = await app.request(`/api/admin/${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', Cookie: cookie, ...(method !== 'GET' ? { 'x-request-id': randomUUID() } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await res.text();
      return { status: res.status, body: text ? JSON.parse(text) : null };
    };
    return await fn(t.db, call);
  } finally {
    await t.cleanup();
  }
}

/** Two alike groups of three, top 2 advance; the confirmed bracket has two semi-finals, the final and the third-place match. */
async function confirmedBracket(db: Db, call: (method: string, path: string, body?: unknown) => Promise<Reply>) {
  await seedBase(db, { mode: 'per_group', count: 2 });
  const p = await addPlayers(db, ['a1', 'a2', 'a3', 'b1', 'b2', 'b3']);
  await symmetricGroup(db, 'ga', [p.a1!, p.a2!, p.a3!]);
  await symmetricGroup(db, 'gb', [p.b1!, p.b2!, p.b3!]);
  expect((await call('POST', 'playoffs/d1/seed-draw')).status).toBe(200);
  const preview = await call('GET', 'playoffs/d1/bracket-preview');
  expect((await call('POST', 'playoffs/d1/bracket', { mode: 'byes', version: preview.body.version })).status).toBe(201);
  const rows = await db.select().from(matches).where(and(eq(matches.divisionId, 'd1'), eq(matches.stage, 'playoff')));
  const semis = rows.filter((m) => m.round === 1);
  const final = rows.find((m) => m.round === 2 && rows.some((s) => s.nextMatchId === m.id))!;
  const third = rows.find((m) => m.round === 2 && rows.some((s) => s.loserNextMatchId === m.id))!;
  expect(semis).toHaveLength(2);
  return { semis, final, third };
}

/** Side A wins the match, then the advance and the bracket refresh in the same transaction, as a finish does. */
async function decide(db: Db, id: string) {
  const [m] = await db.select().from(matches).where(eq(matches.id, id));
  await db.transaction(async (tx) => {
    await tx.update(matches).set({ status: 'completed', winnerId: m!.playerAId, tableId: null, queuePosition: null }).where(eq(matches.id, id));
    await advanceDecidedMatches(tx, 'current'); // as the finish paths do before the bracket refresh (#903)
    await emitBracketChanged(tx, { tournamentId: 'current' });
  });
}

const stageOf = async (db: Db) => (await db.select().from(divisions).where(eq(divisions.id, 'd1')))[0]!.stage;

describe('BRK-006 AC1, DIV-004 AC1: the stage route completes a division only with its placings fixed (#936)', () => {
  it('BRK-006 AC1: PATCH stage completed is refused with 409 field placings before the final and the third-place match are decided, and accepted after', async () => {
    await withAdmin(async (db, call) => {
      const { semis, final, third } = await confirmedBracket(db, call);
      expect(await stageOf(db)).toBe('playoffs');

      const beforeAny = await call('PATCH', 'divisions/d1/stage', { stage: 'completed' });
      expect(beforeAny.status).toBe(409);
      expect(beforeAny.body).toMatchObject({ code: 'INVALID_STATE', field: 'placings' });
      expect(await placingsFixed(db, 'd1')).toBe(false);

      for (const s of semis) await decide(db, s.id);
      await decide(db, final.id);
      // The final alone is not enough: the third-place match is still open.
      const finalOnly = await call('PATCH', 'divisions/d1/stage', { stage: 'completed' });
      expect(finalOnly.status).toBe(409);
      expect(finalOnly.body).toMatchObject({ field: 'placings' });
      expect(await stageOf(db)).toBe('playoffs');

      await decide(db, third.id);
      expect(await placingsFixed(db, 'd1')).toBe(true);
      const done = await call('PATCH', 'divisions/d1/stage', { stage: 'completed' });
      expect(done.status).toBe(200);
      expect(await stageOf(db)).toBe('completed');
    });
  });

  it('BRK-006 AC1: a division in its group stage cannot jump to completed through the stage route', async () => {
    await withAdmin(async (db, call) => {
      await seedBase(db, { stage: 'group_stage' });
      const p = await addPlayers(db, ['g1', 'g2', 'g3']);
      await symmetricGroup(db, 'ga', [p.g1!, p.g2!, p.g3!]);
      const res = await call('PATCH', 'divisions/d1/stage', { stage: 'completed' });
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({ field: 'placings' });
      expect(await stageOf(db)).toBe('group_stage');
    });
  });

  it('DIV-004 AC1: moves to the other stages are unchanged by the placings check (group_stage to playoffs needs no bracket)', async () => {
    await withAdmin(async (db, call) => {
      await seedBase(db, { stage: 'group_stage' });
      // Two groups of three: 6 players go on to a bracket (fewer skip it, BRK-001 item 4).
      const p = await addPlayers(db, ['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
      await symmetricGroup(db, 'ga', [p.h1!, p.h2!, p.h3!]);
      await symmetricGroup(db, 'gb', [p.h4!, p.h5!, p.h6!]);
      const res = await call('PATCH', 'divisions/d1/stage', { stage: 'playoffs' });
      expect(res.status).toBe(200);
      expect(await stageOf(db)).toBe('playoffs');
    });
  });

  it('BRK-006 AC1: POST playoffs/:divisionId/complete still completes the division (it fixes the placings before the stage move)', async () => {
    await withAdmin(async (db, call) => {
      const { semis, final, third } = await confirmedBracket(db, call);
      for (const s of semis) await decide(db, s.id);
      await decide(db, final.id);
      await decide(db, third.id);
      const view = await call('GET', 'playoffs/d1/placings');
      expect(view.body).toMatchObject({ status: 'fixed' });
      const done = await call('POST', 'playoffs/d1/complete', { version: view.body.version });
      expect(done.status).toBe(200);
      expect(await stageOf(db)).toBe('completed');
    });
  });
});
