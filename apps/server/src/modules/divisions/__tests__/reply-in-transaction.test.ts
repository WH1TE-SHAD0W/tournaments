import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { eq } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import type { Db } from '../../../lib/db.js';
import { tournaments } from '../../tournament/schema.js';
import { players } from '../../registration/schema.js';
import { auditEntries } from '../../audit/schema.js';
import { matches } from '../../scoring/schema.js';
import { idempotencyRequests } from '../../idempotency/schema.js';
import { answerLostAfterCommit, serverBackTenMinutesLater } from '../../idempotency/__tests__/lost-answer.js';
import { groups } from '../group-schema.js';
import { divisions } from '../schema.js';
import { createDivisionsRoutes } from '../routes.js';
import { createDivisionsService } from '../service.js';

const post = (id: string, body: unknown) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'x-request-id': id },
  body: JSON.stringify(body),
});

/** A tournament with one pool division of six active players; the router's answers are lost after the commit. */
async function setUp(db: Db) {
  await db.insert(tournaments).values({
    id: 'current', name: 'Slovenský pohár 2026', date: '2026-12-29', venue: 'Bratislava', status: 'Running', refereePinHash: 'test-pin-hash-not-real',
  });
  const divId = randomUUID();
  await createDivisionsService().createDivision(db, { id: divId, tournamentId: 'current', name: 'Muži 18–35', minAge: 18, maxAge: 35, sexRule: 'male', groupSize: 3, qualifiersCount: 2, bracketMode: 'byes', tieDecider: 'head_to_head', bestOfOverrides: '{}', stage: 'pool' });
  const playerIds: string[] = [];
  for (let i = 1; i <= 6; i++) {
    const id = randomUUID();
    playerIds.push(id);
    await db.insert(players).values({ tournamentId: 'current', id, name: `Hráč ${i}`, age: 20 + i, sex: 'M', status: 'active', source: 'admin', divisionId: divId, personalTokenHash: `token-758-${i}`, arrivedAt: new Date() });
  }
  const app = registerErrorHandlers(new Hono().route('/api/divisions', createDivisionsRoutes(answerLostAfterCommit(db))));
  return { app, divId, playerIds };
}

/** Sends the request, checks its reply committed as final, lets the server come back, and repeats it. */
async function sendLoseAndRepeat(db: Db, app: Hono, path: string, requestId: string, body: unknown, status: number) {
  const first = await app.request(path, post(requestId, body));
  expect(first.status).toBe(status);
  const firstBody = await first.json();
  const [row] = await db.select().from(idempotencyRequests).where(eq(idempotencyRequests.requestId, requestId));
  expect(row.status).toBe(status);
  await serverBackTenMinutesLater(db);
  const repeat = await app.request(path, post(requestId, body));
  expect(repeat.status).toBe(status);
  expect(repeat.headers.get('X-Idempotent-Replay')).toBe('true');
  expect(await repeat.json()).toEqual(firstBody);
  return firstBody;
}

const auditsOf = async (db: Db, what: string) => (await db.select().from(auditEntries)).filter((a) => a.what === what);

describe('PLT-001 AC2 (#758): the division and group routes that create something store their reply in their own transaction', () => {
  it('PLT-001 AC2: creating a division whose answer is lost after the commit is answered with the first 201, not created or refused again', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { app } = await setUp(db);
      const newId = randomUUID();
      await sendLoseAndRepeat(db, app as unknown as Hono, '/api/divisions', 'req-758-div', { id: newId, tournamentId: 'current', name: 'Ženy' }, 201);
      expect(await db.select().from(divisions).where(eq(divisions.id, newId))).toHaveLength(1);
      expect(await auditsOf(db, 'division.create')).toHaveLength(2); // the set-up's division and this one
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC2: splitting a division whose answer is lost after the commit is not split again', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { app, divId, playerIds } = await setUp(db);
      const newId = randomUUID();
      await sendLoseAndRepeat(db, app as unknown as Hono, '/api/divisions/split', 'req-758-split', { sourceDivisionId: divId, newDivision: { id: newId, name: 'Muži 18–35 B' }, playerIds: playerIds.slice(0, 2) }, 201);
      expect(await db.select().from(players).where(eq(players.divisionId, newId))).toHaveLength(2);
      expect(await auditsOf(db, 'division.split')).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC2: a group draw whose answer is lost after the commit is not drawn again', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { app, divId } = await setUp(db);
      const first = (await sendLoseAndRepeat(db, app as unknown as Hono, `/api/divisions/${divId}/draw`, 'req-758-draw', { seed: 7 }, 200)) as { groups: Array<{ id: string }> };
      const stored = await db.select().from(groups).where(eq(groups.divisionId, divId));
      expect(stored.map((g) => g.id).sort()).toEqual(first.groups.map((g) => g.id).sort());
      expect(await auditsOf(db, 'division.draw')).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC2: starting a division whose answer is lost after the commit does not generate its groups again', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { app, divId } = await setUp(db);
      const first = (await sendLoseAndRepeat(db, app as unknown as Hono, `/api/divisions/${divId}/start`, 'req-758-start', { seed: 42 }, 200)) as { groups: Array<{ id: string }> };
      expect(first.groups).toHaveLength(2);
      expect(await db.select().from(groups).where(eq(groups.divisionId, divId))).toHaveLength(2);
      expect(await auditsOf(db, 'division.start')).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC2: locking the groups whose answer is lost after the commit keeps one set of fixtures and the first answer', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { app, divId } = await setUp(db);
      expect((await app.request(`/api/divisions/${divId}/start`, post('req-758-lock-start', { seed: 42 }))).status).toBe(200);
      const first = (await sendLoseAndRepeat(db, app as unknown as Hono, `/api/divisions/${divId}/lock`, 'req-758-lock', {}, 200)) as { matchesCount: number };
      expect(first.matchesCount).toBe(6); // two groups of three: three matches each
      expect(await db.select().from(matches).where(eq(matches.divisionId, divId))).toHaveLength(6);
      expect(await auditsOf(db, 'division.lock_groups')).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });
});
