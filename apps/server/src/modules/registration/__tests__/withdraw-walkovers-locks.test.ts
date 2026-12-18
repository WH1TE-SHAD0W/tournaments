import { theTournamentId } from '../../../lib/test-tournament.js';
import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import pkg from 'pg';
import { eq, sql } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { AppError } from '../../../lib/errors.js';
import { getOrCreateTournament } from '../../tournament/service.js';
import { divisions } from '../../divisions/schema.js';
import { groups, groupMemberships } from '../../divisions/group-schema.js';
import { divisionsService } from '../../divisions/service.js';
import { matches } from '../../scoring/schema.js';
import { startMatch } from '../../scoring/service.js';
import { tables } from '../../tables/schema.js';
import { auditEntries } from '../../audit/schema.js';
import { players } from '../schema.js';
import { addPlayerByHand } from '../service.js';
import { mergePlayers } from '../merge.js';
import { withdrawPlayer } from '../service.js';

type TestDb = Awaited<ReturnType<typeof createTestDatabase>>['db'];
const ADMIN = 'admin@example.test';

async function world(db: TestDb) {
  await getOrCreateTournament(db);
  await db.insert(divisions).values([
    { id: 'div-a', tournamentId: theTournamentId, name: 'Muži A', stage: 'group_stage' },
    { id: 'div-b', tournamentId: theTournamentId, name: 'Muži B', stage: 'pool' },
  ]);
  await db.insert(groups).values([{ id: 'grp-a', divisionId: 'div-a', name: 'A', locked: true }]);
  await db.insert(tables).values([{ id: 't1', tournamentId: theTournamentId, label: '1' }]);
}

let n = 0;
async function player(db: TestDb, group?: string): Promise<string> {
  n += 1;
  const [p] = await db
    .insert(players)
    .values({ tournamentId: theTournamentId, name: 'Ján Varga', age: 30, sex: 'M', email: `lock${n}@example.test`, personalTokenHash: `test-hash-not-real-lock-${n}`, divisionId: 'div-a', status: 'active' })
    .returning();
  if (group) await db.insert(groupMemberships).values({ id: randomUUID(), groupId: group, playerId: p.id, position: n });
  return p.id;
}

async function addMatch(db: TestDb, a: string, b: string, status: 'scheduled' | 'called' = 'called', tableId: string | null = 't1', queuePosition: number | null = 1): Promise<string> {
  const id = randomUUID();
  await db.insert(matches).values({ id, divisionId: 'div-a', groupId: 'grp-a', round: 1, stage: 'group', playerAId: a, playerBId: b, tableId, queuePosition, status, version: 1 });
  return id;
}

async function connect(connectionString: string) {
  const client = new pkg.Client({ connectionString });
  await client.connect();
  return client;
}

async function waitUntil(db: TestDb, query: string, minRows = 1) {
  for (let i = 0; i < 200; i++) {
    const res = (await db.execute(sql.raw(query))) as unknown as { rows: unknown[] };
    if (res.rows.length >= minRows) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`condition never became true: ${query}`);
}

/** Advisory locks waiting in THIS test database (pg_locks is cluster-wide). */
const WAITING_ADVISORY = `select l.pid from pg_locks l join pg_stat_activity a on a.pid = l.pid where l.locktype = 'advisory' and not l.granted and a.datname = current_database()`;

/** Every settled rejection must be a refusal (AppError below 500), never a server error or a deadlock. */
function expectNoServerError(results: PromiseSettledResult<unknown>[]) {
  for (const r of results) {
    if (r.status === 'rejected') {
      expect(r.reason).toBeInstanceOf(AppError);
      expect((r.reason as AppError).status).toBeLessThan(500);
    }
  }
}

describe('DIV-009 AC2 / PLT-001 AC3: a withdrawal ordered against the other writers of the same match', () => {
  it('DIV-009 AC2: a withdrawal waits for a queue holder that starts the match, then sees it in play and leaves it alone', async () => {
    const { db, connectionString, cleanup } = await createTestDatabase();
    const holder = await connect(connectionString);
    try {
      await world(db);
      const W = await player(db, 'grp-a');
      const P = await player(db, 'grp-a');
      const M = await addMatch(db, W, P);
      await holder.query('BEGIN');
      await holder.query("SELECT pg_advisory_xact_lock(hashtext('deal-table-queues:' || (select id from tournaments order by id limit 1)))");
      await holder.query("UPDATE matches SET status = 'in_play', referee_name = 'Martin Tóth' WHERE id = $1", [M]);
      await holder.query("UPDATE tables SET status = 'in_play' WHERE id = 't1'");
      const pending = withdrawPlayer(db, W, ADMIN);
      await waitUntil(db, WAITING_ADVISORY);
      await holder.query('COMMIT');
      const res = await pending;
      expect(res!.matchesInPlay).toBe(1);
      expect(res!.walkovers).toBe(0);
      const [m] = await db.select().from(matches).where(eq(matches.id, M));
      expect(m.status).toBe('in_play');
    } finally {
      await holder.end().catch(() => undefined);
      await cleanup();
    }
  });

  it('DIV-009 AC2 / PLT-001 AC3: a withdrawal waits for a queue holder that finishes the match, then finds it completed and changes nothing on it', async () => {
    const { db, connectionString, cleanup } = await createTestDatabase();
    const holder = await connect(connectionString);
    try {
      await world(db);
      const W = await player(db, 'grp-a');
      const P = await player(db, 'grp-a');
      const M = await addMatch(db, W, P, 'scheduled');
      await holder.query('BEGIN');
      await holder.query("SELECT pg_advisory_xact_lock(hashtext('deal-table-queues:' || (select id from tournaments order by id limit 1)))");
      await holder.query("UPDATE matches SET status = 'completed', winner_id = $2 WHERE id = $1", [M, P]);
      const pending = withdrawPlayer(db, W, ADMIN);
      await waitUntil(db, WAITING_ADVISORY);
      await holder.query('COMMIT');
      const res = await pending;
      expect(res!.walkovers).toBe(0);
      const [m] = await db.select().from(matches).where(eq(matches.id, M));
      expect(m.status).toBe('completed');
      expect(m.winnerId).toBe(P);
    } finally {
      await holder.end().catch(() => undefined);
      await cleanup();
    }
  });

  it('DIV-009 AC2 / PLT-001 AC3: a withdrawal racing a real start of the same called match: no deadlock, no 500, and the two results agree', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await world(db);
      const W = await player(db, 'grp-a');
      const P = await player(db, 'grp-a');
      const M = await addMatch(db, W, P);
      const [results] = await Promise.all([
        Promise.allSettled([withdrawPlayer(db, W, ADMIN), startMatch(db, M, { version: 1, refereeName: 'Martin Tóth', firstServer: 'A', deviceId: 'device-1' })]),
      ]);
      expectNoServerError(results);
      const withdraw = results[0];
      expect(withdraw.status).toBe('fulfilled');
      const [m] = await db.select().from(matches).where(eq(matches.id, M));
      const [p] = await db.select().from(players).where(eq(players.id, W));
      expect(p.status).toBe('withdrawn');
      // a refused start is an answer (ok: false), not a thrown error
      const startOk = results[1].status === 'fulfilled' && (results[1].value as { ok: boolean }).ok === true;
      if (startOk) {
        // start first: the withdrawal leaves the match in play
        expect(m.status).toBe('in_play');
        expect((withdraw as PromiseFulfilledResult<{ matchesInPlay: number }>).value.matchesInPlay).toBe(1);
      } else {
        // withdrawal first: the start is refused, the match is the walkover
        expect(m.status).toBe('walkover');
      }
    } finally {
      await cleanup();
    }
  });

  it('DIV-009 AC1 / REG-005: a withdrawal waits for a move of the same player, and the two agree with no 500', async () => {
    const { db, connectionString, cleanup } = await createTestDatabase();
    const holder = await connect(connectionString);
    try {
      await world(db);
      const W = await player(db);
      await db.insert(divisions).values({ id: 'div-c', tournamentId: theTournamentId, name: 'Muži C', stage: 'pool' }).catch(() => undefined);
      await holder.query('BEGIN');
      await holder.query("SELECT pg_advisory_xact_lock(hashtext('division-groups:div-a'))");
      const withdraw = withdrawPlayer(db, W, ADMIN);
      const move = divisionsService.movePlayersDivision(db, { playerId: W, targetDivisionId: 'div-b' }, ADMIN);
      await waitUntil(db, WAITING_ADVISORY, 2);
      await holder.query('COMMIT');
      const results = await Promise.allSettled([withdraw, move]);
      expectNoServerError(results);
      expect(results[0].status).toBe('fulfilled');
      const audits = (await db.select().from(auditEntries).where(eq(auditEntries.playerId, W))).filter((a) => a.what === 'player.withdraw');
      expect(audits).toHaveLength(1);
      const [p] = await db.select().from(players).where(eq(players.id, W));
      expect(p.status).toBe('withdrawn');
    } finally {
      await holder.end().catch(() => undefined);
      await cleanup();
    }
  });

  it('REG-004 AC2 / DIV-009 AC1: a withdrawal and a merge of the same pair at once: no deadlock, no 500, one clear result each', async () => {
    const { db, connectionString, cleanup } = await createTestDatabase();
    const holder = await connect(connectionString);
    try {
      await world(db);
      const keep = await addPlayerByHand(db, { name: 'Peter Novák', age: 40, sex: 'M' });
      const remove = await addPlayerByHand(db, { name: 'peter novak', age: 40, sex: 'M' });
      await holder.query('BEGIN');
      await holder.query("SELECT pg_advisory_xact_lock(hashtext('players.duplicate-check'))");
      const withdraw = withdrawPlayer(db, remove.player.id, ADMIN);
      const merge = mergePlayers(db, keep.player.id, remove.player.id, ADMIN);
      await waitUntil(db, WAITING_ADVISORY, 2);
      await holder.query('COMMIT');
      const results = await Promise.allSettled([withdraw, merge]);
      expectNoServerError(results);
      expect(results[0].status).toBe('fulfilled');
      const value = (results[0] as PromiseFulfilledResult<{ player: { status: string } } | null>).value;
      const [p] = await db.select().from(players).where(eq(players.id, remove.player.id));
      if (value === null) {
        // the merge went first: the removed record is gone and the withdrawal found nothing
        expect(p).toBeUndefined();
      } else {
        // the withdrawal went first: the merge then refused (the record stays withdrawn) or took it (its entries are removed)
        expect(p === undefined || p.status === 'withdrawn').toBe(true);
        if (p !== undefined) {
          const withdrawals = (await db.select().from(auditEntries).where(eq(auditEntries.what, 'player.withdraw'))).filter((x) => x.playerId === remove.player.id);
          expect(withdrawals).toHaveLength(1);
        }
      }
    } finally {
      await holder.end().catch(() => undefined);
      await cleanup();
    }
  });

  it('DIV-009 AC2 / PLT-001 AC2: two withdrawals of one player at once: one withdraws, the other finds him withdrawn; one audit each', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await world(db);
      const W = await player(db, 'grp-a');
      const P = await player(db, 'grp-a');
      const Q = await player(db, 'grp-a');
      await addMatch(db, W, P, 'scheduled', null, null);
      await addMatch(db, W, Q, 'scheduled', null, null);
      const results = await Promise.all([withdrawPlayer(db, W, ADMIN), withdrawPlayer(db, W, ADMIN)]);
      expect(results.map((r) => r!.walkovers).sort()).toEqual([0, 2]);
      const audits = await db.select().from(auditEntries);
      expect(audits.filter((a) => a.what === 'player.withdraw' && a.playerId === W)).toHaveLength(1);
      expect(audits.filter((a) => a.what === 'match.walkover')).toHaveLength(2);
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC3: a withdrawal refused by a busy queue lock is 503 SERVER_BUSY after a bounded wait, and changes nothing', async () => {
    const { db, connectionString, cleanup } = await createTestDatabase();
    const holder = await connect(connectionString);
    try {
      await world(db);
      const W = await player(db, 'grp-a');
      const P = await player(db, 'grp-a');
      const M = await addMatch(db, W, P, 'scheduled', null, null);
      await holder.query('BEGIN');
      await holder.query("SELECT pg_advisory_xact_lock(hashtext('deal-table-queues:' || (select id from tournaments order by id limit 1)))");
      const err = await withdrawPlayer(db, W, ADMIN).then(
        () => null,
        (e: unknown) => e as AppError,
      );
      await holder.query('ROLLBACK');
      expect(err).toBeInstanceOf(AppError);
      expect(err!.status).toBe(503);
      expect(err!.code).toBe('SERVER_BUSY');
      const [p] = await db.select().from(players).where(eq(players.id, W));
      expect(p.status).toBe('active');
      expect((await db.select().from(matches).where(eq(matches.id, M)))[0].status).toBe('scheduled');
    } finally {
      await holder.end().catch(() => undefined);
      await cleanup();
    }
  });
});
