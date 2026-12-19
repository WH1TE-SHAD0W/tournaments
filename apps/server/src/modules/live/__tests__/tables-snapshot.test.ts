import { describe, expect, it, vi } from 'vitest';
import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { sql } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import { createPublicRoutes } from '../../public/routes.js';
import { expectPublicResponse } from '../../public/__tests__/public-fields.js';
import { publicTablesSchema } from '../../public/schemas.js';
import { tournaments } from '../../tournament/schema.js';
import { divisions } from '../../divisions/schema.js';
import { tables } from '../../tables/schema.js';
import { players } from '../../registration/schema.js';
import { matches, games } from '../../scoring/schema.js';
import { liveMatchStates } from '../../scoring/live-schema.js';
import { emit } from '../../../lib/events.js';
import { readTablesSnapshot as getTablesSnapshot } from '../tables-snapshot.js';
import { tablesService } from '../../tables/service.js';
import type { PublicTableSnapshot } from '../snapshot-schema.js';

type Db = Awaited<ReturnType<typeof createTestDatabase>>['db'];
type Body = { tables: PublicTableSnapshot[] };

const NAMES = ['Jozef Horváth', 'Mária Nováková', 'Ján Kováč', 'Zuzana Kováčová'];
const IDS = NAMES.map(() => randomUUID());
const pid = (i: number) => IDS[i]!;

function appFor(db: Db) {
  const app = new Hono().route('/api/public', createPublicRoutes(db));
  registerErrorHandlers(app);
  return app;
}

/**
 * Ten tables: t01 plays (live set 3, two finished sets) with a called and a scheduled match behind it,
 * t02 only has a scheduled match, t03 is out of service, t04 to t10 are free and empty.
 */
async function seed(db: Db, withTournament = true) {
  if (withTournament) await db.insert(tournaments).values({ id: 'current', name: 'Rally', date: '2026-12-29', venue: 'Bratislava', refereePinHash: 'pin-hash-secret' });
  await db.insert(divisions).values({ id: 'd1', tournamentId: 'current', name: 'Muži' });
  await db.insert(tables).values(
    Array.from({ length: 10 }, (_, i) => {
      const n = String(i + 1).padStart(2, '0');
      return {
        id: `t${n}`, tournamentId: 'current', label: `Stôl ${i + 1}`,
        status: i === 0 ? ('in_play' as const) : i === 2 ? ('out_of_service' as const) : ('free' as const),
        eventSeq: i === 0 ? 7 : i === 1 ? 3 : 0,
      };
    }),
  );
  await db.insert(players).values(
    NAMES.map((name, i) => ({ tournamentId: 'current', id: pid(i), name, age: 37, sex: 'M', phone: '+421900111222', email: 'private@example.test', personalTokenHash: 'token-hash-secret' })),
  );
  await db.insert(matches).values([
    { id: 'm-live', divisionId: 'd1', round: 1, playerAId: pid(0), playerBId: pid(1), tableId: 't01', queuePosition: 1, status: 'in_play', bestOf: 3, refereeName: 'Martin Tóth', lockDeviceId: 'device-secret', lockExpiry: new Date(Date.now() + 60_000) },
    { id: 'm-called', divisionId: 'd1', round: 2, playerAId: pid(2), playerBId: pid(3), tableId: 't01', queuePosition: 2, status: 'called' },
    { id: 'm-next', divisionId: 'd1', round: 3, playerAId: pid(0), playerBId: pid(2), tableId: 't01', queuePosition: 3, status: 'scheduled' },
    { id: 'm-done', divisionId: 'd1', round: 0, playerAId: pid(0), playerBId: pid(3), tableId: 't01', queuePosition: 0, status: 'completed' },
    { id: 'm-t2', divisionId: 'd1', round: 4, playerAId: pid(1), playerBId: pid(3), tableId: 't02', queuePosition: 1, status: 'scheduled' },
  ]);
  await db.insert(games).values([
    { id: 'g1', matchId: 'm-live', index: 1, pointsA: 11, pointsB: 7, endedAt: new Date() },
    { id: 'g2', matchId: 'm-live', index: 2, pointsA: 5, pointsB: 11, endedAt: new Date() },
  ]);
  await db.insert(liveMatchStates).values({ matchId: 'm-live', currentSet: 3, pointsA: 4, pointsB: 2, firstServer: 'A' });
}

async function tap(db: Db, pointsA: number, pointsB: number) {
  await db.transaction(async (tx) => {
    await tx.update(liveMatchStates).set({ pointsA, pointsB }).where(sql`match_id = 'm-live'`);
    await emit(tx, 't01', { kind: 'refresh', what: 'match' });
  });
}

const dataQueries = (spy: { mock: { calls: unknown[][] } }) =>
  spy.mock.calls.filter((call) => /^\s*select/i.test(String((call[0] as { text?: string })?.text ?? call[0]))).length;

describe('PLT-002 AC1, AC2 / DSH-002 AC1: GET /api/public/tables', () => {
  it('PLT-002 AC1 / DSH-002 AC1: ten tables, with and without a match, one out of service, each with its own seq and queue', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const res = await appFor(db).request('/api/public/tables');
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-store');
      const body = (await res.json()) as Body;
      expectPublicResponse(body, publicTablesSchema);
      // #1094 AC2: natural order, "Stôl 2" before "Stôl 10".
      expect(body.tables.map((t) => t.label)).toEqual(Array.from({ length: 10 }, (_, i) => `Stôl ${i + 1}`));
      const by = new Map(body.tables.map((t) => [t.id, t]));
      const t1 = by.get('t01')!;
      expect(t1).toMatchObject({ status: 'in_play', seq: 7 });
      expect(t1.current).toMatchObject({ matchId: 'm-live', playerA: 'Jozef Horváth', playerB: 'Mária Nováková', sets: [1, 1], points: [4, 2], setIndex: 2, bestOf: 3 });
      expect(t1.queue.map((q) => [q.matchId, q.called, q.position])).toEqual([['m-called', true, 2], ['m-next', false, 3]]);
      expect(by.get('t02')).toEqual({
        id: 't02', label: 'Stôl 2', status: 'free', seq: 3, current: null,
        queue: [{ matchId: 'm-t2', position: 1, called: false, playerA: 'Mária Nováková', playerB: 'Zuzana Kováčová', stage: null }],
      });
      expect(by.get('t03')).toEqual({ id: 't03', label: 'Stôl 3', status: 'out_of_service', seq: 0, current: null, queue: [] });
      expect(by.get('t10')).toEqual({ id: 't10', label: 'Stôl 10', status: 'free', seq: 0, current: null, queue: [] });
      const text = JSON.stringify(body);
      expect(t1.current?.refereeName).toBe('Martin Tóth'); // SCO-003 AC3 / DSH-007 AC2 (#971)
      for (const secret of ['device-secret', 'token-hash-secret', 'private@example.test', '+421900111222', 'pin-hash-secret']) expect(text).not.toContain(secret);
      expect(text).not.toMatch(/"(age|sex|phone|email|lockDeviceId|lockExpiry|deviceId|version)"/);
      expect(text.match(/"refereeName"/g)).toHaveLength(1); // only the one match in play carries it
    } finally {
      await cleanup();
    }
  });

  it('#1094 AC1: labels "1".."12" are listed 1, 2, … 12 on the public tables and the admin list', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await db.insert(tournaments).values({ id: 'current', name: 'Rally', date: '2026-12-29', venue: 'Bratislava', refereePinHash: 'x' });
      const shuffled = [10, 3, 1, 12, 2, 11, 7, 4, 9, 5, 8, 6];
      await db.insert(tables).values(shuffled.map((n) => ({ id: `n${String(n).padStart(2, '0')}`, tournamentId: 'current', label: String(n) })));
      const expected = Array.from({ length: 12 }, (_, i) => String(i + 1));
      const body = (await (await appFor(db).request('/api/public/tables')).json()) as Body;
      expect(body.tables.map((t) => t.label)).toEqual(expected);
      expect((await tablesService.listTables(db, 'current')).map((t) => t.label)).toEqual(expected);
    } finally {
      await cleanup();
    }
  });

  it('PLT-002 AC1: no tables at all answers an empty list; the same match shape as the single table', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await db.insert(tournaments).values({ id: 'current', name: 'Rally', date: '2026-12-29', venue: 'Bratislava', refereePinHash: 'x' });
      const app = appFor(db);
      expect(await (await app.request('/api/public/tables')).json()).toEqual({ tables: [] });
      await seed(db, false);
      const all = (await (await app.request('/api/public/tables')).json()) as Body;
      const one = await (await app.request('/api/public/tables/t01')).json();
      expect(all.tables.find((t) => t.id === 't01')).toEqual(one);
    } finally {
      await cleanup();
    }
  });

  it('PLT-002 AC1 / LIV-005 AC1: a tap between the reads is seen by none of them (seq and points stay together)', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const before = await getTablesSnapshot(db, async () => {
        await tap(db, 9, 9); // commits on another connection after the snapshot started
      });
      const t1 = before.tables.find((t) => t.id === 't01')!;
      expect(t1.seq).toBe(7);
      expect(t1.current?.points).toEqual([4, 2]);
      const after = (await getTablesSnapshot(db)).tables.find((t) => t.id === 't01')!;
      expect(after.seq).toBe(8);
      expect(after.current?.points).toEqual([9, 9]);
    } finally {
      await cleanup();
    }
  });

  it('PLT-002 AC1: three data queries for 10 tables and also for 100, and the same for a table without a match', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const app = appFor(db);
      const count = async () => {
        const spy = vi.spyOn(pg.Client.prototype, 'query');
        try {
          await app.request('/api/public/tables');
          return dataQueries(spy);
        } finally {
          spy.mockRestore();
        }
      };
      expect(await count()).toBe(3);
      await db.insert(tables).values(Array.from({ length: 90 }, (_, i) => ({ id: `x${i}`, tournamentId: 'current', label: `Stôl ${i + 11}` })));
      await db.insert(matches).values(
        Array.from({ length: 90 }, (_, i) => ({ id: `mx${i}`, divisionId: 'd1', round: 9, playerAId: pid(0), playerBId: pid(1), tableId: `x${i}`, queuePosition: 1, status: 'in_play' as const, bestOf: 3 })),
      );
      expect(await count()).toBe(3);
      const body = (await (await app.request('/api/public/tables')).json()) as Body;
      expect(body.tables).toHaveLength(100);
    } finally {
      await cleanup();
    }
  }, 60_000);

  it('PLT-002 AC2: 250 parallel reads all get all ten tables, with no login and no-store', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const app = appFor(db);
      const results = await Promise.all(Array.from({ length: 250 }, () => app.request('/api/public/tables')));
      expect(results.every((r) => r.status === 200 && r.headers.get('cache-control') === 'no-store')).toBe(true);
      const bodies = (await Promise.all(results.map((r) => r.json()))) as Body[];
      expect(bodies.every((b) => b.tables.length === 10)).toBe(true);
      expect(new Set(bodies.map((b) => JSON.stringify(b))).size).toBe(1);
    } finally {
      await cleanup();
    }
  }, 60_000);
});
