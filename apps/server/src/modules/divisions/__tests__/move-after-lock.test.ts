import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { createTestDatabase } from '../../../lib/test-db.js';
import { registerErrorHandlers, AppError } from '../../../lib/errors.js';
import type { Db } from '../../../lib/db.js';
import { tournaments } from '../../tournament/schema.js';
import { players } from '../../registration/schema.js';
import { tables } from '../../tables/schema.js';
import { auditEntries } from '../../audit/schema.js';
import { matches } from '../../scoring/schema.js';
import { divisions } from '../schema.js';
import { groups, groupMemberships } from '../group-schema.js';
import { createDivisionsService } from '../service.js';
import { createDivisionsRoutes } from '../routes.js';

const NAMES = ['Ján Novák', 'Peter Horváth', 'Martin Kováč', 'Jozef Varga', 'Michal Tóth', 'Tomáš Nagy', 'Lukáš Baláž', 'Marek Szabó', 'Andrej Molnár', 'Filip Lukáč', 'Adam Kollár', 'Samuel Hudák'];

/** Two locked divisions (div-a with `aCount` players, div-b with `bCount`), two tables, queues dealt. */
async function setup(aCount = 8, bCount = 8, groupSize = 4) {
  const { db, cleanup } = await createTestDatabase();
  await db.insert(tournaments).values({ id: 'current', name: 'Slovenský pohár', date: '2026-12-29', venue: 'Bratislava', refereePinHash: 'dummy-hash' });
  await db.insert(tables).values([
    { id: 'tbl-1', tournamentId: 'current', label: 'Stôl 1', status: 'free' },
    { id: 'tbl-2', tournamentId: 'current', label: 'Stôl 2', status: 'free' },
  ]);
  const service = createDivisionsService();
  const ids: Record<string, string[]> = { 'div-a': [], 'div-b': [] };
  for (const [div, count] of [['div-a', aCount], ['div-b', bCount]] as const) {
    await db.insert(divisions).values({ id: div, tournamentId: 'current', name: div, groupSize });
    for (let i = 0; i < count; i++) {
      const id = randomUUID();
      ids[div].push(id);
      await db.insert(players).values({ tournamentId: 'current', id, name: NAMES[i % NAMES.length], age: 25, sex: 'male', divisionId: div, status: 'active', source: 'admin', personalTokenHash: `hash-${id}`, arrivedAt: new Date() });
    }
    await service.runDivisionDraw(db, div, { seed: 1 });
    await service.lockDivisionGroupsAndGenerateFixtures(db, div);
  }
  return { db, cleanup, service, ids };
}

async function groupOf(db: Db, playerId: string) {
  const [m] = await db.select().from(groupMemberships).where(eq(groupMemberships.playerId, playerId));
  return m?.groupId;
}

/** Every group's matches are exactly one per pair of current members (cancelled rows aside), none twice. */
async function expectConsistent(db: Db, divisionId: string) {
  const gs = await db.select().from(groups).where(eq(groups.divisionId, divisionId));
  for (const g of gs) {
    const members = (await db.select().from(groupMemberships).where(eq(groupMemberships.groupId, g.id))).map((m) => m.playerId);
    const rows = (await db.select().from(matches).where(eq(matches.groupId, g.id))).filter((m) => m.status !== 'cancelled');
    const keys = rows.map((m) => [m.playerAId, m.playerBId].sort().join('|'));
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.length).toBe((members.length * (members.length - 1)) / 2);
    for (const m of rows) {
      expect(members).toContain(m.playerAId);
      expect(members).toContain(m.playerBId);
    }
  }
}

async function queues(db: Db) {
  const rows = await db.select().from(matches).where(inArray(matches.status, ['scheduled', 'called', 'in_play']));
  const byTable = new Map<string, number[]>();
  for (const m of rows) if (m.tableId) byTable.set(m.tableId, [...(byTable.get(m.tableId) ?? []), m.queuePosition ?? 0]);
  return byTable;
}

async function failure(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    if (e instanceof AppError) return { status: e.status, code: e.code, field: e.field };
    throw e;
  }
  throw new Error('expected a refusal');
}

describe('DIV-003 AC2 & DIV-008 AC3: moving an unplayed player after the lock', () => {
  it('DIV-003 AC2: moves between groups of a division, regenerates only unplayed fixtures and keeps played rows exactly', async () => {
    const { db, cleanup, service, ids } = await setup();
    try {
      const gs = await db.select().from(groups).where(eq(groups.divisionId, 'div-a'));
      const [g1, g2] = gs;
      const inG1 = (await db.select().from(groupMemberships).where(eq(groupMemberships.groupId, g1.id))).map((m) => m.playerId);
      const inG2 = (await db.select().from(groupMemberships).where(eq(groupMemberships.groupId, g2.id))).map((m) => m.playerId);
      const mover = inG1[0];
      // One finished match in each group, between players who stay.
      const stay1 = (await db.select().from(matches).where(and(eq(matches.groupId, g1.id), ne(matches.playerAId, mover), ne(matches.playerBId, mover))))[0];
      const stay2 = (await db.select().from(matches).where(eq(matches.groupId, g2.id)))[0];
      for (const m of [stay1, stay2]) await db.update(matches).set({ status: 'completed', winnerId: m.playerAId, tableId: null, queuePosition: null }).where(eq(matches.id, m.id));
      const keptBefore = await db.select().from(matches).where(inArray(matches.id, [stay1.id, stay2.id]));

      const res = await service.movePlayer(db, { playerId: mover, targetGroupId: g2.id });
      expect(res.success).toBe(true);
      expect(await groupOf(db, mover)).toBe(g2.id);
      expect((await db.select().from(groupMemberships).where(eq(groupMemberships.groupId, g1.id))).length).toBe(inG1.length - 1);
      expect((await db.select().from(groupMemberships).where(eq(groupMemberships.groupId, g2.id))).length).toBe(inG2.length + 1);
      expect(await db.select().from(matches).where(inArray(matches.id, [stay1.id, stay2.id]))).toEqual(keptBefore);
      await expectConsistent(db, 'div-a');
      await expectConsistent(db, 'div-b');
      // The moved player's matches are in the new group only.
      const mine = await db.select().from(matches).where(and(eq(matches.stage, 'group'), sql`${matches.playerAId} = ${mover} OR ${matches.playerBId} = ${mover}`));
      expect(mine.every((m) => m.groupId === g2.id)).toBe(true);
      expect(ids['div-a']).toContain(mover);
    } finally {
      await cleanup();
    }
  });

  it('DIV-003 AC2: a player with a started or finished match cannot move; a called match does not stop the move', async () => {
    const { db, cleanup, service } = await setup();
    try {
      const [g1, g2] = await db.select().from(groups).where(eq(groups.divisionId, 'div-a'));
      const members = (await db.select().from(groupMemberships).where(eq(groupMemberships.groupId, g1.id))).map((m) => m.playerId);
      for (const status of ['in_play', 'completed', 'walkover', 'retired'] as const) {
        const [m] = await db.select().from(matches).where(and(eq(matches.groupId, g1.id), eq(matches.playerAId, members[0]))).limit(1);
        await db.update(matches).set({ status }).where(eq(matches.id, m.id));
        expect(await failure(service.movePlayer(db, { playerId: members[0], targetGroupId: g2.id }))).toMatchObject({ status: 409, code: 'MATCH_LOCKED' });
        await db.update(matches).set({ status: 'scheduled' }).where(eq(matches.id, m.id));
      }
      const [m] = await db.select().from(matches).where(and(eq(matches.groupId, g1.id), eq(matches.playerAId, members[0]))).limit(1);
      await db.update(matches).set({ status: 'called' }).where(eq(matches.id, m.id));
      expect((await service.movePlayer(db, { playerId: members[0], targetGroupId: g2.id })).success).toBe(true);
      await expectConsistent(db, 'div-a');
    } finally {
      await cleanup();
    }
  });

  it('DIV-003 AC2: moves between divisions with a target group, and to an unlocked division without one', async () => {
    const { db, cleanup, service, ids } = await setup();
    try {
      const [bg] = await db.select().from(groups).where(eq(groups.divisionId, 'div-b'));
      const mover = ids['div-a'][0];
      expect(await failure(service.movePlayersDivision(db, { playerId: mover, targetDivisionId: 'div-b' }))).toMatchObject({ status: 400, field: 'targetGroupId' });
      const [ag] = await db.select().from(groups).where(eq(groups.divisionId, 'div-a'));
      expect(await failure(service.movePlayersDivision(db, { playerId: mover, targetDivisionId: 'div-b', targetGroupId: ag.id }))).toMatchObject({ status: 400, field: 'targetGroupId' });

      await service.movePlayersDivision(db, { playerId: mover, targetDivisionId: 'div-b', targetGroupId: bg.id });
      const [moved] = await db.select().from(players).where(eq(players.id, mover));
      expect(moved).toMatchObject({ divisionId: 'div-b', divisionManual: true });
      expect(await groupOf(db, mover)).toBe(bg.id);
      await expectConsistent(db, 'div-a');
      await expectConsistent(db, 'div-b');

      await db.insert(divisions).values({ id: 'div-c', tournamentId: 'current', name: 'div-c', groupSize: 4 });
      const mover2 = ids['div-a'][1];
      await service.movePlayersDivision(db, { playerId: mover2, targetDivisionId: 'div-c' });
      expect((await db.select().from(players).where(eq(players.id, mover2)))[0].divisionId).toBe('div-c');
      expect(await groupOf(db, mover2)).toBeUndefined();
      await expectConsistent(db, 'div-a');
    } finally {
      await cleanup();
    }
  });

  it('DIV-003 AC2: refuses a move that would leave a group with fewer than two players', async () => {
    const { db, cleanup, service } = await setup();
    try {
      const [g1, g2] = await db.select().from(groups).where(eq(groups.divisionId, 'div-a'));
      const members = () => db.select().from(groupMemberships).where(eq(groupMemberships.groupId, g1.id));
      for (let i = 0; i < 2; i++) await service.movePlayer(db, { playerId: (await members())[0].playerId, targetGroupId: g2.id });
      const left = await members();
      expect(left).toHaveLength(2);
      expect(await failure(service.movePlayer(db, { playerId: left[0].playerId, targetGroupId: g2.id }))).toMatchObject({ status: 409, code: 'INVALID_STATE', field: 'groupSize' });
      expect(await members()).toHaveLength(2);
      await expectConsistent(db, 'div-a');
    } finally {
      await cleanup();
    }
  });

  it('DIV-008 AC3: removed matches leave the queues without gaps, the deal runs again, each changed table gets one event', async () => {
    const { db, cleanup, service } = await setup();
    try {
      const before = await queues(db);
      expect([...before.values()].flat().length).toBeGreaterThan(0);
      const seqBefore = new Map((await db.select().from(tables)).map((t) => [t.id, t.eventSeq]));
      const queueBefore = new Map((await db.select().from(matches).where(inArray(matches.status, ['scheduled', 'called']))).filter((m) => m.tableId).map((m) => [m.id, `${m.tableId}:${m.queuePosition}`]));
      const [g1, g2] = await db.select().from(groups).where(eq(groups.divisionId, 'div-a'));
      // Move a player who sits in a queued match.
      const queued = [...queueBefore.keys()];
      const [qm] = await db.select().from(matches).where(and(eq(matches.groupId, g1.id), inArray(matches.id, queued))).limit(1);
      expect(qm).toBeDefined();
      await service.movePlayer(db, { playerId: qm.playerAId!, targetGroupId: g2.id });

      for (const positions of (await queues(db)).values()) {
        expect(positions.slice().sort((a, b) => a - b)).toEqual(positions.map((_, i) => i + 1));
      }
      const queueAfter = new Map((await db.select().from(matches).where(inArray(matches.status, ['scheduled', 'called']))).filter((m) => m.tableId).map((m) => [m.id, `${m.tableId}:${m.queuePosition}`]));
      const changedTables = new Set<string>();
      for (const [id, pos] of queueBefore) if (queueAfter.get(id) !== pos) changedTables.add(pos.split(':')[0]);
      for (const [id, pos] of queueAfter) if (queueBefore.get(id) !== pos) changedTables.add(pos.split(':')[0]);
      expect(changedTables.size).toBeGreaterThan(0);
      for (const t of await db.select().from(tables)) {
        // One `queue` event on a changed table, plus one `match` event where a new first match was called.
        const delta = t.eventSeq - (seqBefore.get(t.id) ?? 0);
        expect(delta).toBeGreaterThanOrEqual(changedTables.has(t.id) ? 1 : 0);
        expect(delta).toBeLessThanOrEqual(changedTables.has(t.id) ? 2 : 1);
      }
    } finally {
      await cleanup();
    }
  });

  it('DIV-003 AC2 & PLT-001: one audit entry with before and after, and a repeated request id changes nothing', async () => {
    const { db, cleanup } = await setup();
    try {
      const app = registerErrorHandlers(new Hono().route('/api/divisions', createDivisionsRoutes(db)));
      const [g1, g2] = await db.select().from(groups).where(eq(groups.divisionId, 'div-a'));
      const mover = (await db.select().from(groupMemberships).where(eq(groupMemberships.groupId, g1.id)))[0].playerId;
      const move = () => app.request('/api/divisions/move', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-request-id': 'rid-move-1' }, body: JSON.stringify({ playerId: mover, targetGroupId: g2.id }) });
      const first = await move();
      expect(first.status).toBe(200);
      const body = await first.text();
      const matchRows = (await db.select().from(matches)).map((m) => m.id).sort();
      const again = await move();
      expect(again.status).toBe(200);
      expect(await again.text()).toBe(body);
      expect((await db.select().from(matches)).map((m) => m.id).sort()).toEqual(matchRows);
      const entries = (await db.select().from(auditEntries)).filter((a) => a.what === 'division.move_player_after_lock');
      expect(entries).toHaveLength(1);
      expect(entries[0].playerId).toBe(mover);
      expect(entries[0].before).toMatchObject({ divisionId: 'div-a', groupId: g1.id });
      expect(entries[0].after).toMatchObject({ divisionId: 'div-a', groupId: g2.id });
      expect((entries[0].after as { createdMatches: number }).createdMatches).toBeGreaterThan(0);
    } finally {
      await cleanup();
    }
  });

  it('DIV-003 AC2: two admins moving different players at the same time leave consistent fixtures', async () => {
    const { db, cleanup, service } = await setup();
    try {
      const [g1, g2] = await db.select().from(groups).where(eq(groups.divisionId, 'div-a'));
      const a = (await db.select().from(groupMemberships).where(eq(groupMemberships.groupId, g1.id)))[0].playerId;
      const b = (await db.select().from(groupMemberships).where(eq(groupMemberships.groupId, g2.id)))[0].playerId;
      const results = await Promise.allSettled([
        service.movePlayer(db, { playerId: a, targetGroupId: g2.id }, 'admin-1@example.test'),
        service.movePlayer(db, { playerId: b, targetGroupId: g1.id }, 'admin-2@example.test'),
      ]);
      expect(results.every((r) => r.status === 'fulfilled')).toBe(true);
      expect(await groupOf(db, a)).toBe(g2.id);
      expect(await groupOf(db, b)).toBe(g1.id);
      await expectConsistent(db, 'div-a');
      for (const positions of (await queues(db)).values()) {
        expect(positions.slice().sort((x, y) => x - y)).toEqual(positions.map((_, i) => i + 1));
      }
    } finally {
      await cleanup();
    }
  });

  it('DIV-003 AC2: a referee start at the same time as the move either wins (move refused) or finds the match gone', async () => {
    for (let round = 0; round < 4; round++) {
      const { db, cleanup, service } = await setup();
      try {
        const [g1, g2] = await db.select().from(groups).where(eq(groups.divisionId, 'div-a'));
        const [target] = await db.select().from(matches).where(and(eq(matches.groupId, g1.id), eq(matches.status, 'scheduled'))).limit(1);
        const mover = target.playerAId!;
        // The start as SCO-003 does it: the table-queue lock first, then the match row, then the state change.
        const fakeStart = db.transaction(async (tx) => {
          await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('deal-table-queues:' || (select id from tournaments order by id limit 1)))`);
          const [row] = await tx.select().from(matches).where(eq(matches.id, target.id)).for('update').limit(1);
          if (!row) return 'gone';
          await tx.update(matches).set({ status: 'in_play' }).where(eq(matches.id, target.id));
          return 'started';
        });
        const [start, move] = await Promise.allSettled([fakeStart, service.movePlayer(db, { playerId: mover, targetGroupId: g2.id })]);
        expect(start.status).toBe('fulfilled');
        if (start.status === 'fulfilled' && start.value === 'started') {
          expect(move.status).toBe('rejected');
          expect((move as PromiseRejectedResult).reason).toMatchObject({ status: 409, code: 'MATCH_LOCKED' });
          expect(await groupOf(db, mover)).toBe(g1.id);
        } else {
          expect(move.status).toBe('fulfilled');
          expect(await groupOf(db, mover)).toBe(g2.id);
          expect(await db.select().from(matches).where(eq(matches.id, target.id))).toHaveLength(0);
        }
        await expectConsistent(db, 'div-a');
      } finally {
        await cleanup();
      }
    }
  }, 120_000);

  it('DIV-003 AC2: the move waits for the table-queue lock held on a second connection, then completes', async () => {
    const { db, cleanup, service } = await setup();
    try {
      const [g1, g2] = await db.select().from(groups).where(eq(groups.divisionId, 'div-a'));
      const mover = (await db.select().from(groupMemberships).where(eq(groupMemberships.groupId, g1.id)))[0].playerId;
      const holder = await db.$client.connect();
      await holder.query('BEGIN');
      await holder.query(`SELECT pg_advisory_xact_lock(hashtext('deal-table-queues:' || (select id from tournaments order by id limit 1)))`);
      let done = false;
      const pending = service.movePlayer(db, { playerId: mover, targetGroupId: g2.id }).then((r) => {
        done = true;
        return r;
      });
      for (let i = 0; i < 200; i++) {
        const w = await holder.query(`select 1 from pg_locks where locktype = 'advisory' and not granted`);
        if (w.rowCount) break;
        await new Promise((r) => setTimeout(r, 25));
      }
      expect(done).toBe(false);
      await holder.query('COMMIT');
      holder.release();
      expect((await pending).success).toBe(true);
      expect(await groupOf(db, mover)).toBe(g2.id);
    } finally {
      await cleanup();
    }
  });

  it('DIV-008 AC3: only the moved player\'s matches change; every other match keeps id, table, status, round, best-of and updated_at', async () => {
    const { db, cleanup, service } = await setup();
    try {
      const [g1, g2] = await db.select().from(groups).where(eq(groups.divisionId, 'div-a'));
      const mover = (await db.select().from(groupMemberships).where(eq(groupMemberships.groupId, g1.id)))[0].playerId;
      // A called match of two other players in the target group.
      const called = (await db.select().from(matches).where(and(eq(matches.groupId, g2.id), eq(matches.status, 'scheduled'))))[0];
      await db.update(matches).set({ status: 'called' }).where(eq(matches.id, called.id));
      const snapshot = async () => (await db.select().from(matches)).filter((m) => m.playerAId !== mover && m.playerBId !== mover);
      const before = await snapshot();
      const idsOfMover = (await db.select().from(matches)).filter((m) => m.playerAId === mover || m.playerBId === mover).map((m) => m.id).sort();

      await service.movePlayer(db, { playerId: mover, targetGroupId: g2.id });

      const after = new Map((await snapshot()).map((m) => [m.id, m]));
      let shifted = 0;
      for (const b of before) {
        const a = after.get(b.id);
        if (!a) {
          // Only a mover's match can disappear; none of the others did.
          expect(idsOfMover).toContain(b.id);
          continue;
        }
        // A first match that was waiting may be called now (TAB-005); nothing else about it changes.
        const newlyCalled = b.status === 'scheduled' && a.status === 'called';
        expect({ status: newlyCalled ? b.status : a.status, round: a.round, bestOf: a.bestOf, playerAId: a.playerAId, playerBId: a.playerBId, groupId: a.groupId })
          .toEqual({ status: b.status, round: b.round, bestOf: b.bestOf, playerAId: b.playerAId, playerBId: b.playerBId, groupId: b.groupId });
        if (newlyCalled) continue;
        // A match that was not queued before may be dealt onto a freed place; queued ones keep their table.
        if (b.tableId === null) continue;
        expect(a.tableId).toBe(b.tableId);
        expect(a.updatedAt).toEqual(b.updatedAt);
        if (a.queuePosition === b.queuePosition) expect(a.version).toBe(b.version);
        else {
          shifted++;
          expect(a.version).toBe(b.version + 1);
        }
      }
      expect(after.get(called.id)).toMatchObject({ status: 'called', tableId: called.tableId });
      expect(shifted).toBeGreaterThanOrEqual(0);
      // The moved player's old matches are gone, and the audit entry names them.
      const entry = (await db.select().from(auditEntries)).find((a) => a.what === 'division.move_player_after_lock')!;
      expect((entry.before as { removedMatchIds: string[] }).removedMatchIds.every((id) => idsOfMover.includes(id))).toBe(true);
      expect((entry.before as { removedMatchIds: string[] }).removedMatchIds.length).toBeGreaterThan(0);
      // New matches: the lowest round in which neither player has a match.
      const target = (await db.select().from(matches).where(eq(matches.groupId, g2.id)));
      const newOnes = target.filter((m) => m.playerAId === mover || m.playerBId === mover);
      for (const m of newOnes) {
        const other = m.playerAId === mover ? m.playerBId : m.playerAId;
        const otherRounds = new Set(target.filter((o) => o.id !== m.id && (o.playerAId === other || o.playerBId === other) && o.playerAId !== mover && o.playerBId !== mover).map((o) => o.round));
        const moverRounds = new Set(newOnes.filter((o) => o.id !== m.id && o.round < m.round).map((o) => o.round));
        for (let r = 1; r < m.round; r++) expect(otherRounds.has(r) || moverRounds.has(r)).toBe(true);
      }
      expect(new Set(newOnes.map((m) => m.round)).size).toBe(newOnes.length);
    } finally {
      await cleanup();
    }
  });

  it('DIV-003 AC2: from the pool and from an unlocked drawn division into a locked one, the target group is required and used', async () => {
    const { db, cleanup, service, ids } = await setup();
    try {
      const [bg] = await db.select().from(groups).where(eq(groups.divisionId, 'div-b'));
      // Pool source: no groups at all.
      await db.insert(divisions).values({ id: 'div-c', tournamentId: 'current', name: 'div-c', groupSize: 4 });
      const poolPlayer = randomUUID();
      await db.insert(players).values({ tournamentId: 'current', id: poolPlayer, name: 'Rastislav Šimko', age: 30, sex: 'male', divisionId: 'div-c', status: 'active', source: 'admin', personalTokenHash: 'h-pool', arrivedAt: new Date() });
      expect(await failure(service.movePlayersDivision(db, { playerId: poolPlayer, targetDivisionId: 'div-b' }))).toMatchObject({ status: 400, field: 'targetGroupId' });
      await service.movePlayersDivision(db, { playerId: poolPlayer, targetDivisionId: 'div-b', targetGroupId: bg.id });
      expect(await groupOf(db, poolPlayer)).toBe(bg.id);
      expect((await db.select().from(players).where(eq(players.id, poolPlayer)))[0].divisionId).toBe('div-b');

      // Unlocked drawn source.
      await db.insert(divisions).values({ id: 'div-d', tournamentId: 'current', name: 'div-d', groupSize: 4 });
      const drawn: string[] = [];
      for (let i = 0; i < 4; i++) {
        const id = randomUUID();
        drawn.push(id);
        await db.insert(players).values({ tournamentId: 'current', id, name: NAMES[i], age: 30, sex: 'male', divisionId: 'div-d', status: 'active', source: 'admin', personalTokenHash: `h-d-${i}`, arrivedAt: new Date() });
      }
      await service.runDivisionDraw(db, 'div-d', { seed: 1 });
      expect(await groupOf(db, drawn[0])).toBeDefined();
      await service.movePlayersDivision(db, { playerId: drawn[0], targetDivisionId: 'div-b', targetGroupId: bg.id });
      expect(await groupOf(db, drawn[0])).toBe(bg.id);
      expect((await db.select().from(groupMemberships).where(eq(groupMemberships.playerId, drawn[0])))).toHaveLength(1);
      await expectConsistent(db, 'div-b');
      expect(ids['div-b'].length).toBeGreaterThan(0);
    } finally {
      await cleanup();
    }
  });

  it('DIV-003 AC2: only an active player can be moved into a group', async () => {
    const { db, cleanup, service } = await setup();
    try {
      const [bg] = await db.select().from(groups).where(eq(groups.divisionId, 'div-b'));
      await db.insert(divisions).values({ id: 'div-c', tournamentId: 'current', name: 'div-c', groupSize: 4 });
      for (const status of ['withdrawn', 'waitlist', 'pending'] as const) {
        const id = randomUUID();
        await db.insert(players).values({ tournamentId: 'current', id, name: 'Rastislav Šimko', age: 30, sex: 'male', divisionId: 'div-c', status, source: 'admin', personalTokenHash: `h-${status}`, arrivedAt: new Date() });
        expect(await failure(service.movePlayersDivision(db, { playerId: id, targetDivisionId: 'div-b', targetGroupId: bg.id }))).toMatchObject({ status: 400, field: 'playerId' });
        expect(await groupOf(db, id)).toBeUndefined();
      }
    } finally {
      await cleanup();
    }
  });

  it('DIV-008 AC3: a bulk move closes up, refills and announces once, one event per table, and returns the uneven warning', async () => {
    const { db, cleanup, service } = await setup();
    try {
      const [g1, g2] = await db.select().from(groups).where(eq(groups.divisionId, 'div-a'));
      const [bg] = await db.select().from(groups).where(eq(groups.divisionId, 'div-b'));
      const movers = (await db.select().from(groupMemberships).where(eq(groupMemberships.groupId, g1.id))).slice(0, 2).map((m) => m.playerId);
      const seqBefore = new Map((await db.select().from(tables)).map((t) => [t.id, t.eventSeq]));
      const res = await service.movePlayersDivision(db, { playerIds: movers, targetDivisionId: 'div-b', targetGroupId: bg.id });
      expect(res.movedCount).toBe(2);
      expect(res.unevenWarning).toBe('UNEVEN_GROUP_SIZES');
      for (const t of await db.select().from(tables)) expect(t.eventSeq - (seqBefore.get(t.id) ?? 0)).toBeLessThanOrEqual(2); // `queue` and `match` once each
      expect((await db.select().from(auditEntries)).filter((a) => a.what === 'division.move_player_after_lock')).toHaveLength(2);
      await expectConsistent(db, 'div-a');
      await expectConsistent(db, 'div-b');
      expect(g2.id).toBeDefined();
    } finally {
      await cleanup();
    }
  });

  it('DIV-003 AC2: a player who is not active cannot be moved out of a locked group', async () => {
    const { db, cleanup, service } = await setup();
    try {
      await db.insert(divisions).values({ id: 'div-c', tournamentId: 'current', name: 'div-c', groupSize: 4 });
      const [g1] = await db.select().from(groups).where(eq(groups.divisionId, 'div-a'));
      const members = (await db.select().from(groupMemberships).where(eq(groupMemberships.groupId, g1.id))).map((m) => m.playerId);
      const matchesBefore = (await db.select().from(matches)).length;
      for (const [i, status] of (['withdrawn', 'waitlist', 'pending'] as const).entries()) {
        await db.update(players).set({ status }).where(eq(players.id, members[i]));
        expect(await failure(service.movePlayersDivision(db, { playerId: members[i], targetDivisionId: 'div-c' }))).toMatchObject({ status: 400, field: 'playerId' });
        expect(await groupOf(db, members[i])).toBe(g1.id);
      }
      expect((await db.select().from(matches)).length).toBe(matchesBefore);
    } finally {
      await cleanup();
    }
  });

  it('DIV-003 AC2: a target group is refused when neither division is locked', async () => {
    const { db, cleanup, service } = await setup(2, 2);
    try {
      await db.insert(divisions).values([
        { id: 'div-c', tournamentId: 'current', name: 'div-c', groupSize: 4 },
        { id: 'div-d', tournamentId: 'current', name: 'div-d', groupSize: 4 },
      ]);
      const id = randomUUID();
      await db.insert(players).values({ tournamentId: 'current', id, name: 'Rastislav Šimko', age: 30, sex: 'male', divisionId: 'div-c', status: 'active', source: 'admin', personalTokenHash: 'h-c', arrivedAt: new Date() });
      expect(await failure(service.movePlayersDivision(db, { playerId: id, targetDivisionId: 'div-d', targetGroupId: 'some-group' }))).toMatchObject({ status: 400, field: 'targetGroupId' });
      expect((await db.select().from(players).where(eq(players.id, id)))[0].divisionId).toBe('div-c');
    } finally {
      await cleanup();
    }
  });

  it('DIV-008 AC3: with a match in play and waiting matches starting above 1, the waiting ones are numbered from the lowest waiting position', async () => {
    const { db, cleanup, service } = await setup();
    try {
      const [g1] = await db.select().from(groups).where(eq(groups.divisionId, 'div-a'));
      // Rebuild the queue of tbl-1: one match in play at 1, then waiting matches at 2, 3, 4 (all of div-a group 1).
      await db.update(matches).set({ tableId: null, queuePosition: null }).where(eq(matches.tableId, 'tbl-1'));
      const g1Matches = await db.select().from(matches).where(and(eq(matches.groupId, g1.id), eq(matches.status, 'scheduled')));
      const inPlay = g1Matches[0];
      const waiting = g1Matches.filter((m) => m.id !== inPlay.id).slice(0, 3);
      expect(waiting.length).toBe(3);
      await db.update(matches).set({ tableId: 'tbl-1', queuePosition: 1, status: 'in_play' }).where(eq(matches.id, inPlay.id));
      for (const [i, m] of waiting.entries()) await db.update(matches).set({ tableId: 'tbl-1', queuePosition: i + 2 }).where(eq(matches.id, m.id));
      const inPlayBefore = (await db.select().from(matches).where(eq(matches.id, inPlay.id)))[0];
      // Move a player who is in the middle waiting match and not in the one in play.
      const mover = [waiting[1].playerAId!, waiting[1].playerBId!].find((p) => p !== inPlay.playerAId && p !== inPlay.playerBId)!;
      expect([inPlay.playerAId, inPlay.playerBId]).not.toContain(mover);
      const [, g2] = await db.select().from(groups).where(eq(groups.divisionId, 'div-a'));

      await service.movePlayer(db, { playerId: mover, targetGroupId: g2.id });

      const onTable = (await db.select().from(matches).where(and(eq(matches.tableId, 'tbl-1'), inArray(matches.status, ['scheduled', 'called', 'in_play'])))).sort((a, b) => a.queuePosition! - b.queuePosition!);
      const inPlayAfter = onTable.find((m) => m.id === inPlay.id)!;
      expect(inPlayAfter.queuePosition).toBe(1);
      expect(inPlayAfter.version).toBe(inPlayBefore.version);
      expect(inPlayAfter.updatedAt).toEqual(inPlayBefore.updatedAt);
      const waitingAfter = onTable.filter((m) => m.status !== 'in_play').map((m) => m.queuePosition);
      expect(waitingAfter.length).toBeGreaterThan(0);
      expect(waitingAfter).toEqual(waitingAfter.map((_, i) => i + 2));
    } finally {
      await cleanup();
    }
  });

  it('DIV-003 AC2: a player from the real pool (no division) can be moved into a locked group', async () => {
    const { db, cleanup, service } = await setup();
    try {
      const [bg] = await db.select().from(groups).where(eq(groups.divisionId, 'div-b'));
      const id = randomUUID();
      await db.insert(players).values({ tournamentId: 'current', id, name: 'Rastislav Šimko', age: 30, sex: 'male', divisionId: null, status: 'active', source: 'admin', personalTokenHash: 'h-pool-null', arrivedAt: new Date() });
      await service.movePlayersDivision(db, { playerId: id, targetDivisionId: 'div-b', targetGroupId: bg.id });
      expect((await db.select().from(players).where(eq(players.id, id)))[0].divisionId).toBe('div-b');
      expect(await groupOf(db, id)).toBe(bg.id);
      await expectConsistent(db, 'div-b');
    } finally {
      await cleanup();
    }
  });

  it('DIV-003 AC2: a player moved away and back ends with exactly the matches of his group', async () => {
    const { db, cleanup, service } = await setup();
    try {
      const [g1, g2] = await db.select().from(groups).where(eq(groups.divisionId, 'div-a'));
      const mover = (await db.select().from(groupMemberships).where(eq(groupMemberships.groupId, g1.id)))[0].playerId;
      await service.movePlayer(db, { playerId: mover, targetGroupId: g2.id });
      await service.movePlayer(db, { playerId: mover, targetGroupId: g1.id });
      expect(await groupOf(db, mover)).toBe(g1.id);
      await expectConsistent(db, 'div-a');
      const mine = (await db.select().from(matches)).filter((m) => m.playerAId === mover || m.playerBId === mover);
      expect(mine.every((m) => m.groupId === g1.id)).toBe(true);
    } finally {
      await cleanup();
    }
  });
});
