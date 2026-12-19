import { describe, expect, it, vi } from 'vitest';
import pg from 'pg';
import { Hono } from 'hono';
import { eq, sql } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import { createPublicRoutes } from '../../public/routes.js';
import { expectPublicResponse } from '../../public/__tests__/public-fields.js';
import { tournaments } from '../../tournament/schema.js';
import { divisions } from '../../divisions/schema.js';
import { tables } from '../../tables/schema.js';
import { players } from '../../registration/schema.js';
import { matches, games } from '../../scoring/schema.js';
import { liveMatchStates } from '../../scoring/live-schema.js';
import { emit } from '../../../lib/events.js';
import { createSnapshotReader, readTableSnapshot } from '../snapshot.js';
import { publicTableSnapshotSchema, type PublicTableSnapshot } from '../snapshot-schema.js';

type Db = Awaited<ReturnType<typeof createTestDatabase>>['db'];

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const C = '00000000-0000-4000-8000-00000000000c';
const D = '00000000-0000-4000-8000-00000000000d';

function appFor(db: Db) {
  const app = new Hono().route('/api/public', createPublicRoutes(db));
  registerErrorHandlers(app);
  return app;
}

async function seed(db: Db) {
  await db.insert(tournaments).values({ id: 'current',
    name: 'Rally', date: '2026-12-29', venue: 'Bratislava', refereePinHash: 'pin-hash-secret',
  });
  await db.insert(divisions).values({ id: 'd1', tournamentId: 'current', name: 'Muži' });
  await db.insert(tables).values([
    { id: 'table-1', tournamentId: 'current', label: 'Stôl 1', status: 'in_play', eventSeq: 7 },
    { id: 'table-2', tournamentId: 'current', label: 'Stôl 2' },
  ]);
  const person = (id: string, name: string) => ({ tournamentId: 'current',
    id, name, age: 37, sex: 'M', phone: '+421900111222', email: 'private@example.test', personalTokenHash: 'token-hash-secret',
  });
  await db.insert(players).values([
    person(A, 'Jozef Horváth'), person(B, 'Mária Nováková'), person(C, 'Ján Kováč'), person(D, 'Zuzana Kováčová'),
  ]);
  await db.insert(matches).values([
    { id: 'm-live', divisionId: 'd1', round: 1, playerAId: A, playerBId: B, tableId: 'table-1', queuePosition: 1, status: 'in_play', bestOf: 3, refereeName: 'Martin Tóth', lockDeviceId: 'device-secret', lockExpiry: new Date(Date.now() + 60_000) },
    { id: 'm-called', divisionId: 'd1', round: 2, playerAId: C, playerBId: D, tableId: 'table-1', queuePosition: 2, status: 'called' },
    { id: 'm-next', divisionId: 'd1', round: 3, playerAId: A, playerBId: C, tableId: 'table-1', queuePosition: 3, status: 'scheduled' },
    { id: 'm-done', divisionId: 'd1', round: 0, playerAId: A, playerBId: D, tableId: 'table-1', queuePosition: 0, status: 'completed' },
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
    await emit(tx, 'table-1', { kind: 'refresh', what: 'match' });
  });
}

describe('LIV-005 AC1: a table snapshot with its sequence number', () => {
  it('LIV-005 AC1: returns the table, the live score, the called match and the queue with the table sequence number', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const res = await appFor(db).request('/api/public/tables/table-1');
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-store');
      const body = await res.json();
      expect(body).toEqual({
        id: 'table-1',
        label: 'Stôl 1',
        status: 'in_play',
        seq: 7,
        current: {
          matchId: 'm-live', status: 'in_play', playerA: 'Jozef Horváth', playerB: 'Mária Nováková', bestOf: 3,
          sets: [1, 1], points: [4, 2], setIndex: 2, server: 'B', timeoutEndsAt: null, timeoutPlayer: null, // RUL-002: third set starts with A, 6 points = 3 changes
          refereeName: 'Martin Tóth', // SCO-003 AC3 / DSH-007 AC2 (#971): the typed name of the started match
          games: [ // DSH-007 AC2 (#993): the finished sets; these seeded rows have no start stamp
            { index: 1, pointsA: 11, pointsB: 7, startedAt: null, endedAt: expect.any(String) },
            { index: 2, pointsA: 5, pointsB: 11, startedAt: null, endedAt: expect.any(String) },
          ],
          setStartedAt: null,
          matchStartedAt: null,
          startLeft: null,
          timeoutUsed: { A: false, B: false },
          cards: { A: { yellow: false, red: false }, B: { yellow: false, red: false } },
          stage: null, // DSH-007 item 2 (#1102): these seeded matches have no group
        },
        queue: [
          { matchId: 'm-called', position: 2, called: true, playerA: 'Ján Kováč', playerB: 'Zuzana Kováčová', stage: null },
          { matchId: 'm-next', position: 3, called: false, playerA: 'Jozef Horváth', playerB: 'Ján Kováč', stage: null },
        ],
      });
      expectPublicResponse(body, publicTableSnapshotSchema);
      const text = JSON.stringify(body);
      for (const secret of ['device-secret', 'private@example.test', '+421900111222', 'hash-secret']) {
        expect(text).not.toContain(secret);
      }
    } finally {
      await cleanup();
    }
  });

  it('SCO-009 item 8, DSH-002 item 3: the snapshot names whose timeout runs, and null once its end has passed', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      await db.update(liveMatchStates).set({ timeoutEnd: new Date(Date.now() + 45_000), timeoutPlayer: 'B' }).where(eq(liveMatchStates.matchId, 'm-live'));
      const running = (await (await appFor(db).request('/api/public/tables/table-1')).json()) as PublicTableSnapshot;
      expect(running.current?.timeoutPlayer).toBe('B');
      expectPublicResponse(running, publicTableSnapshotSchema);
      await db.update(liveMatchStates).set({ timeoutEnd: new Date(Date.now() - 1_000) }).where(eq(liveMatchStates.matchId, 'm-live'));
      const again = (await (await appFor(db).request('/api/public/tables')).json()) as { tables: PublicTableSnapshot[] };
      expect(again.tables.find((t) => t.id === 'table-1')?.current?.timeoutPlayer).toBeNull();
    } finally {
      await cleanup();
    }
  });

  it('LIV-005 AC1: a table without a match in play answers an empty current and an empty queue', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const res = await appFor(db).request('/api/public/tables/table-2');
      expect(await res.json()).toEqual({ id: 'table-2', label: 'Stôl 2', status: 'free', seq: 0, current: null, queue: [] });
    } finally {
      await cleanup();
    }
  });

  it('LIV-005 AC1: the sequence number is never newer than the data when a tap lands between the reads', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const before = await readTableSnapshot(db, 'table-1', async () => {
        await tap(db, 9, 9); // commits on another connection after the snapshot started
      });
      expect(before?.seq).toBe(7);
      expect(before?.current?.points).toEqual([4, 2]);

      const after = await readTableSnapshot(db, 'table-1');
      expect(after?.seq).toBe(8);
      expect(after?.current?.points).toEqual([9, 9]);
    } finally {
      await cleanup();
    }
  });

  it('LIV-005 AC1: an unknown table is 404, a bad id is 400 without echoing it, and both are no-store', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const app = appFor(db);
      const unknown = await app.request('/api/public/tables/does-not-exist');
      expect(unknown.status).toBe(404);
      expect(await unknown.json()).toEqual({ code: 'NOT_FOUND' });
      expect(unknown.headers.get('cache-control')).toBe('no-store');

      for (const bad of ['a%20b', 'x'.repeat(65), 'a%27%3B--', '%3Cscript%3E', '%00', 'table-1%00x', 'a%0Ab', 'a%1Fb']) {
        const res = await app.request(`/api/public/tables/${bad}`);
        expect(res.status).toBe(400);
        const json = (await res.json()) as { code: string; field?: string };
        expect(json.code).toBe('VALIDATION_ERROR');
        expect(JSON.stringify(json)).not.toContain('script');
        expect(res.headers.get('cache-control')).toBe('no-store');
      }
    } finally {
      await cleanup();
    }
  });

  it('LIV-005 AC1: a snapshot costs 3 data queries; 250 phones asking at once over 10 tables all get their table (time printed)', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      await db.insert(tables).values(
        Array.from({ length: 8 }, (_, i) => ({ id: `table-x${i}`, tournamentId: 'current', label: `Stôl ${i + 3}` })),
      );
      const app = appFor(db);

      const countSelects = (spy: { mock: { calls: unknown[][] } }) =>
        spy.mock.calls.filter((call) => /^\s*select/i.test(String((call[0] as { text?: string })?.text ?? call[0]))).length;

      // One snapshot of an unshared table costs 3 data queries.
      const one = vi.spyOn(pg.Client.prototype, 'query');
      try {
        await readTableSnapshot(db, 'table-1');
        expect(countSelects(one)).toBe(3);
      } finally {
        one.mockRestore();
      }

      const ids = ['table-1', 'table-2', ...Array.from({ length: 8 }, (_, i) => `table-x${i}`)];
      const started = performance.now();
      const spy = vi.spyOn(pg.Client.prototype, 'query');
      let results: Response[];
      let selects = 0;
      try {
        results = await Promise.all(Array.from({ length: 250 }, (_, i) => app.request(`/api/public/tables/${ids[i % 10]}`)));
        selects = countSelects(spy);
      } finally {
        spy.mockRestore();
      }
      // Viewers of one table share one read: 250 requests cost one snapshot (3 queries) per table.
      expect(selects).toBeLessThanOrEqual(30);
      const ms = Math.round(performance.now() - started);
      console.log(`table snapshot: 250 concurrent reads over 10 tables in ${ms} ms`);
      expect(results.every((r) => r.status === 200)).toBe(true);
      const bodies = (await Promise.all(results.map((r) => r.json()))) as Array<{ id: string }>;
      expect(bodies.map((b) => b.id)).toEqual(Array.from({ length: 250 }, (_, i) => ids[i % 10]));
    } finally {
      await cleanup();
    }
  }, 60_000);

  it('LIV-005 AC1: viewers share a read in flight and a kept answer is never older than 1 s', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      let clock = 10_000;
      const reader = createSnapshotReader(db, { now: () => clock, keepMs: 1000 });
      const spy = vi.spyOn(pg.Client.prototype, 'query');
      const reads = () => spy.mock.calls.filter((c) => /^\s*select/i.test(String((c[0] as { text?: string })?.text ?? c[0]))).length;
      try {
        const first = await Promise.all(Array.from({ length: 50 }, () => reader('table-1')));
        expect(reads()).toBe(3); // one snapshot: 3 data queries
        expect(first.every((r) => r?.seq === 7)).toBe(true);

        await tap(db, 9, 9); // seq 8 commits
        const afterTap = reads();
        clock += 999;
        expect((await reader('table-1'))?.seq).toBe(7); // kept: 999 ms old
        expect(reads()).toBe(afterTap);

        clock += 1; // exactly 1000 ms after the read started: no longer kept
        const fresh = await reader('table-1');
        expect(fresh?.seq).toBe(8);
        expect(fresh?.current?.points).toEqual([9, 9]);
        expect(reads()).toBe(afterTap + 3);
      } finally {
        spy.mockRestore();
      }
    } finally {
      await cleanup();
    }
  });

  it('LIV-005 AC1: a read that never settles is not waited for after 5 s; a late answer does not replace the newer entry', async () => {
    type Snap = { seq: number; current: null; id: string; label: string; status: 'free'; queue: never[] };
    const pending: Array<(value: Snap) => void> = [];
    const snap = (seq: number): Snap => ({ id: 'table-1', label: '1', status: 'free', seq, current: null, queue: [] });
    let clock = 0;
    const read = () => new Promise<Snap>((resolve) => pending.push(resolve));
    const reader = createSnapshotReader({} as never, { now: () => clock, read: read as never, keepMs: 1000, unfinishedMs: 5000 });

    const first = reader('table-1');
    expect(pending).toHaveLength(1);
    clock = 4_999;
    expect(reader('table-1')).toBe(first); // still shared, not yet 5 s old
    expect(pending).toHaveLength(1);

    clock = 5_000;
    const second = reader('table-1'); // the first never settled: a new read starts
    expect(second).not.toBe(first);
    expect(pending).toHaveLength(2);
    pending[1]!(snap(9));
    expect((await second)?.seq).toBe(9);

    pending[0]!(snap(1)); // the old read settles late: it does not replace the newer entry
    await first;
    expect((await reader('table-1'))?.seq).toBe(9);
    expect(pending).toHaveLength(2);
  });

  it('LIV-005 AC1: an unknown table and a failed read are not kept', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      let calls = 0;
      let fail = true;
      const reader = createSnapshotReader(db, {
        read: async () => {
          calls += 1;
          if (fail) throw new Error('boom');
          return null;
        },
      });
      await expect(reader('table-9')).rejects.toThrow('boom');
      fail = false;
      expect(await reader('table-9')).toBeNull();
      expect(await reader('table-9')).toBeNull();
      expect(calls).toBe(3);
    } finally {
      await cleanup();
    }
  });
});
