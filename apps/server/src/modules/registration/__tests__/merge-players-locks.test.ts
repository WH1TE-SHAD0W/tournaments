import { theTournamentId } from '../../../lib/test-tournament.js';
import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import pkg from 'pg';
import { eq } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { addClassicDivisions } from '../../../lib/classic-divisions.test-util.js';
import { createApp } from '../../../app.js';
import { createAuth } from '../../auth/auth.js';
import { user } from '../../auth/schema.js';
import { getOrCreateTournament } from '../../tournament/service.js';
import { divisions } from '../../divisions/schema.js';
import { divisionsService } from '../../divisions/service.js';
import { matches } from '../../scoring/schema.js';
import { startMatch, type StartMatchInput } from '../../scoring/service.js';
import { tables } from '../../tables/schema.js';
import { auditEntries } from '../../audit/schema.js';
import { players } from '../schema.js';
import { addPlayerByHand } from '../service.js';
import { mergePlayers } from '../merge.js';

type TestDb = Awaited<ReturnType<typeof createTestDatabase>>['db'];

async function fixture(db: TestDb) {
  await addClassicDivisions(db, (await getOrCreateTournament(db)).id);
  const all = await db.select().from(divisions);
  await db.insert(tables).values({ id: 't1', tournamentId: theTournamentId, label: '1' });
  const mk = (name: string, age = 30) => addPlayerByHand(db, { name, age, sex: 'M' });
  return { division: all[0], other: all[1], all, mk };
}

async function addMatch(db: TestDb, values: Partial<typeof matches.$inferInsert> & { id: string; divisionId: string; playerAId: string; playerBId: string }) {
  await db.insert(matches).values({ stage: 'group', round: 1, status: 'scheduled', ...values });
}

async function connect(connectionString: string) {
  const client = new pkg.Client({ connectionString });
  await client.connect();
  return client;
}

async function waitUntil(db: TestDb, sql: string) {
  for (let i = 0; i < 100; i++) {
    const res = (await db.execute(sql as never)) as unknown as { rows: unknown[] };
    if (res.rows.length > 0) return res.rows;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`condition never became true: ${sql}`);
}

/** pg_locks key of an advisory lock taken with hashtext('<name>'). */
const advisoryKey = (name: string) => `(((classid::bigint << 32) | objid::bigint) = hashtext('${name}')::bigint)`;
/** Waiting locks of THIS test database only: pg_locks is cluster-wide, so the session's database is joined. */
const NOT_GRANTED = `select l.pid from pg_locks l join pg_stat_activity a on a.pid = l.pid where l.locktype = 'advisory' and not l.granted and a.datname = current_database()`;
const WAITING_ROW = `select 1 from pg_locks l join pg_stat_activity a on a.pid = l.pid where l.locktype in ('transactionid','tuple') and not l.granted and a.datname = current_database()`;

/** Ends the lock holders (a rollback first, so nothing stays locked) and lets every pending merge finish. */
async function release(holders: pkg.Client[], pending: Promise<unknown>[]) {
  for (const h of holders) {
    await h.query('ROLLBACK').catch(() => undefined);
    await h.end().catch(() => undefined);
  }
  await Promise.allSettled(pending);
}

describe('REG-004 AC2: a merge refused or ordered against other writers', () => {
  it('REG-004 AC2: a division written without any lock while the merge waits for the rows is read after the wait: the merge refuses DIVISIONS_DIFFER and changes nothing', async () => {
    const { db, connectionString, cleanup } = await createTestDatabase();
    const holders: pkg.Client[] = [];
    const pending: Promise<unknown>[] = [];
    try {
      const { division, other, mk } = await fixture(db);
      const keep = await mk('Ján Novák');
      const dup = await mk('jan novak');
      await db.update(players).set({ divisionId: division.id }).where(eq(players.id, keep.player.id));
      // the duplicate brings a match, so the different-division refusal applies once his division is written
      const partner = await mk('Peter Malý', 31);
      await addMatch(db, { id: 'dup-m', divisionId: division.id, playerAId: partner.player.id, playerBId: dup.player.id });
      const writer = await connect(connectionString);
      holders.push(writer);
      await writer.query('BEGIN');
      await writer.query('UPDATE players SET division_id = $1 WHERE id = $2', [other.id, dup.player.id]);
      const outcome = mergePlayers(db, keep.player.id, dup.player.id).then(() => null, (e: unknown) => e);
      pending.push(outcome);
      await waitUntil(db, WAITING_ROW);
      await writer.query('COMMIT');
      expect(await outcome).toMatchObject({ code: 'CONFLICT', reason: 'DIVISIONS_DIFFER' });
      expect(await db.select().from(players)).toHaveLength(3);
    } finally {
      await release(holders, pending);
      await cleanup();
    }
  });

  it('REG-004 AC2 & SCO-003: a start that wins the race makes the merge refuse; a start with the old version after a merge is refused', async () => {
    const { db, connectionString, cleanup } = await createTestDatabase();
    const holders: pkg.Client[] = [];
    const pending: Promise<unknown>[] = [];
    try {
      const { division, mk } = await fixture(db);
      const race1 = randomUUID();
      const race2 = randomUUID();
      await db.update(divisions).set({ stage: 'group_stage' }).where(eq(divisions.id, division.id));
      const a = await mk('Peter Malý', 31);
      const dup1 = await mk('Eva Kráľová', 28);
      const keep1 = await mk('eva kralova', 28);
      await addMatch(db, { id: race1, divisionId: division.id, playerAId: a.player.id, playerBId: dup1.player.id, status: 'called', tableId: 't1', queuePosition: 1 });
      const body = (version: number) => ({ version, refereeName: 'Referee Test', firstServer: 'A', deviceId: 'device-not-real' }) as StartMatchInput;

      // The merge waits for the registration lock (held here); the start does not need it and goes first.
      const holder = await connect(connectionString);
      holders.push(holder);
      await holder.query('BEGIN');
      await holder.query("select pg_advisory_xact_lock(hashtext('players.duplicate-check'))");
      const merging = mergePlayers(db, keep1.player.id, dup1.player.id).then(() => null, (e: unknown) => e);
      pending.push(merging);
      await waitUntil(db, NOT_GRANTED);
      const started = await startMatch(db, race1, body(1), { lockTimeoutMs: 60_000 });
      expect(started.ok).toBe(true);
      await holder.query('COMMIT');
      expect(await merging).toMatchObject({ code: 'MATCH_ALREADY_LIVE', reason: 'PLAYER_IN_PLAY', matchIds: [race1] });
      expect((await db.select().from(matches).where(eq(matches.id, race1)))[0]).toMatchObject({ playerBId: dup1.player.id });
      expect(await db.select().from(players).where(eq(players.id, dup1.player.id))).toHaveLength(1);

      // The merge wins: the moved match has a new version, so a start that carries the old one is refused.
      const dup2 = await mk('Lucia Szabová', 29);
      const keep2 = await mk('lucia szabova', 29);
      await addMatch(db, { id: race2, divisionId: division.id, playerAId: a.player.id, playerBId: dup2.player.id, round: 2, status: 'called', tableId: 't1', queuePosition: 2 });
      await mergePlayers(db, keep2.player.id, dup2.player.id);
      const [moved] = await db.select().from(matches).where(eq(matches.id, race2));
      expect(moved).toMatchObject({ playerBId: keep2.player.id, version: 2 });
      const stale = await startMatch(db, race2, body(1), { lockTimeoutMs: 60_000 });
      expect(stale).toMatchObject({ ok: false, status: 409, body: { code: 'STALE_VERSION' } });
      expect((await db.select().from(matches).where(eq(matches.id, race2)))[0].status).toBe('called');
    } finally {
      await release(holders, pending);
      await cleanup();
    }
  });

  it('REG-004 AC2 & SCO-011: a moved called match keeps its updatedAt (it starts the no-show timer) and gets a new version', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { division, mk } = await fixture(db);
      const a = await mk('Peter Malý', 31);
      const dup = await mk('Eva Kráľová', 28);
      const keep = await mk('eva kralova', 28);
      const calledAt = new Date('2026-12-17T09:00:00.000Z');
      await addMatch(db, { id: 'called1', divisionId: division.id, playerAId: a.player.id, playerBId: dup.player.id, status: 'called', tableId: 't1', queuePosition: 1, updatedAt: calledAt });
      await mergePlayers(db, keep.player.id, dup.player.id);
      const [m] = await db.select().from(matches).where(eq(matches.id, 'called1'));
      expect(m).toMatchObject({ playerBId: keep.player.id, status: 'called', version: 2 });
      expect(m.updatedAt.toISOString()).toBe(calledAt.toISOString());
    } finally {
      await cleanup();
    }
  });

  it('REG-004 AC2: a round clash alone refuses the merge, naming both matches', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { division, mk } = await fixture(db);
      const x = await mk('Peter Malý', 31);
      const y = await mk('Martin Tóth', 40);
      const keep = await mk('Eva Kráľová', 28);
      const dup = await mk('eva kralova', 28);
      await addMatch(db, { id: 'k1', divisionId: division.id, stage: 'playoff', round: 1, playerAId: keep.player.id, playerBId: x.player.id });
      await addMatch(db, { id: 'd1', divisionId: division.id, stage: 'playoff', round: 1, playerAId: dup.player.id, playerBId: y.player.id });
      expect(await mergePlayers(db, keep.player.id, dup.player.id).then(() => null, (e: unknown) => e)).toMatchObject({
        code: 'CONFLICT',
        reason: 'MATCH_CONFLICT',
        matchIds: ['d1', 'k1'],
      });
      expect(await db.select().from(players).where(eq(players.id, dup.player.id))).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });

  it('REG-004 AC2: a pair that is not a possible duplicate is always refused with NOT_A_DUPLICATE, and nothing is deleted', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { mk } = await fixture(db);
      const keep = await mk('Peter Malý', 31);
      const other = await mk('Eva Kráľová', 28);
      const sameNameOtherAge = await mk('peter maly', 32);
      expect(await mergePlayers(db, keep.player.id, other.player.id).then(() => null, (e: unknown) => e)).toMatchObject({ code: 'CONFLICT', reason: 'NOT_A_DUPLICATE' });
      expect(await mergePlayers(db, keep.player.id, sameNameOtherAge.player.id).then(() => null, (e: unknown) => e)).toMatchObject({ code: 'CONFLICT', reason: 'NOT_A_DUPLICATE' });
      expect(await db.select().from(players)).toHaveLength(3);
      expect((await db.select().from(auditEntries)).filter((x) => x.what === 'player.merge')).toHaveLength(0);
    } finally {
      await cleanup();
    }
  });

  it('REG-004 AC2: a 409 over HTTP carries code, reason and match ids, and a repeated request id replays it', async () => {
    const oldDbUrl = process.env.DATABASE_URL;
    const { db, connectionString, cleanup } = await createTestDatabase();
    try {
      process.env.DATABASE_URL = connectionString;
      const { division, mk } = await fixture(db);
      const auth = createAuth(db);
      await auth.api.signUpEmail({ body: { email: 'admin@example.test', password: 'Password123!', name: 'Admin User' }, asResponse: false });
      await db.update(user).set({ role: 'platform_admin', emailVerified: true }).where(eq(user.email, 'admin@example.test'));
      const signIn = await auth.api.signInEmail({ body: { email: 'admin@example.test', password: 'Password123!' }, asResponse: true });
      const cookie = signIn.headers.get('set-cookie') || '';
      const app = createApp({ db });
      const a = await mk('Peter Malý', 31);
      const dup = await mk('Eva Kráľová', 28);
      const keep = await mk('eva kralova', 28);
      await addMatch(db, { id: 'live-http', divisionId: division.id, playerAId: a.player.id, playerBId: dup.player.id, status: 'in_play' });
      const post = () =>
        app.request('/api/admin/players/merge', {
          method: 'POST',
          headers: { Cookie: cookie, 'Content-Type': 'application/json', 'X-Request-Id': 'req-merge-409' },
          body: JSON.stringify({ keepId: keep.player.id, removeId: dup.player.id }),
        });
      const first = await post();
      expect(first.status).toBe(409);
      const text = await first.text();
      expect(JSON.parse(text)).toEqual({ code: 'MATCH_ALREADY_LIVE', reason: 'PLAYER_IN_PLAY', matchIds: ['live-http'] });
      const again = await post();
      expect(again.status).toBe(409);
      expect(again.headers.get('X-Idempotent-Replay')).toBe('true');
      expect(await again.text()).toBe(text);
      expect(await db.select().from(players).where(eq(players.id, dup.player.id))).toHaveLength(1);
    } finally {
      if (oldDbUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = oldDbUrl;
      await cleanup();
    }
  });

  it('REG-004 AC2: lock order: every division lock is held before the queue lock is asked for, and the queue lock comes after a held division lock', async () => {
    const { db, connectionString, cleanup } = await createTestDatabase();
    const holders: pkg.Client[] = [];
    const pending: Promise<unknown>[] = [];
    try {
      const { all, mk } = await fixture(db);
      expect(all.length).toBeGreaterThanOrEqual(2);
      const keep = await mk('Ján Novák');
      const dup = await mk('jan novak');
      const holdsDivisionLock = (pid: number, divisionId: string) =>
        `select 1 from pg_locks where locktype = 'advisory' and granted and pid = ${pid} and ${advisoryKey(`division-groups:${divisionId}`)}`;
      const holdsQueueLock = (pid: number) =>
        `select 1 from pg_locks where locktype = 'advisory' and granted and pid = ${pid} and (((classid::bigint << 32) | objid::bigint) = hashtext('deal-table-queues:' || (select id from tournaments order by id limit 1))::bigint)`;

      // 1. The queue lock is busy: the merge waits for it with all division locks already held.
      const queueHolder = await connect(connectionString);
      holders.push(queueHolder);
      await queueHolder.query('BEGIN');
      await queueHolder.query("select pg_advisory_xact_lock(hashtext('deal-table-queues:' || (select id from tournaments order by id limit 1)))");
      const first = mergePlayers(db, keep.player.id, dup.player.id);
      pending.push(first);
      const [{ pid }] = (await waitUntil(db, NOT_GRANTED)) as { pid: number }[];
      for (const d of all) expect(((await db.execute(holdsDivisionLock(pid, d.id) as never)) as unknown as { rows: unknown[] }).rows).toHaveLength(1);
      await queueHolder.query('COMMIT');
      await first;

      // 2. One division lock is busy: the merge waits there and has not taken the queue lock.
      const keep2 = await mk('Lucia Szabová', 29);
      const dup2 = await mk('lucia szabova', 29);
      const divisionHolder = await connect(connectionString);
      holders.push(divisionHolder);
      await divisionHolder.query('BEGIN');
      await divisionHolder.query('select pg_advisory_xact_lock(hashtext($1))', [`division-groups:${all[all.length - 1].id}`]);
      const second = mergePlayers(db, keep2.player.id, dup2.player.id);
      pending.push(second);
      const [{ pid: pid2 }] = (await waitUntil(db, NOT_GRANTED)) as { pid: number }[];
      expect(((await db.execute(holdsQueueLock(pid2) as never)) as unknown as { rows: unknown[] }).rows).toHaveLength(0);
      await divisionHolder.query('COMMIT');
      await second;
    } finally {
      await release(holders, pending);
      await cleanup();
    }
  });

  it('REG-004 AC2: merging two pool players while the same two are moved into a division never deadlocks', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { division, mk } = await fixture(db);
      for (let i = 0; i < 5; i++) {
        const keep = await mk(`Zuzana Balážová ${i}`, 22);
        const dup = await mk(`zuzana balazova ${i}`, 22);
        const results = await Promise.allSettled([
          mergePlayers(db, keep.player.id, dup.player.id),
          divisionsService.movePlayersDivision(db, { targetDivisionId: division.id, playerIds: [dup.player.id, keep.player.id] }),
        ]);
        for (const r of results) {
          if (r.status === 'rejected') expect(String((r.reason as { code?: string }).code ?? r.reason)).not.toMatch(/40P01|deadlock/i);
        }
      }
    } finally {
      await cleanup();
    }
  });
});
