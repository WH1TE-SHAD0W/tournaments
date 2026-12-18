import { theTournamentId } from '../../../lib/test-tournament.js';
import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import pkg from 'pg';
import { eq, sql } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { createAuth } from '../../auth/auth.js';
import { user } from '../../auth/schema.js';
import { getOrCreateTournament } from '../../tournament/service.js';
import { divisions } from '../../divisions/schema.js';
import { groups, groupMemberships } from '../../divisions/group-schema.js';
import { matches } from '../../scoring/schema.js';
import { finishMatch, recordWalkover } from '../../scoring/service.js';
import { tables } from '../../tables/schema.js';
import { auditEntries } from '../../audit/schema.js';
import { players } from '../schema.js';
import { withdrawPlayer } from '../service.js';

type TestDb = Awaited<ReturnType<typeof createTestDatabase>>['db'];
const ADMIN = 'admin@example.test';

async function world(db: TestDb) {
  await getOrCreateTournament(db);
  await db.insert(divisions).values([
    { id: 'div-a', tournamentId: theTournamentId, name: 'Muži A', stage: 'group_stage' },
    { id: 'div-p', tournamentId: theTournamentId, name: 'Playoff', stage: 'playoffs' },
    { id: 'div-c', tournamentId: theTournamentId, name: 'Hotová', stage: 'completed' },
  ]);
  await db.insert(groups).values([{ id: 'grp-a', divisionId: 'div-a', name: 'A', locked: true }]);
  await db.insert(tables).values([{ id: 't1', tournamentId: theTournamentId, label: '1' }]);
}

let n = 0;
async function player(db: TestDb, divisionId = 'div-a', group?: string): Promise<string> {
  n += 1;
  const [p] = await db
    .insert(players)
    .values({ tournamentId: theTournamentId, name: 'Ľubomír Hudák', age: 40, sex: 'M', email: `http${n}@example.test`, personalTokenHash: `test-hash-not-real-http-${n}`, divisionId, status: 'active' })
    .returning();
  if (group) await db.insert(groupMemberships).values({ id: randomUUID(), groupId: group, playerId: p.id, position: n });
  return p.id;
}

async function addMatch(db: TestDb, o: { id?: string; a: string | null; b: string | null; status?: 'scheduled' | 'called' | 'in_play'; stage?: 'group' | 'playoff'; divisionId?: string; tableId?: string | null; queuePosition?: number | null }) {
  const id = o.id ?? randomUUID();
  const stage = o.stage ?? 'group';
  await db.insert(matches).values({
    id,
    divisionId: o.divisionId ?? 'div-a',
    groupId: stage === 'group' && (o.divisionId ?? 'div-a') === 'div-a' ? 'grp-a' : null,
    round: 1,
    stage,
    playerAId: o.a,
    playerBId: o.b,
    tableId: o.tableId ?? null,
    queuePosition: o.queuePosition ?? null,
    status: o.status ?? 'scheduled',
    version: 1,
  });
  return id;
}

async function adminCookie(db: TestDb): Promise<string> {
  const auth = createAuth(db);
  await auth.api.signUpEmail({ body: { email: 'admin-http@example.test', password: 'Password123!', name: 'Admin HTTP' }, asResponse: false });
  await db.update(user).set({ role: 'platform_admin', emailVerified: true }).where(eq(user.email, 'admin-http@example.test'));
  const res = await auth.api.signInEmail({ body: { email: 'admin-http@example.test', password: 'Password123!' }, asResponse: true });
  return res.headers.get('set-cookie') || '';
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (res: Response): Promise<any> => res.json();

describe('DIV-009 AC2 / PLT-001: the withdrawal answer over HTTP and on replay', () => {
  it('DIV-009 AC2 / PLT-001 AC2: the counts of the answer are the same on the first answer and on a replay of the same request id', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await world(db);
      const cookie = await adminCookie(db);
      const app = createApp({ db });
      const W = await player(db, 'div-a', 'grp-a');
      const P = await player(db, 'div-a', 'grp-a');
      const Q = await player(db, 'div-a', 'grp-a');
      const R = await player(db, 'div-a', 'grp-a');
      const X = await player(db, 'div-a', 'grp-a');
      // a playoff match with a known opponent (a walkover), a playoff slot without one (left alone),
      // a match in play (left alone), and a match in a completed division (left alone, counted separately)
      await addMatch(db, { a: W, b: P, stage: 'playoff', divisionId: 'div-p' });
      await addMatch(db, { a: W, b: null, stage: 'playoff', divisionId: 'div-p' });
      await addMatch(db, { a: W, b: Q, status: 'in_play', tableId: 't1' });
      await addMatch(db, { a: W, b: R });
      await addMatch(db, { a: X, b: W, divisionId: 'div-c' });
      const requestId = randomUUID();
      const first = await app.request(`/api/admin/players/${W}/withdraw`, { method: 'POST', headers: { Cookie: cookie, 'X-Request-Id': requestId } });
      expect(first.status).toBe(200);
      const body = await json(first);
      expect(body).toMatchObject({ walkovers: 2, matchesInPlay: 1, matchesWithoutOpponent: 1, matchesInClosedDivision: 1 });
      const replay = await app.request(`/api/admin/players/${W}/withdraw`, { method: 'POST', headers: { Cookie: cookie, 'X-Request-Id': requestId } });
      expect(replay.headers.get('X-Idempotent-Replay')).toBe('true');
      expect(await json(replay)).toEqual(body);
      expect((await db.select().from(auditEntries)).filter((a) => a.what === 'match.walkover')).toHaveLength(2);
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC3 / DIV-009 AC2: a withdrawal refused by a busy queue lock answers 503 SERVER_BUSY with Retry-After and changes nothing', async () => {
    const { db, connectionString, cleanup } = await createTestDatabase();
    const holder = new pkg.Client({ connectionString });
    await holder.connect();
    try {
      await world(db);
      const cookie = await adminCookie(db);
      const app = createApp({ db });
      const W = await player(db, 'div-a', 'grp-a');
      const P = await player(db, 'div-a', 'grp-a');
      const M = await addMatch(db, { a: W, b: P });
      await holder.query('BEGIN');
      await holder.query("SELECT pg_advisory_xact_lock(hashtext('deal-table-queues:' || (select id from tournaments order by id limit 1)))");
      const res = await app.request(`/api/admin/players/${W}/withdraw`, { method: 'POST', headers: { Cookie: cookie, 'X-Request-Id': randomUUID() } });
      await holder.query('ROLLBACK');
      expect(res.status).toBe(503);
      expect(res.headers.get('Retry-After')).toBe('1');
      expect((await json(res)).code).toBe('SERVER_BUSY');
      expect((await db.select().from(players).where(eq(players.id, W)))[0].status).toBe('active');
      expect((await db.select().from(matches).where(eq(matches.id, M)))[0].status).toBe('scheduled');
    } finally {
      await holder.end().catch(() => undefined);
      await cleanup();
    }
  });

  it('PLT-001 AC1 / REG-007: PATCH cannot withdraw a player, and cannot return a withdrawn player with a group place to active', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await world(db);
      const cookie = await adminCookie(db);
      const app = createApp({ db });
      const placed = await player(db, 'div-a', 'grp-a');
      const free = await player(db, 'div-c');
      const patch = (id: string, body: unknown) =>
        app.request(`/api/admin/players/${id}`, { method: 'PATCH', headers: { Cookie: cookie, 'Content-Type': 'application/json', 'X-Request-Id': randomUUID() }, body: JSON.stringify(body) });
      const refused = await patch(placed, { status: 'withdrawn' });
      expect(refused.status).toBe(409);
      expect(await json(refused)).toMatchObject({ code: 'INVALID_STATE', field: 'status' });
      expect((await db.select().from(players).where(eq(players.id, placed)))[0].status).toBe('active');

      await withdrawPlayer(db, placed, ADMIN);
      const back = await patch(placed, { status: 'active' });
      expect(back.status).toBe(409);
      expect(await json(back)).toMatchObject({ code: 'INVALID_STATE', field: 'status' });

      await withdrawPlayer(db, free, ADMIN);
      const freeBack = await patch(free, { status: 'active' });
      expect(freeBack.status).toBe(200);
    } finally {
      await cleanup();
    }
  });
});

describe('DIV-009 AC2: no events after a rollback, and the races with the walkover and finish services', () => {
  it('DIV-009 AC2 / PLT-001 AC4: a failure in the middle sends no table event: the table event counters stay where they were', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await world(db);
      const W = await player(db, 'div-a', 'grp-a');
      const P = await player(db, 'div-a', 'grp-a');
      const P2 = await player(db, 'div-a', 'grp-a');
      await addMatch(db, { a: W, b: P, status: 'called', tableId: 't1', queuePosition: 1 });
      await addMatch(db, { a: P2, b: W, tableId: 't1', queuePosition: 2 });
      const seqBefore = (await db.select().from(tables))[0].eventSeq;
      await db.execute(
        sql.raw(`CREATE OR REPLACE FUNCTION fail_evt_audit() RETURNS trigger AS $$ BEGIN IF NEW.what = 'match.walkover' THEN RAISE EXCEPTION 'test failure'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql;`),
      );
      await db.execute(sql.raw(`CREATE TRIGGER fail_evt_audit BEFORE INSERT ON audit_entries FOR EACH ROW EXECUTE FUNCTION fail_evt_audit();`));
      try {
        await expect(withdrawPlayer(db, W, ADMIN)).rejects.toThrow();
      } finally {
        await db.execute(sql.raw(`DROP TRIGGER IF EXISTS fail_evt_audit ON audit_entries;`));
      }
      expect((await db.select().from(tables))[0].eventSeq).toBe(seqBefore);
    } finally {
      await cleanup();
    }
  });

  it('DIV-009 AC2 / PLT-001 AC3: a withdrawal racing the walkover service on the same called match: no 500, the match is walked over once', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await world(db);
      const W = await player(db, 'div-a', 'grp-a');
      const P = await player(db, 'div-a', 'grp-a');
      const M = await addMatch(db, { a: W, b: P, status: 'called', tableId: 't1', queuePosition: 1 });
      const [withdraw, walkover] = await Promise.allSettled([
        withdrawPlayer(db, W, ADMIN),
        recordWalkover(db, M, { version: 1, refereeName: 'Martin Tóth', deviceId: 'device-1', winner: 'B' }),
      ]);
      for (const r of [withdraw, walkover]) {
        if (r.status === 'rejected') expect((r.reason as { status: number }).status).toBeLessThan(500);
      }
      expect(withdraw.status).toBe('fulfilled');
      const audits = (await db.select().from(auditEntries)).filter((a) => a.what === 'match.walkover' && a.matchId === M);
      expect(audits).toHaveLength(1);
      expect((await db.select().from(matches).where(eq(matches.id, M)))[0].status).toBe('walkover');
    } finally {
      await cleanup();
    }
  });

  it('DIV-009 AC2 / PLT-001 AC3: a withdrawal racing the finish service on a match in play: no 500, the match is still in play or finished, never walked over twice', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await world(db);
      const W = await player(db, 'div-a', 'grp-a');
      const P = await player(db, 'div-a', 'grp-a');
      const M = await addMatch(db, { a: W, b: P, status: 'in_play', tableId: 't1' });
      await db.update(tables).set({ status: 'in_play' }).where(eq(tables.id, 't1'));
      const [withdraw, finish] = await Promise.allSettled([
        withdrawPlayer(db, W, ADMIN),
        finishMatch(db, M, { version: 1, seq: 1, deviceId: 'device-1' }),
      ]);
      for (const r of [withdraw, finish]) {
        if (r.status === 'rejected') expect((r.reason as { status: number }).status).toBeLessThan(500);
      }
      expect(withdraw.status).toBe('fulfilled');
      const [m] = await db.select().from(matches).where(eq(matches.id, M));
      expect(['in_play', 'completed', 'walkover']).toContain(m.status);
      expect((await db.select().from(auditEntries)).filter((a) => a.what === 'match.walkover' && a.matchId === M).length).toBeLessThanOrEqual(1);
    } finally {
      await cleanup();
    }
  });
});
