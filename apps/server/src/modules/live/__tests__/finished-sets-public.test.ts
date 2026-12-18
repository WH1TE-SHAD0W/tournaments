import { describe, expect, it, vi } from 'vitest';
import pg from 'pg';
import { Hono } from 'hono';
import { eq } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import { createPublicRoutes } from '../../public/routes.js';
import { expectPublicResponse } from '../../public/__tests__/public-fields.js';
import { publicTablesSchema, type PublicTables } from '../../public/schemas.js';
import { tournaments } from '../../tournament/schema.js';
import { divisions } from '../../divisions/schema.js';
import { tables } from '../../tables/schema.js';
import { players } from '../../registration/schema.js';
import { matches, games } from '../../scoring/schema.js';
import { liveMatchStates } from '../../scoring/live-schema.js';
import { readTableSnapshot } from '../snapshot.js';
import { readAdminTablesBoard, readTablesSnapshot } from '../tables-snapshot.js';
import { publicTableSnapshotSchema, type PublicTableSnapshot } from '../snapshot-schema.js';

// #993: the finished sets of the match in play with their stamps, and the set and match start times, on the public
// table snapshot (DSH-007 item 2, SCO-014 item 1). Synthetic Slovak names only (docs/05-slovak.md).

type Db = Awaited<ReturnType<typeof createTestDatabase>>['db'];

const A = '00000000-0000-4000-8000-0000000009a1';
const B = '00000000-0000-4000-8000-0000000009b1';

const T0 = new Date('2026-12-29T09:00:00.000Z');
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);

function appFor(db: Db) {
  const app = new Hono().route('/api/public', createPublicRoutes(db));
  registerErrorHandlers(app);
  return app;
}

/** Table t1 plays m-live (best of 5), its set 1 open since 09:00; table t2 is free. */
async function seed(db: Db) {
  await db.insert(tournaments).values({ id: 'current', name: 'Rally', date: '2026-12-29', venue: 'Bratislava', refereePinHash: 'pin-hash-secret' });
  await db.insert(divisions).values({ id: 'd1', tournamentId: 'current', name: 'Muži' });
  await db.insert(tables).values([
    { id: 't1', tournamentId: 'current', label: 'Stôl 1', status: 'in_play', eventSeq: 4 },
    { id: 't2', tournamentId: 'current', label: 'Stôl 2' },
  ]);
  const person = (id: string, name: string) => ({ tournamentId: 'current',
    id, name, age: 15, sex: 'F', phone: '+421900111222', email: 'private@example.test', personalTokenHash: 'token-hash-secret',
  });
  await db.insert(players).values([person(A, 'Jozef Horváth'), person(B, 'Mária Nováková')]);
  await db.insert(matches).values({
    id: 'm-live', divisionId: 'd1', round: 1, playerAId: A, playerBId: B, tableId: 't1', queuePosition: 1, status: 'in_play',
    bestOf: 5, refereeName: 'Martin Tóth', lockDeviceId: 'device-secret', lockExpiry: new Date(Date.now() + 60_000),
  });
  await db.insert(games).values({ id: 'g1', matchId: 'm-live', index: 1, pointsA: 3, pointsB: 2, startedAt: at(0) });
  await db.insert(liveMatchStates).values({ matchId: 'm-live', currentSet: 1, pointsA: 3, pointsB: 2, firstServer: 'A' });
}

/** Finishes the open set at `minutes` with its points and opens the next one (stamped or not). */
async function finishSet(db: Db, index: number, pointsA: number, pointsB: number, minutes: number, nextStamped = true) {
  await db.update(games).set({ pointsA, pointsB, endedAt: at(minutes) }).where(eq(games.id, `g${index}`));
  await db.insert(games).values({ id: `g${index + 1}`, matchId: 'm-live', index: index + 1, startedAt: nextStamped ? at(minutes + 1) : null });
  await db.update(liveMatchStates).set({ currentSet: index + 1, pointsA: 0, pointsB: 0 }).where(eq(liveMatchStates.matchId, 'm-live'));
}

async function current(db: Db): Promise<NonNullable<PublicTableSnapshot['current']>> {
  const one = await readTableSnapshot(db, 't1');
  const all = await readTablesSnapshot(db);
  // both public routes build the same shape (`buildTableSnapshot`)
  expect(all.tables.find((t) => t.id === 't1')?.current).toEqual(one?.current);
  expect(one?.current).not.toBeNull();
  return one!.current!;
}

const dataQueries = (spy: { mock: { calls: unknown[][] } }) =>
  spy.mock.calls.filter((call) => /^\s*select/i.test(String((call[0] as { text?: string })?.text ?? call[0]))).length;

describe('DSH-007 AC2 / SCO-014 AC1: finished sets and start times on the public table snapshot (#993)', () => {
  it('DSH-007 AC2: one finished set, then two, each with its points and both stamps, in set order', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      expect((await current(db)).games).toEqual([]);

      await finishSet(db, 1, 11, 7, 8);
      expect((await current(db)).games).toEqual([
        { index: 1, pointsA: 11, pointsB: 7, startedAt: '2026-12-29T09:00:00.000Z', endedAt: '2026-12-29T09:08:00.000Z' },
      ]);

      await finishSet(db, 2, 9, 11, 19);
      const now = await current(db);
      expect(now.games).toEqual([
        { index: 1, pointsA: 11, pointsB: 7, startedAt: '2026-12-29T09:00:00.000Z', endedAt: '2026-12-29T09:08:00.000Z' },
        { index: 2, pointsA: 9, pointsB: 11, startedAt: '2026-12-29T09:09:00.000Z', endedAt: '2026-12-29T09:19:00.000Z' },
      ]);
      expect(now.sets).toEqual([1, 1]); // the sets won still count the same finished rows
      expect(now.setIndex).toBe(2);
    } finally {
      await cleanup();
    }
  });

  it('SCO-014 AC1: a set row with no start stamp answers startedAt null; endedAt is always set', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      await finishSet(db, 1, 11, 4, 7, false); // set 2 opens without a stamp
      await finishSet(db, 2, 11, 6, 15);
      const now = await current(db);
      expect(now.games[1]).toEqual({ index: 2, pointsA: 11, pointsB: 6, startedAt: null, endedAt: '2026-12-29T09:15:00.000Z' });
      expect(now.games.every((g) => typeof g.endedAt === 'string')).toBe(true);
    } finally {
      await cleanup();
    }
  });

  it('SCO-014 AC1: setStartedAt comes from the open set row and matchStartedAt from set 1; null without a stamp', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      let now = await current(db);
      expect(now.setStartedAt).toBe('2026-12-29T09:00:00.000Z');
      expect(now.matchStartedAt).toBe('2026-12-29T09:00:00.000Z');

      await finishSet(db, 1, 11, 7, 8);
      now = await current(db);
      expect(now.setStartedAt).toBe('2026-12-29T09:09:00.000Z');
      expect(now.matchStartedAt).toBe('2026-12-29T09:00:00.000Z');

      await finishSet(db, 2, 11, 3, 16, false);
      now = await current(db);
      expect(now.setStartedAt).toBeNull();
      expect(now.matchStartedAt).toBe('2026-12-29T09:00:00.000Z');

      await db.update(games).set({ startedAt: null }).where(eq(games.id, 'g1'));
      expect((await current(db)).matchStartedAt).toBeNull();
    } finally {
      await cleanup();
    }
  });

  it('DSH-007 AC2: a table with nothing in play answers current null on both routes', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const app = appFor(db);
      expect(((await (await app.request('/api/public/tables/t2')).json()) as PublicTableSnapshot).current).toBeNull();
      const all = (await (await app.request('/api/public/tables')).json()) as PublicTables;
      expect(all.tables.find((t) => t.id === 't2')?.current).toBeNull();
    } finally {
      await cleanup();
    }
  });

  it('PRV-001: the strict schema lets no other field through; no sex, age, contact, device or lock; the admin board keeps its shape', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      await finishSet(db, 1, 11, 7, 8);
      const app = appFor(db);
      const one = (await (await app.request('/api/public/tables/t1')).json()) as PublicTableSnapshot & { current: NonNullable<PublicTableSnapshot['current']> };
      expectPublicResponse(one, publicTableSnapshotSchema);
      const all = await (await app.request('/api/public/tables')).json();
      expectPublicResponse(all, publicTablesSchema);
      expect(Object.keys(one.current.games[0]).sort()).toEqual(['endedAt', 'index', 'pointsA', 'pointsB', 'startedAt']);
      const text = JSON.stringify([one, all]);
      for (const secret of ['device-secret', 'private@example.test', '+421900111222', 'hash-secret', '"F"', '"age"', '"sex"']) {
        expect(text).not.toContain(secret);
      }
      // a stray field in a set is refused by the strict schema
      const extra = { ...one, current: { ...one.current, games: [{ ...one.current.games[0], refereeDeviceId: 'x' }] } };
      expect(publicTableSnapshotSchema.safeParse(extra).success).toBe(false);

      const board = await readAdminTablesBoard(db);
      const boardCurrent = board.tables.find((t) => t.id === 't1')?.current as Record<string, unknown>;
      expect(boardCurrent).not.toHaveProperty('games');
      expect(boardCurrent).not.toHaveProperty('setStartedAt');
      expect(boardCurrent).not.toHaveProperty('matchStartedAt');
    } finally {
      await cleanup();
    }
  });

  it('DSH-007 AC2: the reads stay at three queries with more sets and more tables in play (none per table or per set)', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const count = async (read: () => Promise<unknown>) => {
        const spy = vi.spyOn(pg.Client.prototype, 'query');
        try {
          await read();
          return dataQueries(spy);
        } finally {
          spy.mockRestore();
        }
      };
      expect(await count(() => readTableSnapshot(db, 't1'))).toBe(3);
      expect(await count(() => readTablesSnapshot(db))).toBe(3);

      await finishSet(db, 1, 11, 7, 8);
      await finishSet(db, 2, 9, 11, 19);
      await finishSet(db, 3, 11, 5, 28);
      await db.insert(tables).values(Array.from({ length: 20 }, (_, i) => ({ id: `x${i}`, tournamentId: 'current', label: `Stôl ${i + 3}` })));
      await db.insert(matches).values(
        Array.from({ length: 20 }, (_, i) => ({ id: `mx${i}`, divisionId: 'd1', round: 9, playerAId: A, playerBId: B, tableId: `x${i}`, queuePosition: 1, status: 'in_play' as const, bestOf: 5 })),
      );
      await db.insert(games).values(
        Array.from({ length: 20 }, (_, i) => [1, 2, 3].map((index) => ({
          id: `gx${i}-${index}`, matchId: `mx${i}`, index, pointsA: 11, pointsB: 9, startedAt: at(index * 10), endedAt: index < 3 ? at(index * 10 + 8) : null,
        }))).flat(),
      );

      expect(await count(() => readTableSnapshot(db, 't1'))).toBe(3);
      expect(await count(() => readTablesSnapshot(db))).toBe(3);
      const all = await readTablesSnapshot(db);
      expect(all.tables.find((t) => t.id === 'x7')?.current?.games).toHaveLength(2);
      expect(all.tables.find((t) => t.id === 'x7')?.current?.setStartedAt).toBe('2026-12-29T09:30:00.000Z');
      expect(all.tables.find((t) => t.id === 't1')?.current?.games).toHaveLength(3);
    } finally {
      await cleanup();
    }
  }, 60_000);
});
