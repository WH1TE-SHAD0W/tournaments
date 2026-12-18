import { theTournamentId } from '../../../lib/test-tournament.js';
import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq, and, sql } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { getOrCreateTournament } from '../../tournament/service.js';
import { divisions } from '../../divisions/schema.js';
import { groups, groupMemberships } from '../../divisions/group-schema.js';
import { matches } from '../../scoring/schema.js';
import { tables } from '../../tables/schema.js';
import { auditEntries } from '../../audit/schema.js';
import { players } from '../schema.js';
import { withdrawPlayer } from '../service.js';

type TestDb = Awaited<ReturnType<typeof createTestDatabase>>['db'];
const ADMIN = 'admin@example.test';

/** Group A of division A is locked (after the lock); table t1 and t2 exist; the tournament row is created. */
async function world(db: TestDb) {
  await getOrCreateTournament(db);
  await db.insert(divisions).values([
    { id: 'div-a', tournamentId: theTournamentId, name: 'Muži A', stage: 'group_stage' },
    { id: 'div-b', tournamentId: theTournamentId, name: 'Muži B', stage: 'pool' },
  ]);
  await db.insert(groups).values([
    { id: 'grp-a', divisionId: 'div-a', name: 'A', locked: true },
    { id: 'grp-b', divisionId: 'div-b', name: 'B', locked: false },
  ]);
  await db.insert(tables).values([
    { id: 't1', tournamentId: theTournamentId, label: '1' },
    { id: 't2', tournamentId: theTournamentId, label: '2' },
  ]);
}

const SLOVAK = ['Jozef Horváth', 'Mária Kováčová', 'Peter Novák', 'Lucia Szabová', 'Martin Tóth', 'Zuzana Balážová', 'Ján Varga', 'Katarína Molnárová'];
let counter = 0;
async function player(db: TestDb, opts: { divisionId?: string | null; status?: 'active' | 'withdrawn'; group?: string } = {}): Promise<string> {
  counter += 1;
  const [p] = await db
    .insert(players)
    .values({ tournamentId: theTournamentId,
      name: SLOVAK[(counter - 1) % SLOVAK.length],
      age: 30,
      sex: 'M',
      email: `player${counter}@example.test`,
      personalTokenHash: `test-hash-not-real-${counter}`,
      divisionId: opts.divisionId === undefined ? 'div-a' : opts.divisionId,
      status: opts.status ?? 'active',
    })
    .returning();
  if (opts.group) await db.insert(groupMemberships).values({ id: randomUUID(), groupId: opts.group, playerId: p.id, position: counter });
  return p.id;
}

interface MatchOpts {
  id?: string;
  a: string | null;
  b: string | null;
  status?: 'scheduled' | 'called' | 'in_play' | 'completed' | 'walkover' | 'retired' | 'cancelled';
  tableId?: string | null;
  queuePosition?: number | null;
  stage?: 'group' | 'playoff';
  bestOf?: number;
  divisionId?: string;
}

async function addMatch(db: TestDb, o: MatchOpts): Promise<string> {
  const id = o.id ?? randomUUID();
  const stage = o.stage ?? 'group';
  await db.insert(matches).values({
    id,
    divisionId: o.divisionId ?? 'div-a',
    groupId: stage === 'group' ? 'grp-a' : null,
    round: 1,
    stage,
    playerAId: o.a,
    playerBId: o.b,
    tableId: o.tableId === undefined ? null : o.tableId,
    queuePosition: o.queuePosition ?? null,
    status: o.status ?? 'scheduled',
    bestOf: o.bestOf ?? 3,
    version: 1,
  });
  return id;
}

const row = async (db: TestDb, id: string) => (await db.select().from(matches).where(eq(matches.id, id)))[0];
const tableRow = async (db: TestDb, id: string) => (await db.select().from(tables).where(eq(tables.id, id)))[0];
const auditsOf = async (db: TestDb, what: string) => (await db.select().from(auditEntries).where(eq(auditEntries.what, what)));

describe('DIV-009 AC2: a withdrawal after the lock turns the unplayed matches into walkovers', () => {
  it('DIV-009 AC2: unplayed matches become walkovers to the opponents, the played one stands, the player keeps division and group', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await world(db);
      const W = await player(db, { group: 'grp-a' });
      const P = await player(db, { group: 'grp-a' });
      const Q = await player(db, { group: 'grp-a' });
      const R = await player(db, { group: 'grp-a' });
      const played = await addMatch(db, { a: W, b: P, status: 'completed' });
      const queued = await addMatch(db, { a: W, b: Q, tableId: 't1', queuePosition: 2 });
      const head = await addMatch(db, { a: R, b: W, status: 'called', tableId: 't1', queuePosition: 1 });

      const res = await withdrawPlayer(db, W, ADMIN);
      expect(res).not.toBeNull();
      expect(res!.player!.status).toBe('withdrawn');
      expect(res?.walkovers).toBe(2);
      expect(res!.matchesInPlay).toBe(0);
      expect(res!.matchesWithoutOpponent).toBe(0);

      expect((await row(db, played)).status).toBe('completed');
      expect((await row(db, queued)).status).toBe('walkover');
      expect((await row(db, queued)).winnerId).toBe(Q);
      expect((await row(db, head)).status).toBe('walkover');
      expect((await row(db, head)).winnerId).toBe(R);
      const [p] = await db.select().from(players).where(eq(players.id, W));
      expect(p.divisionId).toBe('div-a');
      const mem = await db.select().from(groupMemberships).where(eq(groupMemberships.playerId, W));
      expect(mem).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });

  it('DIV-009 AC2 / RUL-014 AC3: the flagged walkover credits the sets needed for best of 3, 5 and 7, and no points', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await world(db);
      const W = await player(db, { group: 'grp-a' });
      const ids = [3, 5, 7].map(() => null as string | null);
      for (const [i, bestOf] of [3, 5, 7].entries()) {
        const opp = await player(db, { group: 'grp-a' });
        ids[i] = await addMatch(db, { a: opp, b: W, bestOf, tableId: null });
      }
      await withdrawPlayer(db, W, ADMIN);
      const audits = await auditsOf(db, 'match.walkover');
      const credited = ids.map((id) => (audits.find((a) => a.matchId === id)!.after as { sets: number[] }).sets);
      expect(credited).toEqual([
        [2, 0],
        [3, 0],
        [4, 0],
      ]);
      expect(await db.select().from(matches).where(eq(matches.status, 'walkover')).then((r) => r.length)).toBe(3);
    } finally {
      await cleanup();
    }
  });

  it('DIV-009 AC2: a match in play is left alone and counted, the withdrawal succeeds, and its table stays in play', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await world(db);
      const W = await player(db, { group: 'grp-a' });
      const P = await player(db, { group: 'grp-a' });
      const Q = await player(db, { group: 'grp-a' });
      await db.update(tables).set({ status: 'in_play' }).where(eq(tables.id, 't1'));
      const playing = await addMatch(db, { a: W, b: P, status: 'in_play', tableId: 't1' });
      const scheduled = await addMatch(db, { a: W, b: Q, tableId: null });

      const res = await withdrawPlayer(db, W, ADMIN);
      expect(res!.matchesInPlay).toBe(1);
      expect(res!.walkovers).toBe(1);
      expect((await row(db, playing)).status).toBe('in_play');
      expect((await tableRow(db, 't1')).status).toBe('in_play');
      expect((await row(db, scheduled)).status).toBe('walkover');
    } finally {
      await cleanup();
    }
  });

  it('DIV-009 AC2: a playoff match whose opponent is not known yet is left alone and counted', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await world(db);
      const W = await player(db, { group: 'grp-a' });
      const slot = await addMatch(db, { a: W, b: null, stage: 'playoff', tableId: null });
      const res = await withdrawPlayer(db, W, ADMIN);
      expect(res!.matchesWithoutOpponent).toBe(1);
      expect(res!.walkovers).toBe(0);
      expect((await row(db, slot)).status).toBe('scheduled');
      expect((await row(db, slot)).version).toBe(1);
    } finally {
      await cleanup();
    }
  });

  it('DIV-009 AC2: completed, walkover, retired and cancelled matches never change', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await world(db);
      const W = await player(db, { group: 'grp-a' });
      const P = await player(db, { group: 'grp-a' });
      const statuses = ['completed', 'walkover', 'retired', 'cancelled'] as const;
      const ids = [];
      for (const s of statuses) ids.push(await addMatch(db, { a: W, b: P, status: s, tableId: null }));
      const res = await withdrawPlayer(db, W, ADMIN);
      expect(res!.walkovers).toBe(0);
      for (const [i, s] of statuses.entries()) {
        const m = await row(db, ids[i]);
        expect(m.status).toBe(s);
        expect(m.version).toBe(1);
      }
    } finally {
      await cleanup();
    }
  });

  it('DIV-009 AC2 / TAB-003 AC2: the called head is walked over, the next match of other players is called exactly once', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await world(db);
      const W = await player(db, { group: 'grp-a' });
      const P = await player(db, { group: 'grp-a' });
      const P2 = await player(db, { group: 'grp-a' });
      const P3 = await player(db, { group: 'grp-a' });
      const P4 = await player(db, { group: 'grp-a' });
      const head = await addMatch(db, { a: W, b: P, status: 'called', tableId: 't1', queuePosition: 1 });
      const next = await addMatch(db, { a: P2, b: P3, tableId: 't1', queuePosition: 2 });
      const later = await addMatch(db, { a: W, b: P4, tableId: 't1', queuePosition: 3 });
      const res = await withdrawPlayer(db, W, ADMIN);
      expect(res?.walkovers).toBe(2);
      expect((await row(db, head)).status).toBe('walkover');
      expect((await row(db, later)).status).toBe('walkover');
      expect((await row(db, next)).status).toBe('called');
      expect((await row(db, next)).version).toBeGreaterThan(1);
      const calls = (await auditsOf(db, 'match.call')).filter((a) => a.matchId === next);
      expect(calls).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });

  it('DIV-009 AC2 / TAB-003 AC3: the next match of other players is not called while one of its players is busy at another table', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await world(db);
      const W = await player(db, { group: 'grp-a' });
      const P = await player(db, { group: 'grp-a' });
      const P2 = await player(db, { group: 'grp-a' });
      const P3 = await player(db, { group: 'grp-a' });
      const P6 = await player(db, { group: 'grp-a' });
      await db.update(tables).set({ status: 'in_play' }).where(eq(tables.id, 't2'));
      await addMatch(db, { a: P2, b: P6, status: 'in_play', tableId: 't2' });
      const head = await addMatch(db, { a: W, b: P, status: 'called', tableId: 't1', queuePosition: 1 });
      const next = await addMatch(db, { a: P2, b: P3, tableId: 't1', queuePosition: 2 });
      await withdrawPlayer(db, W, ADMIN);
      expect((await row(db, head)).status).toBe('walkover');
      expect((await row(db, next)).status).toBe('scheduled');
    } finally {
      await cleanup();
    }
  });

  it('DIV-009 AC2: a table out of service is neither freed nor called, and a match with no table is walked over alone', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await world(db);
      const W = await player(db, { group: 'grp-a' });
      const P = await player(db, { group: 'grp-a' });
      await db.update(tables).set({ status: 'out_of_service' }).where(eq(tables.id, 't1'));
      const head = await addMatch(db, { a: W, b: P, status: 'called', tableId: 't1', queuePosition: 1 });
      const noTable = await addMatch(db, { a: P, b: W, tableId: null });
      const res = await withdrawPlayer(db, W, ADMIN);
      expect(res?.walkovers).toBe(2);
      expect((await row(db, head)).status).toBe('walkover');
      expect((await row(db, noTable)).status).toBe('walkover');
      expect((await row(db, noTable)).tableId).toBeNull();
      expect((await tableRow(db, 't1')).status).toBe('out_of_service');
    } finally {
      await cleanup();
    }
  });

  it('DIV-009 AC2: an opponent withdrawn earlier: their match is walked over once, the second withdrawal counts only the rest', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await world(db);
      const A = await player(db, { group: 'grp-a' });
      const B = await player(db, { group: 'grp-a' });
      const C = await player(db, { group: 'grp-a' });
      const ab = await addMatch(db, { a: A, b: B, tableId: null });
      await addMatch(db, { a: A, b: C, tableId: null });
      await addMatch(db, { a: B, b: C, tableId: null });
      expect((await withdrawPlayer(db, A, ADMIN))!.walkovers).toBe(2);
      const second = await withdrawPlayer(db, B, ADMIN);
      expect(second!.walkovers).toBe(1);
      expect((await row(db, ab)).winnerId).toBe(B);
    } finally {
      await cleanup();
    }
  });

  it('DIV-009 AC1: before the lock the player leaves his group and division, and no match is written', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await world(db);
      const W = await player(db, { divisionId: 'div-b', group: 'grp-b' });
      const res = await withdrawPlayer(db, W, ADMIN);
      expect(res!.walkovers).toBe(0);
      const [p] = await db.select().from(players).where(eq(players.id, W));
      expect(p.divisionId).toBeNull();
      expect(p.status).toBe('withdrawn');
      expect(await db.select().from(groupMemberships).where(eq(groupMemberships.playerId, W))).toHaveLength(0);
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC2: a second withdrawal changes nothing: one player.withdraw entry, no walkover', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await world(db);
      const W = await player(db, { group: 'grp-a' });
      const P = await player(db, { group: 'grp-a' });
      await addMatch(db, { a: W, b: P, tableId: null });
      expect((await withdrawPlayer(db, W, ADMIN))!.walkovers).toBe(1);
      const again = await withdrawPlayer(db, W, ADMIN);
      expect(again!.walkovers).toBe(0);
      expect((await auditsOf(db, 'player.withdraw')).filter((a) => a.playerId === W)).toHaveLength(1);
      expect((await auditsOf(db, 'match.walkover'))).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC4: a failure in the middle rolls back the whole withdrawal: status, walkovers, tables, queue and audit', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await world(db);
      const W = await player(db, { group: 'grp-a' });
      const P = await player(db, { group: 'grp-a' });
      const P2 = await player(db, { group: 'grp-a' });
      const P3 = await player(db, { group: 'grp-a' });
      const head = await addMatch(db, { a: W, b: P, status: 'called', tableId: 't1', queuePosition: 1 });
      const next = await addMatch(db, { a: P2, b: P3, tableId: 't1', queuePosition: 2 });
      await addMatch(db, { a: W, b: P3, tableId: 't2', queuePosition: 1 });
      await db.execute(sql.raw(`CREATE OR REPLACE FUNCTION fail_withdraw_audit() RETURNS trigger AS $$ BEGIN IF NEW.what = 'match.walkover' THEN RAISE EXCEPTION 'test failure'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql;`));
      await db.execute(sql.raw(`CREATE TRIGGER fail_withdraw_audit BEFORE INSERT ON audit_entries FOR EACH ROW EXECUTE FUNCTION fail_withdraw_audit();`));
      try {
        await expect(withdrawPlayer(db, W, ADMIN)).rejects.toThrow();
      } finally {
        await db.execute(sql.raw(`DROP TRIGGER IF EXISTS fail_withdraw_audit ON audit_entries;`));
      }
      const [p] = await db.select().from(players).where(eq(players.id, W));
      expect(p.status).toBe('active');
      expect((await row(db, head)).status).toBe('called');
      expect((await row(db, head)).version).toBe(1);
      expect((await row(db, next)).status).toBe('scheduled');
      expect((await tableRow(db, 't1')).status).toBe('free');
      expect(await auditsOf(db, 'player.withdraw')).toHaveLength(0);
      expect(await auditsOf(db, 'match.call')).toHaveLength(0);
    } finally {
      await cleanup();
    }
  });

  it('DIV-009 AC2: thirty matches in one withdrawal are written in one transaction, and quickly', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await world(db);
      const W = await player(db, { group: 'grp-a' });
      for (let i = 0; i < 30; i++) {
        const opp = await player(db, { group: 'grp-a' });
        await addMatch(db, { a: W, b: opp, tableId: i % 2 === 0 ? 't1' : 't2', queuePosition: Math.floor(i / 2) + 1 });
      }
      const started = Date.now();
      const res = await withdrawPlayer(db, W, ADMIN);
      const elapsed = Date.now() - started;
      expect(res!.walkovers).toBe(30);
      expect(elapsed).toBeLessThan(10_000);
      expect(await db.select().from(matches).where(and(eq(matches.status, 'walkover')))).toHaveLength(30);
    } finally {
      await cleanup();
    }
  });

  it('DIV-009 AC2 / DSH-004: the public standings show the walkovers as wins and losses after the withdrawal', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await world(db);
      const W = await player(db, { group: 'grp-a' });
      const P = await player(db, { group: 'grp-a' });
      const Q = await player(db, { group: 'grp-a' });
      await addMatch(db, { a: W, b: P, tableId: null });
      await addMatch(db, { a: Q, b: W, tableId: null });
      const app = createApp({ db });
      const standings = async () => {
        const res = await app.request('/api/public/standings');
        const body = (await res.json()) as { divisions: Array<{ id: string; groups: Array<{ standings: Array<{ playerId: string; won: number; lost: number; played: number }> }> }> };
        return body.divisions.find((d) => d.id === 'div-a')!.groups[0].standings;
      };
      const before = (await standings()).find((r) => r.playerId === W)!;
      expect(before.played).toBe(0);
      await withdrawPlayer(db, W, ADMIN);
      const after = await standings();
      const w = after.find((r) => r.playerId === W)!;
      expect(w.played).toBe(2);
      expect(w.lost).toBe(2);
      expect(after.find((r) => r.playerId === P)!.won).toBe(1);
      expect(after.find((r) => r.playerId === Q)!.won).toBe(1);
    } finally {
      await cleanup();
    }
  });
});

describe('DIV-009 AC2: the withdrawn player is never called, and never moved', () => {
  it('DIV-009 AC2 / TAB-003 AC2: a queued match of the withdrawn player is walked over without being called first, so he gets no match.call entry', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await world(db);
      const W = await player(db, { group: 'grp-a' });
      const P = await player(db, { group: 'grp-a' });
      const P2 = await player(db, { group: 'grp-a' });
      const P3 = await player(db, { group: 'grp-a' });
      const P4 = await player(db, { group: 'grp-a' });
      // ids fix the order of the walkover loop: the head first, the own queued match after it
      const head = await addMatch(db, { id: '00000000-0000-4000-8000-0000000000aa', a: W, b: P, status: 'called', tableId: 't1', queuePosition: 1 });
      const ownQueued = await addMatch(db, { id: 'ffffffff-0000-4000-8000-0000000000bb', a: P4, b: W, tableId: 't1', queuePosition: 2 });
      const next = await addMatch(db, { a: P2, b: P3, tableId: 't1', queuePosition: 3 });
      const before = (await row(db, ownQueued)).version;
      await withdrawPlayer(db, W, ADMIN);
      expect((await row(db, head)).status).toBe('walkover');
      expect((await row(db, ownQueued)).status).toBe('walkover');
      expect((await row(db, ownQueued)).version).toBe(before + 1);
      const calls = await auditsOf(db, 'match.call');
      expect(calls.filter((a) => a.matchId === ownQueued)).toHaveLength(0);
      expect(calls.filter((a) => a.matchId === next)).toHaveLength(1);
      expect((await row(db, next)).status).toBe('called');
    } finally {
      await cleanup();
    }
  });

  it('DIV-009 AC2: a withdrawn player is not moved to another division: the move is refused with INVALID_STATE and nothing changes', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await world(db);
      const W = await player(db, { divisionId: 'div-b', group: 'grp-b' });
      await withdrawPlayer(db, W, ADMIN);
      const { divisionsService } = await import('../../divisions/service.js');
      const err = await divisionsService.movePlayersDivision(db, { playerId: W, targetDivisionId: 'div-b' }, ADMIN).then(
        () => null,
        (e: unknown) => e as { status: number; code: string },
      );
      expect(err).toMatchObject({ status: 409, code: 'INVALID_STATE' });
      const [p] = await db.select().from(players).where(eq(players.id, W));
      expect(p.status).toBe('withdrawn');
      expect(p.divisionId).toBeNull();
    } finally {
      await cleanup();
    }
  });
});
