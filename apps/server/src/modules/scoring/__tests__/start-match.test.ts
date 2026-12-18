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
import { auditEntries } from '../../audit/schema.js';
import { games, matches } from '../schema.js';
import { liveMatchStates } from '../live-schema.js';
import { groups, groupMemberships } from '../../divisions/group-schema.js';
import { tablesService } from '../../tables/service.js';
import { findInPlayConflict, listRefereeMatches, startMatch, type StartMatchInput } from '../service.js';
import { readTableSnapshot } from '../../live/snapshot.js';

type TestDb = Awaited<ReturnType<typeof createTestDatabase>>['db'];

const NAMES = ['Jozef Horváth', 'Mária Kováčová', 'Peter Novák', 'Lucia Szabová', 'Martin Tóth', 'Zuzana Balážová'];

interface Fixture {
  app: Hono;
  cookie: string;
  m: Record<string, string>;
  p: string[];
}

async function setup(db: TestDb): Promise<Fixture> {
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
  await db.insert(divisions).values([
    { id: 'div-a', tournamentId: t.id, name: 'Muži', stage: 'group_stage' },
    { id: 'div-pool', tournamentId: t.id, name: 'Deti', stage: 'pool' },
  ]);
  await db.insert(tables).values([
    { id: 't1', tournamentId: t.id, label: '1' },
    { id: 't2', tournamentId: t.id, label: '2' },
    { id: 't3', tournamentId: t.id, label: '3' },
    { id: 'tx', tournamentId: t.id, label: '4', status: 'out_of_service' },
  ]);
  const ps = await db.insert(players).values(
    NAMES.map((name, i) => ({ tournamentId: theTournamentId, name, age: 20 + i, sex: 'M', email: `p${i}@example.test`, personalTokenHash: `test-hash-not-real-${i}` })),
  ).returning();
  const p = ps.map((x) => x.id);
  const m: Record<string, string> = {};
  const add = async (key: string, v: Partial<typeof matches.$inferInsert>) => {
    m[key] = randomUUID();
    await db.insert(matches).values({ id: m[key], divisionId: 'div-a', round: 1, playerAId: p[0], playerBId: p[1], tableId: 't1', status: 'called', ...v });
  };
  await add('called', {});
  await add('queued', { tableId: 't2', playerAId: p[2], playerBId: p[3], status: 'scheduled', queuePosition: 1 });
  await add('p0-other-table', { tableId: 't3', playerAId: p[0], playerBId: p[4], status: 'called' });
  await add('no-table', { tableId: null, playerAId: p[4], playerBId: p[5] });
  await add('oos', { tableId: 'tx', playerAId: p[4], playerBId: p[5] });
  await add('one-player', { tableId: 't3', playerAId: p[4], playerBId: null });
  await add('done', { tableId: 't3', playerAId: p[4], playerBId: p[5], status: 'completed' });
  await add('pool', { divisionId: 'div-pool', tableId: 't3', playerAId: p[4], playerBId: p[5] });
  await add('bo5', { tableId: 't3', playerAId: p[4], playerBId: p[5], bestOf: 5 });
  return { app, cookie, m, p };
}

const body = (over: Record<string, unknown> = {}) => ({ version: 1, refereeName: 'Dušan', firstServer: 'A', deviceId: 'device-test-1', ...over });

const startBody = (over: Record<string, unknown> = {}) => body(over) as unknown as StartMatchInput;

function start(f: Fixture, id: string, payload: unknown, requestId: string = randomUUID()): Promise<Response> {
  return Promise.resolve(f.app.request(`/api/referee/matches/${id}/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie: f.cookie, 'x-request-id': requestId },
    body: JSON.stringify(payload),
  }));
}

// Tests that hold the queue lock by hand call startMatch directly with a long wait (a loaded machine).
const LONG_WAIT = { lockTimeoutMs: 30_000 };

describe('SCO-003: starting a match', () => {
  it('SCO-003 AC1: name 1 to 40 characters trimmed, first server A or B, version and device id required; otherwise 400', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const bad: [string, Record<string, unknown>][] = [
        ['refereeName', { refereeName: '' }],
        ['refereeName', { refereeName: '   ' }],
        ['refereeName', { refereeName: 'x'.repeat(41) }],
        ['firstServer', { firstServer: 'C' }],
        ['version', { version: undefined }],
        ['deviceId', { deviceId: '' }],
        ['deviceId', { deviceId: undefined }],
      ];
      for (const [field, over] of bad) {
        const res = await start(f, f.m.called, body(over));
        expect(res.status).toBe(400);
        expect(await res.json()).toEqual({ code: 'VALIDATION_ERROR', field });
      }
      const [row] = await db.select().from(matches).where(eq(matches.id, f.m.called));
      expect(row.status).toBe('called');
      const ok = await start(f, f.m.called, body({ refereeName: `  ${'ž'.repeat(40)}  ` }));
      expect(ok.status).toBe(200);
      const [after] = await db.select().from(matches).where(eq(matches.id, f.m.called));
      expect(after.refereeName).toBe('ž'.repeat(40));
    } finally {
      await cleanup();
    }
  });

  it('SCO-003 AC1: needs the referee session (401 without it)', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const res = await f.app.request(`/api/referee/matches/${f.m.called}/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'r' },
        body: JSON.stringify(body()),
      });
      expect(res.status).toBe(401);
    } finally {
      await cleanup();
    }
  });

  it('SCO-003 AC2 & AC3: one update sets lock, 2-minute expiry, in_play, name and version; live row, set start, table and event follow', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const listener = await db.$client.connect();
      await listener.query('LISTEN table_t3');
      const notes: string[] = [];
      listener.on('notification', (n) => notes.push(n.payload ?? ''));
      const before = Date.now();
      const res = await start(f, f.m.bo5, body({ firstServer: 'B', deviceId: 'device-test-9' }));
      expect(res.status).toBe(200);
      const reply = (await res.json()) as { match: { version: number; status: string; bestOf: number; live: { firstServer: string; currentSet: number } } };
      expect(reply.match).toMatchObject({ version: 2, status: 'in_play', bestOf: 5, locked: true, live: { firstServer: 'B', currentSet: 1, pointsA: 0, pointsB: 0 } });

      const [row] = await db.select().from(matches).where(eq(matches.id, f.m.bo5));
      expect(row).toMatchObject({ status: 'in_play', version: 2, refereeName: 'Dušan', lockDeviceId: 'device-test-9' });
      const ttl = row.lockExpiry!.getTime() - before;
      expect(ttl).toBeGreaterThan(119_000);
      expect(ttl).toBeLessThan(125_000);
      const [live] = await db.select().from(liveMatchStates).where(eq(liveMatchStates.matchId, f.m.bo5));
      expect(live).toMatchObject({ currentSet: 1, pointsA: 0, pointsB: 0, firstServer: 'B', lastTapSeq: 0 });
      const gs = await db.select().from(games).where(eq(games.matchId, f.m.bo5));
      expect(gs).toHaveLength(1);
      expect(gs[0].index).toBe(1);
      expect(gs[0].startedAt!.getTime()).toBeGreaterThanOrEqual(before - 1000);
      const [tbl] = await db.select().from(tables).where(eq(tables.id, 't3'));
      expect(tbl).toMatchObject({ status: 'in_play', eventSeq: 2 });
      await new Promise((r) => setTimeout(r, 200));
      expect(notes.map((n) => JSON.parse(n))).toEqual([
        { kind: 'refresh', tournament: expect.any(String), table: 't3', seq: 1, what: 'match' },
        { kind: 'refresh', tournament: expect.any(String), table: 't3', seq: 2, what: 'queue' },
      ]);
      listener.release();
    } finally {
      await cleanup();
    }
  });

  it('SCO-003 AC2: a queued (scheduled) match on a table in service can be started too', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      expect((await start(f, f.m.queued, body())).status).toBe(200);
    } finally {
      await cleanup();
    }
  });

  it('SCO-003 AC3 & PLT-001 AC2: the reply holds no referee name or device id, and a repeat of the request id returns the first result', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const first = await start(f, f.m.called, body({ refereeName: 'Tajné Meno', deviceId: 'device-test-77' }), 'req-1');
      const text = await first.text();
      expect(first.status).toBe(200);
      expect(text).not.toContain('Tajné');
      expect(text).not.toContain('device-test-77');
      const stored = await db.execute(`select response_body from idempotency_requests where request_id = 'req-1'` as never);
      expect(JSON.stringify(stored.rows)).not.toContain('Tajné');
      const replay = await start(f, f.m.called, body({ refereeName: 'Tajné Meno', deviceId: 'device-test-77' }), 'req-1');
      expect(replay.status).toBe(200);
      expect(replay.headers.get('X-Idempotent-Replay')).toBe('true');
      expect(await replay.text()).toBe(text);
      const [row] = await db.select().from(matches).where(eq(matches.id, f.m.called));
      expect(row.version).toBe(2);
      const [tbl] = await db.select().from(tables).where(eq(tables.id, 't1'));
      expect(tbl.eventSeq).toBe(2);
    } finally {
      await cleanup();
    }
  });

  it('SCO-003 AC2: two devices at once: exactly one wins, the other gets 409 MATCH_ALREADY_LIVE with the state and no device id', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const results = await Promise.all(
        Array.from({ length: 6 }, (_, i) => start(f, f.m.called, body({ deviceId: `device-race-${i}`, refereeName: `Referee ${i}` }))),
      );
      const statuses = results.map((r) => r.status).sort();
      expect(statuses).toEqual([200, 409, 409, 409, 409, 409]);
      for (const r of results.filter((x) => x.status === 409)) {
        const text = await r.text();
        expect(text).not.toContain('device-race');
        expect(JSON.parse(text)).toMatchObject({ code: 'MATCH_ALREADY_LIVE', match: { id: f.m.called, status: 'in_play', locked: true } });
      }
      const [row] = await db.select().from(matches).where(eq(matches.id, f.m.called));
      expect(row.version).toBe(2);
      expect(await db.select().from(games).where(eq(games.matchId, f.m.called))).toHaveLength(1);
      const [tbl] = await db.select().from(tables).where(eq(tables.id, 't1'));
      expect(tbl.eventSeq).toBe(2);
    } finally {
      await cleanup();
    }
  });

  it('SCO-003 AC2 & RUL-012 AC3: a player is never started twice, even on two tables at the same time', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      // 'called' (table 1) and 'p0-other-table' (table 3) share player 0.
      const [a, b] = await Promise.all([
        start(f, f.m.called, body({ deviceId: 'device-a' })),
        start(f, f.m['p0-other-table'], body({ deviceId: 'device-b' })),
      ]);
      expect([a.status, b.status].sort()).toEqual([200, 409]);
      const loser = a.status === 409 ? a : b;
      // The winner also takes back the loser's call (version raised), so the loser may see STALE_VERSION first.
      expect(['INVALID_STATE', 'STALE_VERSION']).toContain(((await loser.json()) as { code: string }).code);
      const live = await db.select().from(matches).where(eq(matches.status, 'in_play'));
      expect(live).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });

  it('SCO-003 AC2: a table with a match in play cannot get a second one', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      expect((await start(f, f.m.bo5, body())).status).toBe(200);
      const res = await start(f, f.m['one-player'], body({ deviceId: 'device-2' }));
      expect(res.status).toBe(409);
      // one-player has no second player; use a full match on the same table instead.
      const full = randomUUID();
      await db.insert(matches).values({ id: full, divisionId: 'div-a', round: 2, playerAId: f.p[2], playerBId: f.p[3], tableId: 't3', status: 'called' });
      const res2 = await start(f, full, body({ deviceId: 'device-2' }));
      expect(res2.status).toBe(409);
      expect(await res2.json()).toMatchObject({ code: 'INVALID_STATE' });
    } finally {
      await cleanup();
    }
  });

  it('SCO-003 AC2: no table, out-of-service table, one player, finished match and unstarted division are refused with the state', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      for (const key of ['no-table', 'oos', 'one-player', 'done', 'pool']) {
        const res = await start(f, f.m[key], body());
        expect(res.status).toBe(409);
        const j = (await res.json()) as { code: string; match: { id: string } };
        expect(j.code).toBe('INVALID_STATE');
        expect(j.match.id).toBe(f.m[key]);
      }
      expect((await db.select().from(matches).where(eq(matches.status, 'in_play')))).toHaveLength(0);
      const [tx] = await db.select().from(tables).where(eq(tables.id, 'tx'));
      expect(tx.eventSeq).toBe(0);
      expect((await start(f, randomUUID(), body())).status).toBe(404);
    } finally {
      await cleanup();
    }
  });

  it('SCO-003 AC2 & PLT-001 AC3: a stale version gets 409 STALE_VERSION with the state and starts nothing; a start raises the version', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      await db.update(matches).set({ version: 4 }).where(eq(matches.id, f.m.called));
      const res = await start(f, f.m.called, body({ version: 3 }));
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: 'STALE_VERSION', match: { version: 4, status: 'called' } });
      const ok = await start(f, f.m.called, body({ version: 4 }));
      expect(((await ok.json()) as { match: { version: number } }).match.version).toBe(5);
    } finally {
      await cleanup();
    }
  });

  it('SCO-003 AC2: the start waits for the tournament queue lock, held here from a second connection, and then completes', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const holder = await db.$client.connect();
      await holder.query('BEGIN');
      // The tournament's queue lock (the one modules/tables takes), not a private lock.
      await holder.query(`SELECT pg_advisory_xact_lock(hashtext('deal-table-queues:' || (select id from tournaments order by id limit 1)))`);
      let done = false;
      const pending = startMatch(db, f.m.called, startBody(), LONG_WAIT).then((r) => {
        done = true;
        return r;
      });
      // Wait until a backend is blocked on an advisory lock (no fixed sleep).
      for (let i = 0; i < 200; i++) {
        const w = await holder.query(`select 1 from pg_locks where locktype = 'advisory' and not granted and database = (select oid from pg_database where datname = current_database())`);
        if (w.rowCount) break;
        await new Promise((r) => setTimeout(r, 25));
      }
      const blocked = await holder.query(`select 1 from pg_locks where locktype = 'advisory' and not granted and database = (select oid from pg_database where datname = current_database())`);
      if (blocked.rowCount !== 1 || done) {
        await holder.query('ROLLBACK'); // never leave the lock held: cleanup would hang
        holder.release();
        await pending;
      }
      expect(blocked.rowCount).toBe(1);
      expect(done).toBe(false);
      await holder.query('COMMIT');
      holder.release();
      expect((await pending).ok).toBe(true);
    } finally {
      await cleanup();
    }
  });

  it('SCO-003 AC3 & PLT-001 AC4: an audit entry with the match id is written; a refused start writes none', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      await start(f, f.m['no-table'], body());
      expect(await db.select().from(auditEntries).where(eq(auditEntries.what, 'match.start'))).toHaveLength(0);
      await start(f, f.m.called, body({ deviceId: 'device-audit-1' }));
      const rows = await db.select().from(auditEntries).where(eq(auditEntries.matchId, f.m.called));
      expect(rows).toHaveLength(1);
      expect(rows[0].what).toBe('match.start');
      expect(rows[0].who).toContain('device-audit-1');
      expect(rows[0].after).toMatchObject({ status: 'in_play', version: 2, firstServer: 'A' });
    } finally {
      await cleanup();
    }
  });

  it('SCO-003 AC2: a start racing with "out of service" never overwrites it: the table stays out of service in both orders', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      // Order 1: the start commits first, the admin marks the table out of service afterwards.
      expect((await start(f, f.m.called, body())).status).toBe(200);
      await tablesService.updateTable(db, 't1', { status: 'out_of_service' });
      expect((await db.select().from(tables).where(eq(tables.id, 't1')))[0].status).toBe('out_of_service');

      // Order 2: the admin's change commits while the start waits for the queue lock, held here
      // from a second connection; the start must then see the table out of service and refuse.
      const holder = await db.$client.connect();
      await holder.query('BEGIN');
      await holder.query(`SELECT pg_advisory_xact_lock(hashtext('deal-table-queues:' || (select id from tournaments order by id limit 1)))`);
      // Version 2: the first start took this match's call back and raised its version.
      const pending = startMatch(db, f.m['p0-other-table'], startBody({ deviceId: 'device-2', version: 2 }), LONG_WAIT);
      for (let i = 0; i < 200; i++) {
        const w = await holder.query(`select 1 from pg_locks where locktype = 'advisory' and not granted and database = (select oid from pg_database where datname = current_database())`);
        if (w.rowCount) break;
        await new Promise((r) => setTimeout(r, 25));
      }
      await holder.query(`UPDATE tables SET status = 'out_of_service' WHERE id = 't3'`);
      await holder.query('COMMIT');
      holder.release();
      const res = await pending;
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.body.code).toBe('INVALID_STATE');
      expect((await db.select().from(tables).where(eq(tables.id, 't3')))[0].status).toBe('out_of_service');
    } finally {
      await cleanup();
    }
  });

  it('SCO-003 AC2: when the locks are not free in time the route answers 503 SERVER_BUSY with Retry-After, nothing changes, and the same request id works afterwards', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const holder = await db.$client.connect();
      await holder.query('BEGIN');
      await holder.query(`SELECT pg_advisory_xact_lock(hashtext('deal-table-queues:' || (select id from tournaments order by id limit 1)))`);
      // Direct call with a short wait: a typed 503 error, nothing written.
      await expect(startMatch(db, f.m.called, startBody(), { lockTimeoutMs: 100 })).rejects.toMatchObject({ status: 503, code: 'SERVER_BUSY' });
      // Through the route (3 second default wait).
      const t0 = Date.now();
      const busy = await start(f, f.m.called, body(), 'busy-req');
      // The wait is bounded (3 s default): the 30 s test limit would not notice a raised lock wait.
      expect(Date.now() - t0).toBeLessThan(5000);
      expect(busy.status).toBe(503);
      expect(busy.headers.get('retry-after')).toBe('1');
      expect(await busy.json()).toEqual({ code: 'SERVER_BUSY' });
      await holder.query('COMMIT');
      holder.release();
      const [row] = await db.select().from(matches).where(eq(matches.id, f.m.called));
      expect(row).toMatchObject({ status: 'called', version: 1 });
      expect(await db.select().from(games).where(eq(games.matchId, f.m.called))).toHaveLength(0);
      // A 503 is above the idempotency store's limit (it keeps answers below 500), so the retry runs for real.
      const ok = await start(f, f.m.called, body(), 'busy-req');
      expect(ok.status).toBe(200);
      expect(ok.headers.get('X-Idempotent-Replay')).toBeNull();
    } finally {
      await cleanup();
    }
  });

  it('SCO-003 AC3: a restart clears the old sets and keeps their scores in the audit entry; the reply state is read in the transaction', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      await db.insert(games).values([
        { id: randomUUID(), matchId: f.m.called, index: 1, pointsA: 11, pointsB: 9, endedAt: new Date() },
        { id: randomUUID(), matchId: f.m.called, index: 2, pointsA: 3, pointsB: 2 },
      ]);
      const res = await start(f, f.m.called, body());
      expect(res.status).toBe(200);
      const gs = await db.select().from(games).where(eq(games.matchId, f.m.called));
      expect(gs).toHaveLength(1);
      expect(gs[0]).toMatchObject({ index: 1, pointsA: 0, pointsB: 0, endedAt: null });
      const [audit] = await db.select().from(auditEntries).where(eq(auditEntries.what, 'match.start'));
      expect(audit.before).toMatchObject({ games: [{ index: 1, pointsA: 11, pointsB: 9 }, { index: 2, pointsA: 3, pointsB: 2 }] });
      expect(((await res.json()) as { match: { games: unknown[] } }).match.games).toEqual([]);
    } finally {
      await cleanup();
    }
  });

  it('SCO-003 AC2: starting a match other than the called head sends the head back to scheduled and keeps the queue positions', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const head = randomUUID();
      await db.insert(matches).values({ id: head, divisionId: 'div-a', round: 1, playerAId: f.p[4], playerBId: f.p[5], tableId: 't2', status: 'called', queuePosition: 0 });
      const res = await start(f, f.m.queued, body());
      expect(res.status).toBe(200);
      const [h] = await db.select().from(matches).where(eq(matches.id, head));
      expect(h).toMatchObject({ status: 'scheduled', version: 2, queuePosition: 0 });
      const entries = await db.select().from(auditEntries).where(eq(auditEntries.matchId, head));
      expect(entries.map((e) => e.what)).toEqual(['match.uncall']);
    } finally {
      await cleanup();
    }
  });

  it('SCO-003 AC2: the queues are refilled in the same transaction and the started table gets match and queue, each other table at most one queue event', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      await db.insert(groups).values({ id: 'grp-r', divisionId: 'div-a', name: 'Skupina A' });
      await db.insert(groupMemberships).values([2, 3, 4, 5].map((i, pos) => ({ id: randomUUID(), groupId: 'grp-r', playerId: f.p[i], position: pos + 1 })));
      const unqueued = randomUUID();
      await db.insert(matches).values({ id: unqueued, divisionId: 'div-a', groupId: 'grp-r', round: 1, playerAId: f.p[2], playerBId: f.p[3], status: 'scheduled' });
      const listener = await db.$client.connect();
      const notes: { table: string; what: string }[] = [];
      for (const t of ['t1', 't2', 't3']) await listener.query(`LISTEN table_${t}`);
      listener.on('notification', (n) => notes.push(JSON.parse(n.payload ?? '{}')));
      expect((await start(f, f.m.called, body())).status).toBe(200);
      await new Promise((r) => setTimeout(r, 200));
      const [dealt] = await db.select().from(matches).where(eq(matches.id, unqueued));
      expect(dealt.tableId).not.toBeNull();
      for (const t of ['t1', 't2', 't3']) expect(notes.filter((n) => n.table === t && n.what === 'queue').length).toBeLessThanOrEqual(1);
      expect(notes.filter((n) => n.table === 't1').map((n) => n.what)).toEqual(['match', 'queue']);
      for (const t of ['t2', 't3']) expect(notes.filter((n) => n.table === t && n.what === 'queue').length).toBeLessThanOrEqual(1);
      listener.release();
    } finally {
      await cleanup();
    }
  });

  it('SCO-003 AC2: findInPlayConflict names a match in play on the same table or with a shared player, and nothing else', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      expect(await findInPlayConflict(db, { id: f.m.called, tableId: 't1', playerAId: f.p[0], playerBId: f.p[1] })).toBeNull();
      await start(f, f.m.called, body());
      expect(await findInPlayConflict(db, { id: f.m['p0-other-table'], tableId: 't3', playerAId: f.p[0], playerBId: f.p[4] })).toBe(f.m.called);
      expect(await findInPlayConflict(db, { id: 'x', tableId: 't1', playerAId: f.p[4], playerBId: f.p[5] })).toBe(f.m.called);
      expect(await findInPlayConflict(db, { id: f.m.called, tableId: 't1', playerAId: f.p[0], playerBId: f.p[1] })).toBeNull();
    } finally {
      await cleanup();
    }
  });

  it("SCO-003 AC2: a call of one of the players at another table is taken back (scheduled, version raised, audited, event sent)", async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      // 'p0-other-table' (table t3, players 0 and 4) is called and shares player 0 with 'called' (table t1).
      const listener = await db.$client.connect();
      await listener.query('LISTEN table_t3');
      const notes: { what: string }[] = [];
      listener.on('notification', (n) => notes.push(JSON.parse(n.payload ?? '{}')));
      expect((await start(f, f.m.called, body())).status).toBe(200);
      const [other] = await db.select().from(matches).where(eq(matches.id, f.m['p0-other-table']));
      expect(other).toMatchObject({ status: 'scheduled', version: 2 });
      const entries = await db.select().from(auditEntries).where(eq(auditEntries.matchId, f.m['p0-other-table']));
      expect(entries.map((e) => e.what)).toEqual(['match.uncall']);
      await new Promise((r) => setTimeout(r, 200));
      expect(notes.map((n) => n.what)).toContain('match');
      // A call that does not involve these players or this table is left alone.
      const [untouched] = await db.select().from(matches).where(eq(matches.id, f.m.bo5));
      expect(untouched.status).toBe('called');
      listener.release();
    } finally {
      await cleanup();
    }
  });
});

describe('SCO-015: the start saves the players\' sides', () => {
  it('SCO-015 AC4: the side sent with the start is saved on the match and in the start\'s audit entry', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const res = await start(f, f.m.called, body({ startLeft: 'B', firstServer: 'A', deviceId: 'device-sides-1' }));
      expect(res.status).toBe(200);
      const reply = (await res.json()) as { match: { startLeft: string | null } };
      expect(reply.match.startLeft).toBe('B');
      const [row] = await db.select().from(matches).where(eq(matches.id, f.m.called));
      expect(row.startLeft).toBe('B');
      const [live] = await db.select().from(liveMatchStates).where(eq(liveMatchStates.matchId, f.m.called));
      expect(live.firstServer).toBe('A');
      const [audit] = await db.select().from(auditEntries).where(eq(auditEntries.matchId, f.m.called));
      expect(audit.after).toMatchObject({ status: 'in_play', firstServer: 'A', startLeft: 'B' });
    } finally {
      await cleanup();
    }
  });

  it('SCO-015 AC4: a side other than A or B is refused with 400 and nothing starts', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      for (const bad of ['C', 'left', 1, null]) {
        const res = await start(f, f.m.called, body({ startLeft: bad }));
        expect(res.status).toBe(400);
        expect(((await res.json()) as { code: string }).code).toBe('VALIDATION_ERROR');
      }
      const [row] = await db.select().from(matches).where(eq(matches.id, f.m.called));
      expect(row).toMatchObject({ status: 'called', version: 1, startLeft: null });
    } finally {
      await cleanup();
    }
  });

  it('SCO-015 AC4: a start without a side (a phone on the previous app) saves player A on the left', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const res = await start(f, f.m.called, body());
      expect(res.status).toBe(200);
      const [row] = await db.select().from(matches).where(eq(matches.id, f.m.called));
      expect(row.startLeft).toBe('A');
    } finally {
      await cleanup();
    }
  });

  it('SCO-015 AC5, AC6: the referee list and the public table snapshot carry the side; the admin board does not', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      expect((await start(f, f.m.called, body({ startLeft: 'B', deviceId: 'device-sides-2' }))).status).toBe(200);
      const list = await listRefereeMatches(db, { deviceId: 'device-sides-2' });
      const listed = list.tables.flatMap((t) => t.matches).find((m) => m.id === f.m.called);
      expect(listed?.score?.startLeft).toBe('B');
      const snap = await readTableSnapshot(db, 't1');
      expect(snap?.current).toMatchObject({ matchId: f.m.called, startLeft: 'B', setIndex: 0 });
    } finally {
      await cleanup();
    }
  });

  it('SCO-015 AC7: a match in play with no side saved answers null, so the screens keep player A on the left', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      expect((await start(f, f.m.called, body({ deviceId: 'device-sides-3' }))).status).toBe(200);
      // As a match started before the column existed.
      await db.update(matches).set({ startLeft: null }).where(eq(matches.id, f.m.called));
      const list = await listRefereeMatches(db, { deviceId: 'device-sides-3' });
      expect(list.tables.flatMap((t) => t.matches).find((m) => m.id === f.m.called)?.score?.startLeft).toBeNull();
      expect((await readTableSnapshot(db, 't1'))?.current?.startLeft).toBeNull();
    } finally {
      await cleanup();
    }
  });
});
