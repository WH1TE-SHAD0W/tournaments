import { theTournamentId } from '../../../lib/test-tournament.js';
import { describe, it, expect } from 'vitest';
import pkg from 'pg';
import { eq } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { addClassicDivisions } from '../../../lib/classic-divisions.test-util.js';
import { createApp } from '../../../app.js';
import { createAuth } from '../../auth/auth.js';
import { user } from '../../auth/schema.js';
import { getOrCreateTournament } from '../../tournament/service.js';
import { divisions } from '../../divisions/schema.js';
import { groups, groupMemberships } from '../../divisions/group-schema.js';
import { matches, games } from '../../scoring/schema.js';
import { createIdempotencyService, openStoredReply } from '../../idempotency/service.js';
import { tables } from '../../tables/schema.js';
import { auditEntries } from '../../audit/schema.js';
import { idempotencyRequests } from '../../idempotency/schema.js';
import { players } from '../schema.js';
import { addPlayerByHand, hashPersonalToken } from '../service.js';
import { mergePlayers } from '../merge.js';

type TestDb = Awaited<ReturnType<typeof createTestDatabase>>['db'];

async function fixture(db: TestDb) {
  await addClassicDivisions(db, (await getOrCreateTournament(db)).id);
  const [division] = await db.select().from(divisions).limit(1);
  const [other] = await db.select().from(divisions).offset(1).limit(1);
  await db.insert(tables).values({ id: 't1', tournamentId: theTournamentId, label: '1' });
  const mk = async (name: string, age = 30) => (await addPlayerByHand(db, { name, age, sex: 'M' }));
  return { division, other, mk };
}

async function addGroup(db: TestDb, divisionId: string, id: string, members: string[], locked = false) {
  await db.insert(groups).values({ id, divisionId, name: id, locked });
  for (const [i, playerId] of members.entries()) {
    await db.insert(groupMemberships).values({ id: `${id}-m${i}`, groupId: id, playerId, position: i + 1 });
  }
}

async function addMatch(db: TestDb, values: Partial<typeof matches.$inferInsert> & { id: string; divisionId: string; playerAId: string; playerBId: string }) {
  await db.insert(matches).values({ stage: 'group', round: 1, status: 'scheduled', ...values });
}

describe('REG-004 AC2: merging two duplicate players', () => {
  it('REG-004 AC2: pool duplicates merge: the kept record is unchanged, the other is deleted with its link, one audit entry, flag recomputed', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { mk } = await fixture(db);
      const keep = await mk('Ján Novák');
      const dup = await mk('jan novak');
      expect(dup.player.isDuplicate).toBe(true);
      await db.update(players).set({ isDuplicate: true }).where(eq(players.id, keep.player.id));
      const before = (await db.select().from(auditEntries)).length;

      const result = await mergePlayers(db, keep.player.id, dup.player.id);
      expect(result).toEqual({ keptId: keep.player.id, movedMatches: 0, movedMembership: false });

      const rows = await db.select().from(players);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ id: keep.player.id, name: 'Ján Novák', isDuplicate: false });
      // the removed personal link no longer resolves; the kept one still does
      expect(rows.some((p) => p.personalTokenHash === hashPersonalToken(dup.personalToken))).toBe(false);
      expect(rows.some((p) => p.personalTokenHash === hashPersonalToken(keep.personalToken))).toBe(true);

      const audits = (await db.select().from(auditEntries)).slice(before);
      expect(audits).toHaveLength(1);
      expect(audits[0]).toMatchObject({ what: 'player.merge', playerId: keep.player.id });
      expect(JSON.stringify(audits[0])).not.toMatch(/Nov|jan/i);
    } finally {
      await cleanup();
    }
  });

  it('REG-004 AC2: the removed player\'s group place and matches move to the kept player in an open group; versions rise; live events go out', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { division, mk } = await fixture(db);
      const a = await mk('Peter Malý', 31);
      const r = await mk('Eva Kráľová', 28); // the duplicate in the group
      const c = await mk('Lucia Szabová', 29);
      const k = await mk('eva kralova', 28); // kept, in the pool
      await addGroup(db, division.id, 'g1', [a.player.id, r.player.id, c.player.id]);
      await addMatch(db, { id: 'm1', divisionId: division.id, groupId: 'g1', round: 1, playerAId: a.player.id, playerBId: r.player.id, tableId: 't1', queuePosition: 1 });
      await addMatch(db, { id: 'm2', divisionId: division.id, groupId: 'g1', round: 2, playerAId: r.player.id, playerBId: c.player.id, status: 'completed', winnerId: r.player.id });
      await addMatch(db, { id: 'm3', divisionId: division.id, groupId: 'g1', round: 3, playerAId: a.player.id, playerBId: c.player.id });
      const seqBefore = (await db.select().from(tables).where(eq(tables.id, 't1')))[0].eventSeq;
      const versions = Object.fromEntries((await db.select().from(matches)).map((m) => [m.id, m.version]));

      const result = await mergePlayers(db, k.player.id, r.player.id);
      expect(result).toMatchObject({ movedMatches: 2, movedMembership: true });

      const ms = Object.fromEntries((await db.select().from(matches)).map((m) => [m.id, m]));
      expect(ms.m1).toMatchObject({ playerAId: a.player.id, playerBId: k.player.id, tableId: 't1', queuePosition: 1 });
      expect(ms.m2).toMatchObject({ playerAId: k.player.id, playerBId: c.player.id, winnerId: k.player.id, status: 'completed' });
      expect(ms.m3.version).toBe(versions.m3); // untouched
      expect(ms.m1.version).toBe(versions.m1 + 1);
      expect(ms.m2.version).toBe(versions.m2 + 1);
      const members = (await db.select().from(groupMemberships).where(eq(groupMemberships.groupId, 'g1'))).map((m) => m.playerId).sort();
      expect(members).toEqual([a.player.id, k.player.id, c.player.id].sort());
      const [kept] = await db.select().from(players).where(eq(players.id, k.player.id));
      expect(kept.divisionId).toBe(division.id);
      expect(await db.select().from(players).where(eq(players.id, r.player.id))).toHaveLength(0);
      // match refresh + queue refresh on the table, standings refresh on every table: at least 3 events
      const seqAfter = (await db.select().from(tables).where(eq(tables.id, 't1')))[0].eventSeq;
      expect(seqAfter - seqBefore).toBeGreaterThanOrEqual(3);
    } finally {
      await cleanup();
    }
  });

  it('REG-004 AC2: nothing moves and a reason with the match ids is returned for: a match in play, both in groups, other divisions, an inactive kept player, a clash', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { division, other, mk } = await fixture(db);
      const refuse = async (keepId: string, removeId: string) => {
        const res = await mergePlayers(db, keepId, removeId).then(() => null, (e: unknown) => e as { code: string; reason: string; matchIds: string[] });
        expect(res).not.toBeNull();
        return res!;
      };

      // match in play
      const a = await mk('Peter Malý', 31);
      const b = await mk('Eva Kráľová', 28);
      const k1 = await mk('eva kralova', 28);
      await addMatch(db, { id: 'live1', divisionId: division.id, playerAId: a.player.id, playerBId: b.player.id, status: 'in_play' });
      expect(await refuse(k1.player.id, b.player.id)).toMatchObject({ code: 'MATCH_ALREADY_LIVE', reason: 'PLAYER_IN_PLAY', matchIds: ['live1'] });
      await db.update(matches).set({ status: 'scheduled', lockDeviceId: 'device-not-real', lockExpiry: new Date(Date.now() + 60_000) }).where(eq(matches.id, 'live1'));
      expect(await refuse(k1.player.id, b.player.id)).toMatchObject({ reason: 'PLAYER_IN_PLAY' });
      await db.update(matches).set({ lockDeviceId: null, lockExpiry: null }).where(eq(matches.id, 'live1'));

      // both in groups (same group): the fixture between them is named
      const c = await mk('Lucia Szabová', 29);
      const d1 = await mk('Martin Tóth', 40);
      const d2 = await mk('martin toth', 40);
      await addGroup(db, division.id, 'g2', [c.player.id, d1.player.id, d2.player.id]);
      await addMatch(db, { id: 'between', divisionId: division.id, groupId: 'g2', playerAId: d1.player.id, playerBId: d2.player.id });
      expect(await refuse(d1.player.id, d2.player.id)).toMatchObject({ code: 'CONFLICT', reason: 'BOTH_IN_GROUPS', matchIds: ['between'] });

      // different divisions
      const e1 = await mk('Zuzana Balážová', 22);
      const e2 = await mk('zuzana balazova', 22);
      await db.update(players).set({ divisionId: other.id }).where(eq(players.id, e1.player.id));
      await db.update(players).set({ divisionId: division.id }).where(eq(players.id, e2.player.id));
      await addMatch(db, { id: 'e2m', divisionId: division.id, playerAId: e2.player.id, playerBId: a.player.id, round: 4 });
      expect(await refuse(e1.player.id, e2.player.id)).toMatchObject({ reason: 'DIVISIONS_DIFFER', matchIds: ['e2m'] });

      // kept player not active
      const f1 = await mk('Katarína Molnárová', 33);
      const f2 = await mk('katarina molnarova', 33);
      await db.update(players).set({ status: 'withdrawn' }).where(eq(players.id, f1.player.id));
      await addMatch(db, { id: 'f2m', divisionId: division.id, playerAId: f2.player.id, playerBId: a.player.id, round: 5 });
      expect(await refuse(f1.player.id, f2.player.id)).toMatchObject({ reason: 'KEPT_PLAYER_NOT_ACTIVE' });

      // a clash: both met the same opponent (twice), and a round clash
      const g1 = await mk('Jozef Horváth', 50);
      const g2 = await mk('jozef horvath', 50);
      const opp = await mk('Ján Varga', 51);
      await addMatch(db, { id: 'p1', divisionId: division.id, stage: 'playoff', round: 1, playerAId: g1.player.id, playerBId: opp.player.id });
      await addMatch(db, { id: 'p2', divisionId: division.id, stage: 'playoff', round: 2, playerAId: g2.player.id, playerBId: opp.player.id });
      expect(await refuse(g1.player.id, g2.player.id)).toMatchObject({ code: 'CONFLICT', reason: 'MATCH_CONFLICT', matchIds: ['p1', 'p2'] });

      // a locked group: the group player can only be withdrawn (DIV-009)
      const h1 = await mk('Milan Kučera', 44);
      const h2 = await mk('milan kucera', 44);
      const h3 = await mk('Mária Kováčová', 45);
      const h4 = await mk('Peter Novák', 46);
      await addGroup(db, division.id, 'g3', [h1.player.id, h3.player.id, h4.player.id], true);
      expect(await refuse(h2.player.id, h1.player.id)).toMatchObject({ code: 'CONFLICT', reason: 'GROUP_LOCKED', matchIds: [] });

      // a final placing: the division is final
      const i1 = await mk('Peter Hudák', 41);
      const i2 = await mk('peter hudak', 41);
      await db.update(players).set({ finalPlacing: 2 }).where(eq(players.id, i1.player.id));
      expect(await refuse(i2.player.id, i1.player.id)).toMatchObject({ code: 'CONFLICT', reason: 'FINAL_PLACING_SET' });

      // nothing was changed by any refusal
      expect(await db.select().from(players)).toHaveLength(13 + 6);
      expect((await db.select().from(auditEntries)).filter((x) => x.what === 'player.merge')).toHaveLength(0);
      const [still] = await db.select().from(matches).where(eq(matches.id, 'p2'));
      expect(still.playerAId).toBe(g2.player.id);
      expect((await db.select().from(groupMemberships).where(eq(groupMemberships.groupId, 'g3'))).map((m) => m.playerId).sort()).toEqual([h1.player.id, h3.player.id, h4.player.id].sort());
    } finally {
      await cleanup();
    }
  });

  it('REG-004 AC2: the merge waits for the registration lock first (held from a second connection)', async () => {
    const { db, connectionString, cleanup } = await createTestDatabase();
    try {
      const { mk } = await fixture(db);
      const keep = await mk('Ján Novák');
      const dup = await mk('jan novak');
      const holder = new pkg.Client({ connectionString });
      await holder.connect();
      const pendings: Promise<unknown>[] = [];
      try {
        await holder.query('BEGIN');
        await holder.query("select pg_advisory_xact_lock(hashtext('players.duplicate-check'))");
        let done = false;
        const pending = mergePlayers(db, keep.player.id, dup.player.id).then((r) => {
          done = true;
          return r;
        });
        pendings.push(pending);
        for (let i = 0; i < 100; i++) {
          const res = await db.execute(`select l.pid from pg_locks l join pg_stat_activity a on a.pid = l.pid where l.locktype = 'advisory' and not l.granted and a.datname = current_database()` as never);
          if ((res as unknown as { rows: unknown[] }).rows.length > 0) break;
          await new Promise((r) => setTimeout(r, 50));
        }
        expect(done).toBe(false);
        expect(await db.select().from(players)).toHaveLength(2);
        await holder.query('COMMIT');
        expect((await pending).keptId).toBe(keep.player.id);
      } finally {
        await holder.query('ROLLBACK').catch(() => undefined);
        await holder.end().catch(() => undefined);
        await Promise.allSettled(pendings);
      }
    } finally {
      await cleanup();
    }
  });

  it('REG-004 AC2: sets stay with their moved match; a kept record without an age is refused as not a possible duplicate', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { division, mk } = await fixture(db);
      const a = await mk('Peter Malý', 31);
      const r = await mk('Eva Kráľová', 28);
      const k = await mk('eva kralova', 28);
      await addGroup(db, division.id, 'g1', [a.player.id, r.player.id]);
      await addMatch(db, { id: 'm1', divisionId: division.id, groupId: 'g1', playerAId: a.player.id, playerBId: r.player.id, status: 'completed', winnerId: a.player.id });
      await db.insert(games).values([
        { id: 'gm1-1', matchId: 'm1', index: 1, pointsA: 11, pointsB: 7 },
        { id: 'gm1-2', matchId: 'm1', index: 2, pointsA: 11, pointsB: 9 },
      ]);
      await mergePlayers(db, k.player.id, r.player.id);

      const sets = await db.select().from(games).where(eq(games.matchId, 'm1'));
      expect(sets.map((g) => [g.index, g.pointsA, g.pointsB]).sort()).toEqual([[1, 11, 7], [2, 11, 9]]);
      const [m1] = await db.select().from(matches).where(eq(matches.id, 'm1'));
      expect(m1).toMatchObject({ playerBId: k.player.id, winnerId: a.player.id, status: 'completed' });
      const [kept] = await db.select().from(players).where(eq(players.id, k.player.id));
      expect(kept).toMatchObject({ isDuplicate: false });

      const x = await mk('Lucia Szabová', 29);
      const y = await mk('lucia szabova', 29);
      await db.update(players).set({ age: null }).where(eq(players.id, x.player.id));
      expect(await mergePlayers(db, x.player.id, y.player.id).then(() => null, (e: unknown) => e)).toMatchObject({ code: 'CONFLICT', reason: 'NOT_A_DUPLICATE' });
      expect(await db.select().from(players).where(eq(players.id, y.player.id))).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });

  it('REG-004 AC2 & PRV-004 AC1: the removed player\'s audit copies and encrypted stored replies are cleared; others stay', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { mk } = await fixture(db);
      const keep = await mk('Ján Novák');
      const dup = await mk('jan novak');
      const service = createIdempotencyService(db);
      await service.checkAndStore('req-has-dup', 'POST /api/x', async () => ({ status: 201, body: { player: { id: dup.player.id, name: 'jan novak' } } }));
      await service.checkAndStore('req-no-dup', 'POST /api/x', async () => ({ status: 201, body: { player: { id: keep.player.id, name: 'Ján Novák' } } }));
      const [encrypted] = await db.select().from(idempotencyRequests).where(eq(idempotencyRequests.requestId, 'req-has-dup'));
      expect(encrypted.responseBody.startsWith('enc1.')).toBe(true);
      expect(encrypted.responseBody).not.toContain(dup.player.id);
      const dupAudits = await db.select().from(auditEntries).where(eq(auditEntries.playerId, dup.player.id));
      expect(JSON.stringify(dupAudits)).toMatch(/jan novak/i); // present before the merge

      await mergePlayers(db, keep.player.id, dup.player.id);

      expect(await db.select().from(auditEntries).where(eq(auditEntries.playerId, dup.player.id))).toHaveLength(0);
      const all = JSON.stringify(await db.select().from(auditEntries));
      expect(all).not.toMatch(/jan novak/i);
      const [cleared] = await db.select().from(idempotencyRequests).where(eq(idempotencyRequests.requestId, 'req-has-dup'));
      expect(await openStoredReply(db, cleared, 'POST /api/x')).toMatchObject({ kind: 'reply', status: 201, body: { cleared: true } });
      const [untouched] = await db.select().from(idempotencyRequests).where(eq(idempotencyRequests.requestId, 'req-no-dup'));
      expect(await openStoredReply(db, untouched, 'POST /api/x')).toMatchObject({ kind: 'reply', body: { player: { id: keep.player.id } } });
    } finally {
      await cleanup();
    }
  });

  it('REG-004 AC2: the kept record stays flagged while another record still matches it; a tie draw that names the removed player is dropped; an audit entry about a match keeps its content with the kept id', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { division, mk } = await fixture(db);
      const keep = await mk('Ján Novák', 30);
      const removed = await mk('jan novak', 30);
      const other = await mk('Ján Novák', 30); // flagged for the same name and age; still matches the kept one
      expect(other.player.isDuplicate).toBe(true);
      await db.update(divisions).set({ tieDraw: { playerIds: [removed.player.id, keep.player.id] } }).where(eq(divisions.id, division.id));
      await db.insert(auditEntries).values({ who: 'admin@tournaments.sk', what: 'score_change', before: { winnerId: removed.player.id }, after: { winnerId: keep.player.id }, playerId: null });

      await mergePlayers(db, keep.player.id, removed.player.id);

      const [k] = await db.select().from(players).where(eq(players.id, keep.player.id));
      expect(k.isDuplicate).toBe(true);
      const [o] = await db.select().from(players).where(eq(players.id, other.player.id));
      expect(o.isDuplicate).toBe(true);
      const [d] = await db.select().from(divisions).where(eq(divisions.id, division.id));
      expect(d.tieDraw).toBeNull();
      const [score] = await db.select().from(auditEntries).where(eq(auditEntries.what, 'score_change'));
      expect(score.before).toEqual({ winnerId: keep.player.id });
      expect(score.after).toEqual({ winnerId: keep.player.id });
      expect(JSON.stringify(await db.select().from(auditEntries))).not.toContain(removed.player.id);
    } finally {
      await cleanup();
    }
  });

  it('REG-004 AC2 & ADM-005: an audit entry about others (a split) keeps its content: his id becomes the kept id; only the entries about him are marked', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { division, mk } = await fixture(db);
      const keep = await mk('Ján Novák', 30);
      const removed = await mk('jan novak', 30);
      const other = await mk('Peter Malý', 31);
      await db.insert(auditEntries).values({
        who: 'admin@tournaments.sk',
        what: 'division.accept_split',
        after: {
          tournamentId: 'current',
          assignedCount: 2,
          manualCount: 0,
          skippedManualCount: 0,
          assignments: [
            { playerId: removed.player.id, divisionId: division.id, manual: false },
            { playerId: other.player.id, divisionId: division.id, manual: false },
          ],
        },
      });

      await mergePlayers(db, keep.player.id, removed.player.id);

      const [split] = await db.select().from(auditEntries).where(eq(auditEntries.what, 'division.accept_split'));
      expect(split.after).toEqual({
        tournamentId: 'current',
        assignedCount: 2,
        manualCount: 0,
        skippedManualCount: 0,
        assignments: [
          { playerId: keep.player.id, divisionId: division.id, manual: false },
          { playerId: other.player.id, divisionId: division.id, manual: false },
        ],
      });
      expect(split.before).toBeNull();
      // his own entries (the add) are marked and point at the kept record; nothing keeps his name
      const own = await db.select().from(auditEntries).where(eq(auditEntries.playerId, keep.player.id));
      expect(JSON.stringify(own)).not.toMatch(/jan novak/i);
      expect(JSON.stringify(await db.select().from(auditEntries))).not.toContain(removed.player.id);
    } finally {
      await cleanup();
    }
  });

  it('REG-004 AC2: a removed player with a final placing is refused, and a kept player with one merges (the placing stays)', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { mk } = await fixture(db);
      const x = await mk('Peter Hudák', 41);
      const xDup = await mk('peter hudak', 41);
      const y = await mk('Peter Hudák', 41);
      const yDup = await mk('peter hudak', 41);
      await db.update(players).set({ finalPlacing: 2 }).where(eq(players.id, x.player.id));
      await db.update(players).set({ finalPlacing: 2 }).where(eq(players.id, y.player.id));
      expect(await mergePlayers(db, xDup.player.id, x.player.id).then(() => null, (e: unknown) => e)).toMatchObject({ code: 'CONFLICT', reason: 'FINAL_PLACING_SET' });
      await mergePlayers(db, y.player.id, yDup.player.id);
      const [kept] = await db.select().from(players).where(eq(players.id, y.player.id));
      expect(kept.finalPlacing).toBe(2);
    } finally {
      await cleanup();
    }
  });

  it('REG-004 AC2: a merge that would drop an active record out of the event is refused; two inactive records with nothing at stake merge', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { mk } = await fixture(db);
      const waiting = await mk('Katarína Molnárová', 33);
      const active = await mk('katarina molnarova', 33);
      await db.update(players).set({ status: 'waitlist' }).where(eq(players.id, waiting.player.id));
      expect(await mergePlayers(db, waiting.player.id, active.player.id).then(() => null, (e: unknown) => e)).toMatchObject({ code: 'CONFLICT', reason: 'KEPT_PLAYER_NOT_ACTIVE' });
      expect(await db.select().from(players)).toHaveLength(2);

      const w1 = await mk('Zuzana Balážová', 22);
      const w2 = await mk('zuzana balazova', 22);
      await db.update(players).set({ status: 'withdrawn' }).where(eq(players.id, w1.player.id));
      await db.update(players).set({ status: 'withdrawn' }).where(eq(players.id, w2.player.id));
      await mergePlayers(db, w1.player.id, w2.player.id);
      expect(await db.select().from(players).where(eq(players.id, w2.player.id))).toHaveLength(0);
    } finally {
      await cleanup();
    }
  });

  it('REG-004 AC2: a locked group keeps its members: a pool duplicate merges into a kept player of a locked group with matches; the group and its matches stay unchanged', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { division, mk } = await fixture(db);
      const a = await mk('Peter Malý', 31);
      const c = await mk('Lucia Szabová', 29);
      const k = await mk('Eva Kráľová', 28);
      const dup = await mk('eva kralova', 28); // in the pool
      await addGroup(db, division.id, 'g5', [k.player.id, a.player.id, c.player.id], true);
      await addMatch(db, { id: 'm5', divisionId: division.id, groupId: 'g5', round: 1, playerAId: k.player.id, playerBId: a.player.id });
      const before = (await db.select().from(matches).where(eq(matches.id, 'm5')))[0];

      const result = await mergePlayers(db, k.player.id, dup.player.id);
      expect(result).toEqual({ keptId: k.player.id, movedMatches: 0, movedMembership: false });
      const members = (await db.select().from(groupMemberships).where(eq(groupMemberships.groupId, 'g5'))).map((m) => m.playerId).sort();
      expect(members).toEqual([k.player.id, a.player.id, c.player.id].sort());
      expect(await db.select().from(matches).where(eq(matches.id, 'm5'))).toEqual([before]);
      expect(await db.select().from(players).where(eq(players.id, dup.player.id))).toHaveLength(0);
    } finally {
      await cleanup();
    }
  });

  it('REG-004 AC2: different divisions merge when the removed player has no place or matches; the kept player keeps its division', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { division, other, mk } = await fixture(db);
      const j1 = await mk('Ivana Lacková', 27);
      const j2 = await mk('ivana lackova', 27);
      await db.update(players).set({ divisionId: division.id }).where(eq(players.id, j1.player.id));
      await db.update(players).set({ divisionId: other.id }).where(eq(players.id, j2.player.id));
      await mergePlayers(db, j1.player.id, j2.player.id);
      const [kept] = await db.select().from(players).where(eq(players.id, j1.player.id));
      expect(kept.divisionId).toBe(division.id);
      expect(await db.select().from(players).where(eq(players.id, j2.player.id))).toHaveLength(0);
    } finally {
      await cleanup();
    }
  });

  it('REG-004 AC2 & ADM-005: entries that do not hold the removed id are unchanged, whatever their names, values, keys or quotes; the merge succeeds', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { mk } = await fixture(db);
      const keep = await mk('Ján Novák', 30);
      const removed = await mk('jan novak', 30);
      const third = await mk('jan novak', 45); // the same name, another person
      const quoted = await mk('Mária "Kováčová"', 50);
      const who = 'admin@tournaments.sk';
      await db.insert(auditEntries).values([
        { who, what: 'player.add_admin', playerId: third.player.id, after: { name: 'jan novak', age: 45, sex: 'M' } },
        { who, what: 'division.create', after: { id: 'M', name: 'jan novak', sexRule: 'male' } },
        { who, what: 'division.create', after: { name: 'M', sex: 'M' } },
        { who, what: 'settings.change', after: { name: 'name', value: 'name' } },
        { who, what: 'player.add_admin', playerId: quoted.player.id, after: { name: 'Mária "Kováčová"', note: 'say "hi"' } },
      ]);
      const removedId = removed.player.id;
      const snapshot = await db.select({ id: auditEntries.id, playerId: auditEntries.playerId, before: auditEntries.before, after: auditEntries.after }).from(auditEntries);

      expect(await mergePlayers(db, keep.player.id, removedId)).toEqual({ keptId: keep.player.id, movedMatches: 0, movedMembership: false });

      const now = new Map((await db.select().from(auditEntries)).map((r) => [r.id, r]));
      let checked = 0;
      for (const s of snapshot) {
        if (JSON.stringify([s.before, s.after]).includes(removedId) || s.playerId === removedId) continue;
        const r = now.get(s.id);
        expect(r).toMatchObject({ playerId: s.playerId, before: s.before, after: s.after });
        checked += 1;
      }
      expect(checked).toBeGreaterThanOrEqual(5);
      expect(JSON.stringify(await db.select().from(auditEntries))).not.toContain(removedId);
    } finally {
      await cleanup();
    }
  });

  it('REG-004 AC2 & PLT-001: POST /api/admin/players/merge needs an admin, validates ids, 404 for unknown, merges once per request id with a reply that holds ids and counts only', async () => {
    const oldDbUrl = process.env.DATABASE_URL;
    const { db, connectionString, cleanup } = await createTestDatabase();
    try {
      process.env.DATABASE_URL = connectionString;
      const { mk } = await fixture(db);
      const auth = createAuth(db);
      await auth.api.signUpEmail({ body: { email: 'admin@example.test', password: 'Password123!', name: 'Admin User' }, asResponse: false });
      await db.update(user).set({ role: 'platform_admin', emailVerified: true }).where(eq(user.email, 'admin@example.test'));
      const signIn = await auth.api.signInEmail({ body: { email: 'admin@example.test', password: 'Password123!' }, asResponse: true });
      const cookie = signIn.headers.get('set-cookie') || '';
      expect(cookie).not.toBe('');
      const app = createApp({ db });
      const keep = await mk('Ján Novák');
      const dup = await mk('jan novak');
      const post = (id: string, body: unknown, withCookie = true) =>
        app.request('/api/admin/players/merge', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Request-Id': id, ...(withCookie ? { Cookie: cookie } : {}) },
          body: JSON.stringify(body),
        });

      expect((await post('req-m0', { keepId: keep.player.id, removeId: dup.player.id }, false)).status).toBe(401);
      expect((await post('req-m1', { keepId: 'not-a-uuid', removeId: dup.player.id })).status).toBe(400);
      expect((await post('req-m2', { keepId: keep.player.id, removeId: keep.player.id })).status).toBe(400);
      expect((await post('req-m3', { keepId: keep.player.id, removeId: '00000000-0000-0000-0000-000000000000' })).status).toBe(404);

      const ok = await post('req-m4', { keepId: keep.player.id, removeId: dup.player.id });
      expect(ok.status).toBe(200);
      const text = await ok.text();
      expect(text).not.toMatch(/Nov|jan/i);
      // the answer carries only what the admin screen needs: no removed id
      expect(Object.keys(JSON.parse(text)).sort()).toEqual(['keptId', 'movedMatches', 'movedMembership']);
      expect(text).not.toContain(dup.player.id);
      const replay = await post('req-m4', { keepId: keep.player.id, removeId: dup.player.id });
      expect(replay.headers.get('X-Idempotent-Replay')).toBe('true');
      expect(await replay.text()).toBe(text);
      expect(await db.select().from(players)).toHaveLength(1);
      const [stored] = await db.select().from(idempotencyRequests).where(eq(idempotencyRequests.requestId, 'req-m4'));
      expect(stored.responseBody.startsWith('enc1.')).toBe(true);
    } finally {
      if (oldDbUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = oldDbUrl;
      await cleanup();
    }
  });
});
