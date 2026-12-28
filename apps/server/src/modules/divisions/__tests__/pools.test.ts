import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import pkg from 'pg';
import { and, asc, eq, inArray, or } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import type { Db } from '../../../lib/db.js';
import { tournaments } from '../../tournament/schema.js';
import { memberStateColumns, players, type MemberState } from '../../registration/schema.js';
import { acceptPlayer, editPlayer, executeBulkImport, getAdminPlayers, registerPlayer, setClubPlayer, setMemberState, withdrawPlayer } from '../../registration/service.js';
import { mergePlayers } from '../../registration/merge.js';
import { createRegistrationRoutes } from '../../registration/routes.js';
import { auditEntries } from '../../audit/schema.js';
import { matches } from '../../scoring/schema.js';
import { tables } from '../../tables/schema.js';
import { divisions } from '../schema.js';
import { groups, groupMemberships } from '../group-schema.js';
import { createDivisionsRoutes } from '../routes.js';
import { createDivisionsService } from '../service.js';

// DIV-015 (two separate pools of players) and ADM-022 (the state Off / Klub / SSTZ), #1669. Real Postgres; synthetic
// Slovak names (docs/05-slovak.md).

const T = 'pools-t';
const ADMIN = 'admin@example.test';
const service = createDivisionsService();
const NAMES = ['Peter Novák', 'Ján Vlček', 'Martin Horváth', 'Tomáš Baláž', 'Jozef Kováč', 'Lukáš Varga', 'Michal Tóth', 'Marek Molnár'];
const STATE_REFUSED = { status: 409, code: 'INVALID_STATE', field: 'state' };

async function withDb(run: (db: Db, connectionString: string) => Promise<void>) {
  const { db, connectionString, cleanup } = await createTestDatabase();
  try {
    await db.insert(tournaments).values({ id: T, name: 'Vianočný turnaj', date: '2026-12-29', venue: 'Trnava', status: 'Running', refereePinHash: 'dummyhash', registrationKeyHash: 'open' });
    await run(db, connectionString);
  } finally {
    await cleanup();
  }
}

async function player(db: Db, name: string, state: MemberState, extra: Partial<typeof players.$inferInsert> = {}) {
  const id = randomUUID();
  await db.insert(players).values({ id, tournamentId: T, name, age: 12, sex: 'M', status: 'active', source: 'admin', personalTokenHash: `h-${id}`, arrivedAt: new Date(), ...memberStateColumns(state), ...extra });
  return id;
}

async function division(db: Db, id: string, minAge: number, maxAge: number, extra: Partial<typeof divisions.$inferInsert> = {}) {
  await db.insert(divisions).values({ id, tournamentId: T, name: id, minAge, maxAge, sexRule: 'any', groupSize: 4, ...extra });
}

const row = async (db: Db, id: string) => (await db.select().from(players).where(eq(players.id, id)))[0]!;
const heldBy = async (db: Db, id: string) => (await db.select().from(players).where(eq(players.divisionId, id))).map((p) => p.id).sort();
const matchesOf = (db: Db, id: string) => db.select().from(matches).where(or(eq(matches.playerAId, id), eq(matches.playerBId, id)));
const groupOf = async (db: Db, id: string) => (await db.select().from(groupMemberships).where(eq(groupMemberships.playerId, id)))[0]?.groupId;
const set = (db: Db, id: string, state: MemberState) => setMemberState(db, id, state, ADMIN, T);

/** `n` present normal players of 12 in a category whose groups are locked, so the group matches exist. */
async function locked(db: Db, n: number, groupSize = 4) {
  await division(db, 'deti', 0, 17, { groupSize });
  const ids: string[] = [];
  for (let i = 0; i < n; i++) ids.push(await player(db, NAMES[i]!, 'off'));
  await service.startDivision(db, 'deti', { seed: 3 }, ADMIN);
  await service.lockDivisionGroupsAndGenerateFixtures(db, 'deti', {}, ADMIN);
  return ids;
}

/** Everything a refused change must leave as it was. */
const picture = async (db: Db) => ({
  players: await db.select().from(players).orderBy(players.id),
  places: await db.select().from(groupMemberships).orderBy(groupMemberships.id),
  matches: await db.select().from(matches).orderBy(matches.id),
  audit: (await db.select().from(auditEntries)).length,
});

describe('DIV-015: the two pools never mix', () => {
  it('DIV-015 AC3, AC4, DIV-004 AC7: a start counts and takes only its own pool; a normal, a club and an SSTZ child of one age go to three categories', () =>
    withDb(async (db) => {
      for (const pool of ['regular', 'sstz'] as const) {
        await division(db, `${pool}-deti`, 0, 17, { pool });
        await division(db, `${pool}-muzi`, 18, 99, { pool });
      }
      const normal = await player(db, 'Peter Novák', 'off');
      const club = await player(db, 'Ján Vlček', 'club');
      const sstz = await player(db, 'Martin Horváth', 'sstz');
      const sstzMan = await player(db, 'Tomáš Baláž', 'sstz', { age: 30 });

      const wanted = { 'regular-deti': [normal], 'regular-muzi': [club], 'sstz-deti': [sstz], 'sstz-muzi': [sstzMan] };
      for (const [id, ids] of Object.entries(wanted)) {
        expect((await service.getDivisionGroupSizes(db, id)).playerCount).toBe(1);
        const started = await service.startDivision(db, id, {}, ADMIN);
        expect(started.memberships.map((m) => m.playerId)).toEqual(ids);
      }
      for (const [id, ids] of Object.entries(wanted)) expect(await heldBy(db, id)).toEqual(ids);
    }));

  it('DIV-015 AC3, DIV-004 AC6: the names a start leaves out are only of its own pool', () =>
    withDb(async (db) => {
      await division(db, 'deti', 0, 17);
      await player(db, 'Peter Novák', 'off');
      const late = await player(db, 'Ján Vlček', 'off', { arrivedAt: null });
      await player(db, 'Martin Horváth', 'sstz', { arrivedAt: null });
      expect((await service.getDivisionGroupSizes(db, 'deti')).absent.map((p) => p.id)).toEqual([late]);
    }));

  it('DIV-015 AC6: without an SSTZ category no start takes an SSTZ player', () =>
    withDb(async (db) => {
      await division(db, 'vsetci', 0, 99);
      const normal = await player(db, 'Peter Novák', 'off');
      const sstz = await player(db, 'Martin Horváth', 'sstz');
      await service.startDivision(db, 'vsetci', {}, ADMIN);
      expect(await heldBy(db, 'vsetci')).toEqual([normal]);
      expect((await row(db, sstz)).divisionId).toBeNull();
    }));

  it('DIV-015 AC3, DIV-001 AC12: a saved timeline edit moves only players of its pool, although both pools have the same ranges', () =>
    withDb(async (db) => {
      for (const pool of ['regular', 'sstz'] as const) {
        await division(db, `${pool}-a`, 0, 10, { pool });
        await division(db, `${pool}-b`, 11, 20, { pool });
      }
      const normal = await player(db, 'Peter Novák', 'off', { divisionId: 'regular-b' });
      const sstz = await player(db, 'Martin Horváth', 'sstz', { divisionId: 'sstz-b' });
      await service.updateDivision(db, 'regular-b', { minAge: 15 }, ADMIN);
      await service.updateDivision(db, 'regular-a', { maxAge: 14 }, ADMIN);
      expect((await row(db, normal)).divisionId).toBe('regular-a');
      expect((await row(db, sstz)).divisionId).toBe('sstz-b');
      await service.updateDivision(db, 'sstz-b', { minAge: 15 }, ADMIN);
      await service.updateDivision(db, 'sstz-a', { maxAge: 14 }, ADMIN);
      expect((await row(db, sstz)).divisionId).toBe('sstz-a');
    }));

  it('DIV-015 AC1, AC3, DIV-003 AC4: a category keeps the pool it was created in; a split stays in it and a merge across pools is refused', () =>
    withDb(async (db) => {
      const create = (id: string, pool?: 'regular' | 'sstz') =>
        service.createDivision(db, { id, tournamentId: T, name: id, minAge: 0, maxAge: 99, sexRule: 'any', groupSize: 4, qualifiersCount: 2, bracketMode: 'byes', tieDecider: 'head_to_head', bestOfOverrides: '{}', ...(pool ? { pool } : {}) }, ADMIN);
      expect((await create('bezna')).pool).toBe('regular');
      expect((await create('sstz', 'sstz')).pool).toBe('sstz');
      const sstz = await player(db, 'Martin Horváth', 'sstz', { divisionId: 'sstz' });
      const split = await service.splitDivision(db, { sourceDivisionId: 'sstz', newDivision: { id: 'sstz-2', name: 'sstz-2', minAge: 0, maxAge: 17 }, playerIds: [sstz], byAge: true }, ADMIN);
      expect(split.pool).toBe('sstz');
      for (const [source, target] of [['sstz', 'bezna'], ['bezna', 'sstz']] as const) {
        await expect(service.mergeDivisions(db, { sourceDivisionIds: [source], targetDivisionId: target }, ADMIN)).rejects.toMatchObject({ status: 400, code: 'VALIDATION_ERROR', field: 'pool' });
      }
      const merged = await service.mergeDivisions(db, { sourceDivisionIds: ['sstz-2'], targetDivisionId: 'sstz' }, ADMIN);
      expect(merged.pool).toBe('sstz');
      expect((await row(db, sstz)).divisionId).toBe('sstz');
    }));

  it('DIV-015 AC5, DIV-012 AC6: the next phase moves only the players and categories of its pool, and the phase numbers are independent', () =>
    withDb(async (db) => {
      await division(db, 'bezna', 0, 99);
      await division(db, 'sstz', 0, 99, { pool: 'sstz' });
      const normal = await player(db, 'Peter Novák', 'off');
      const club = await player(db, 'Ján Vlček', 'club');
      const sstz = await player(db, 'Martin Horváth', 'sstz');
      const phases = async () => ({
        normal: (await row(db, normal)).phase, club: (await row(db, club)).phase, sstz: (await row(db, sstz)).phase,
        ...Object.fromEntries((await db.select().from(divisions)).map((d) => [`d-${d.id}`, d.phase])),
      });

      expect(await service.createNextPhase(db, T, ADMIN)).toMatchObject({ phase: 2, movedPlayerCount: 2, movedDivisionCount: 1 });
      expect(await service.createNextPhase(db, T, ADMIN, 'regular')).toMatchObject({ phase: 3 });
      expect(await phases()).toEqual({ normal: 3, club: 3, sstz: 1, 'd-bezna': 3, 'd-sstz': 1 });
      expect(await service.createNextPhase(db, T, ADMIN, 'sstz')).toMatchObject({ phase: 2, movedPlayerCount: 1, movedDivisionCount: 1 });
      expect(await phases()).toEqual({ normal: 3, club: 3, sstz: 2, 'd-bezna': 3, 'd-sstz': 2 });
      // A category is created in its own pool's phases.
      await expect(
        service.createDivision(db, { id: 'x', tournamentId: T, name: 'x', minAge: 0, maxAge: 9, sexRule: 'any', groupSize: 4, qualifiersCount: 2, bracketMode: 'byes', tieDecider: 'head_to_head', bestOfOverrides: '{}', pool: 'sstz', phase: 3 }, ADMIN),
      ).rejects.toMatchObject({ status: 400, field: 'phase' });
    }));

  it('DIV-015 AC5: with no SSTZ category in stage pool, the next phase makes one in the SSTZ pool', () =>
    withDb(async (db) => {
      await division(db, 'bezna', 0, 99);
      await player(db, 'Martin Horváth', 'sstz', { age: 30 });
      const { createdDivisionId } = await service.createNextPhase(db, T, ADMIN, 'sstz');
      const [made] = await db.select().from(divisions).where(eq(divisions.id, createdDivisionId!));
      expect(made).toMatchObject({ pool: 'sstz', phase: 2, minAge: 0, maxAge: 30 });
    }));

  it('DIV-015 AC7, DIV-003 AC4, DIV-014 AC10: a move by hand into the other pool is refused in every stage, for the whole selection', () =>
    withDb(async (db) => {
      const ids = await locked(db, 4);
      const [group] = await db.select().from(groups).where(eq(groups.divisionId, 'deti'));
      await division(db, 'sstz', 0, 99, { pool: 'sstz' });
      await division(db, 'bezna', 0, 99);
      const sstz = await player(db, 'Marek Molnár', 'sstz');
      const club = await player(db, 'Michal Tóth', 'club');
      const POOL = { status: 409, code: 'INVALID_STATE', field: 'pool' };
      const before = await picture(db);
      const move = (playerIds: string[], targetDivisionId: string, targetGroupId?: string) => service.movePlayersDivision(db, { playerIds, targetDivisionId, targetGroupId }, ADMIN);
      await expect(move([sstz], 'bezna')).rejects.toMatchObject(POOL);
      await expect(move([club, sstz], 'bezna')).rejects.toMatchObject(POOL);
      await expect(move([sstz], 'deti', group!.id)).rejects.toMatchObject(POOL);
      await expect(move([ids[0]!], 'sstz')).rejects.toMatchObject(POOL);
      await expect(move([club], 'sstz')).rejects.toMatchObject(POOL);
      expect(await picture(db)).toEqual(before);
      await move([club], 'bezna');
      await move([sstz], 'sstz');
      expect([(await row(db, club)).divisionId, (await row(db, sstz)).divisionId]).toEqual(['bezna', 'sstz']);
    }));

  it('DIV-015 AC9: the matches of both pools are dealt into the same tables', () =>
    withDb(async (db) => {
      await db.insert(tables).values([1, 2].map((n) => ({ id: `t${n}`, tournamentId: T, label: `Stôl ${n}` })));
      for (const [pool, state] of [['regular', 'off'], ['sstz', 'sstz']] as const) {
        await division(db, pool, 0, 99, { pool });
        for (let i = 0; i < 4; i++) await player(db, NAMES[i]!, state);
        await service.startDivision(db, pool, { seed: 3 }, ADMIN);
        await service.lockDivisionGroupsAndGenerateFixtures(db, pool, {}, ADMIN);
      }
      const dealt = (await db.select().from(matches)).filter((m) => m.tableId !== null);
      expect([...new Set(dealt.map((m) => m.divisionId))].sort()).toEqual(['regular', 'sstz']);
      expect([...new Set(dealt.map((m) => m.tableId))].sort()).toEqual(['t1', 't2']);
    }));

  it('DIV-015 AC7: a merge of two records does not carry a place in one pool to a player of the other', () =>
    withDb(async (db) => {
      await division(db, 'deti', 0, 17);
      const placed = await player(db, 'Peter Novák', 'off');
      const sstz = await player(db, 'Peter Novák', 'sstz');
      await service.startDivision(db, 'deti', {}, ADMIN);
      await expect(mergePlayers(db, sstz, placed, ADMIN, { tournamentId: T })).rejects.toMatchObject({ code: 'CONFLICT', reason: 'DIVISIONS_DIFFER' });
      // The other way round the kept player keeps their place, their state and their pool.
      await mergePlayers(db, placed, sstz, ADMIN, { tournamentId: T });
      expect(await row(db, placed)).toMatchObject({ divisionId: 'deti', memberState: 'off' });
    }));

  it('REG-006 AC4, DIV-015 AC5: a registered, imported or accepted player joins the normal pool, in its latest phase', () =>
    withDb(async (db) => {
      await division(db, 'bezna', 0, 99, { phase: 2 });
      await division(db, 'sstz', 0, 99, { pool: 'sstz', phase: 5 });
      const { player: qr } = await registerPlayer(db, { name: 'Eva Kováčová', age: 20, sex: 'F' } as Parameters<typeof registerPlayer>[1], T);
      await executeBulkImport(db, 'Jozef Hruška;31;M;áno', ADMIN, { tournamentId: T });
      const pending = await player(db, 'Ján Vlček', 'off', { status: 'pending' });
      await acceptPlayer(db, pending, ADMIN, T);
      const all = await getAdminPlayers(db, {}, T);
      expect(all.map((p) => [p.name, p.memberState, p.phase])).toEqual([['Eva Kováčová', 'off', 2], ['Ján Vlček', 'off', 2], ['Jozef Hruška', 'club', 2]]);
      expect(qr).not.toHaveProperty('memberState');
      // An SSTZ player who is accepted or made active again stays in their own pool.
      const waiting = await player(db, 'Martin Horváth', 'sstz', { status: 'waitlist' });
      await acceptPlayer(db, waiting, ADMIN, T);
      const back = await player(db, 'Tomáš Baláž', 'sstz', { status: 'withdrawn' });
      await editPlayer(db, back, { status: 'active' }, ADMIN, T);
      for (const id of [waiting, back]) expect(await row(db, id)).toMatchObject({ memberState: 'sstz', phase: 5, status: 'active' });
    }));

  it('DIV-015 AC1, AC5: the routes take and answer the pool, refuse an unknown one, and an edit cannot change it', () =>
    withDb(async (db) => {
      const app = registerErrorHandlers(new Hono().route('/d', createDivisionsRoutes(db)));
      const send = (method: string, path: string, body: unknown) =>
        app.request(`/d${path}`, { method, headers: { 'Content-Type': 'application/json', 'x-request-id': randomUUID() }, body: JSON.stringify(body) });
      const made = await send('POST', '', { id: 's', tournamentId: T, name: 'Muži', pool: 'sstz' });
      expect([made.status, ((await made.json()) as { pool: string }).pool]).toEqual([201, 'sstz']);
      expect((await send('POST', '', { id: 'x', tournamentId: T, name: 'x', pool: 'ina' })).status).toBe(400);
      await send('PATCH', '/s', { name: 'Páni', pool: 'regular' });
      const list = (await (await app.request(`/d?tournamentId=${T}`)).json()) as Array<{ name: string; pool: string }>;
      expect(list.map((d) => [d.name, d.pool])).toEqual([['Páni', 'sstz']]);
      expect(((await (await send('POST', '/next-phase', { tournamentId: T, pool: 'sstz' })).json()) as { phase: number }).phase).toBe(2);
      expect((await send('POST', '/next-phase', { tournamentId: T, pool: 'regular' })).status).toBe(409);
    }));
});

describe('ADM-022: the state Off / Klub / SSTZ', () => {
  it('ADM-022 AC1, AC3: to SSTZ and back the player leaves category and group, loses the hand mark, joins the latest phase of the other pool and stays present', () =>
    withDb(async (db) => {
      await division(db, 'deti', 0, 17, { phase: 3 });
      await division(db, 'sstz', 0, 99, { pool: 'sstz', phase: 2 });
      const id = await player(db, 'Peter Novák', 'off', { divisionId: 'deti', divisionManual: true, phase: 3 });
      await player(db, 'Ján Vlček', 'off', { phase: 3 });
      await service.startDivision(db, 'deti', {}, ADMIN);
      const groupId = await groupOf(db, id);
      expect(groupId).toBeDefined();
      const { arrivedAt } = await row(db, id);

      expect(await set(db, id, 'sstz')).toMatchObject({ id, memberState: 'sstz', clubPlayer: false, divisionId: null });
      expect(await groupOf(db, id)).toBeUndefined();
      expect(await row(db, id)).toMatchObject({ memberState: 'sstz', clubPlayer: false, divisionId: null, divisionManual: false, phase: 2, arrivedAt });

      await service.movePlayersDivision(db, { playerIds: [id], targetDivisionId: 'sstz' }, ADMIN);
      await set(db, id, 'club');
      expect(await row(db, id)).toMatchObject({ memberState: 'club', clubPlayer: true, divisionId: null, divisionManual: false, phase: 3, arrivedAt });

      // ADM-022 AC8: ids and states only.
      const entries = await db.select().from(auditEntries).where(eq(auditEntries.what, 'player.member_state')).orderBy(asc(auditEntries.createdAt));
      expect(entries.map((e) => [e.playerId, e.before, e.after])).toEqual([
        [id, { state: 'off', divisionId: 'deti', groupId, phase: 3 }, { state: 'sstz', divisionId: null, groupId: null, phase: 2, removedMatches: 0 }],
        [id, { state: 'sstz', divisionId: 'sstz', groupId: null, phase: 2 }, { state: 'club', divisionId: null, groupId: null, phase: 3, removedMatches: 0 }],
      ]);
      expect(JSON.stringify(entries)).not.toContain('Novák');
    }));

  it('ADM-022 AC2: an active, pending or waitlisted player takes any state; a withdrawn one does not change pool', () =>
    withDb(async (db) => {
      for (const status of ['active', 'pending', 'waitlist'] as const) {
        const id = await player(db, 'Peter Novák', 'off', { status });
        for (const state of ['sstz', 'club', 'off'] as const) expect(await set(db, id, state)).toMatchObject({ memberState: state, status });
      }
      const gone = await player(db, 'Ján Vlček', 'off');
      await withdrawPlayer(db, gone, ADMIN, T);
      await expect(set(db, gone, 'sstz')).rejects.toMatchObject(STATE_REFUSED);
    }));

  it('ADM-022 AC4: after the lock only the unplayed matches of the player are deleted; the queues close up and the others play on', () =>
    withDb(async (db) => {
      await db.insert(tables).values([1, 2].map((n) => ({ id: `t${n}`, tournamentId: T, label: `Stôl ${n}` })));
      const ids = await locked(db, 8);
      const id = ids[0]!;
      const mine = (await matchesOf(db, id)).map((m) => m.id);
      expect(mine).toHaveLength(3);
      const others = (await db.select().from(matches)).filter((m) => !mine.includes(m.id)).map((m) => m.id).sort();

      await set(db, id, 'sstz');

      expect(await matchesOf(db, id)).toEqual([]);
      const left = await db.select().from(matches);
      expect(left.map((m) => m.id).sort()).toEqual(others);
      for (const table of ['t1', 't2']) {
        const queue = left.filter((m) => m.tableId === table).map((m) => m.queuePosition!).sort((a, b) => a - b);
        expect(queue.length).toBeGreaterThan(0);
        expect(queue).toEqual(queue.map((_, i) => queue[0]! + i));
      }
      const [entry] = await db.select().from(auditEntries).where(eq(auditEntries.what, 'player.member_state'));
      expect(entry!.after).toMatchObject({ removedMatches: 3 });
    }));

  it('ADM-022 AC4: a player who has started or finished a match keeps their state, and nothing changes', () =>
    withDb(async (db) => {
      const ids = await locked(db, 4);
      const [m] = await matchesOf(db, ids[0]!);
      for (const status of ['in_play', 'completed', 'walkover', 'retired'] as const) {
        await db.update(matches).set({ status }).where(eq(matches.id, m!.id));
        const before = await picture(db);
        await expect(set(db, ids[0]!, 'sstz')).rejects.toMatchObject(STATE_REFUSED);
        expect(await picture(db)).toEqual(before);
      }
      // Between Off and Klub a played match does not matter (ADM-018).
      expect(await set(db, ids[0]!, 'club')).toMatchObject({ memberState: 'club', divisionId: 'deti' });
    }));

  it('ADM-022 AC4: a match that starts while the change waits is seen after the wait, and the change is refused', () =>
    withDb(async (db, connectionString) => {
      const ids = await locked(db, 4);
      const [m] = await matchesOf(db, ids[0]!);
      const referee = new pkg.Client({ connectionString });
      await referee.connect();
      try {
        // A referee start takes the queue lock, then the match row.
        await referee.query('BEGIN');
        await referee.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`deal-table-queues:${T}`]);
        const change = set(db, ids[0]!, 'sstz').then(() => 'changed', (e: unknown) => e);
        for (let i = 0; ; i++) {
          const { rows } = await referee.query("select 1 from pg_locks l join pg_stat_activity a on a.pid = l.pid where l.locktype = 'advisory' and not l.granted and a.datname = current_database()");
          if (rows.length > 0) break;
          if (i > 200) throw new Error('the change never waited');
          await new Promise((r) => setTimeout(r, 25));
        }
        await referee.query("UPDATE matches SET status = 'in_play' WHERE id = $1", [m!.id]);
        await referee.query('COMMIT');
        expect(await change).toMatchObject(STATE_REFUSED);
        expect(await matchesOf(db, ids[0]!)).toHaveLength(3);
        expect(await row(db, ids[0]!)).toMatchObject({ memberState: 'off', divisionId: 'deti' });
      } finally {
        await referee.end();
      }
    }));

  it('ADM-022 AC4: a locked group of 2 keeps its players; a group of 3 may lose one', () =>
    withDb(async (db) => {
      const ids = await locked(db, 3);
      await set(db, ids[0]!, 'sstz');
      const before = await picture(db);
      await expect(set(db, ids[1]!, 'sstz')).rejects.toMatchObject(STATE_REFUSED);
      expect(await picture(db)).toEqual(before);
    }));

  it('ADM-022 AC4: once the bracket is confirmed every change of the category’s players is refused', () =>
    withDb(async (db) => {
      const ids = await locked(db, 4);
      for (const stage of ['playoffs', 'completed'] as const) {
        await db.update(divisions).set({ stage }).where(eq(divisions.id, 'deti'));
        for (const state of ['club', 'sstz'] as const) await expect(set(db, ids[0]!, state)).rejects.toMatchObject(STATE_REFUSED);
      }
    }));

  it('ADM-022 AC8: a change between Off and Klub is audited with the two states; the same state again writes nothing', () =>
    withDb(async (db) => {
      const id = await player(db, 'Peter Novák', 'off');
      await set(db, id, 'club');
      await set(db, id, 'club');
      const entries = await db.select().from(auditEntries).where(eq(auditEntries.playerId, id));
      expect(entries.map((e) => [e.what, e.before, e.after])).toEqual([['player.member_state', { state: 'off' }, { state: 'club' }]]);
    }));

  it('ADM-022 AC9: the older club route still works, and does not take an SSTZ player out of their pool when it unmarks', () =>
    withDb(async (db) => {
      const id = await player(db, 'Peter Novák', 'sstz');
      expect(await setClubPlayer(db, id, false, ADMIN, T)).toMatchObject({ memberState: 'sstz' });
      expect(await setClubPlayer(db, id, true, ADMIN, T)).toMatchObject({ memberState: 'club' });
      expect(await setClubPlayer(db, id, false, ADMIN, T)).toMatchObject({ memberState: 'off' });
    }));

  it('ADM-022 AC9: a mark the previous image wrote in the old column alone counts, and the next change repairs both columns', () =>
    withDb(async (db) => {
      const marked = await player(db, 'Peter Novák', 'off', { clubPlayer: true });
      const cleared = await player(db, 'Ján Vlček', 'club', { clubPlayer: false });
      const states = async () => Object.fromEntries((await getAdminPlayers(db, {}, T)).map((p) => [p.id, p.memberState]));
      expect(await states()).toEqual({ [marked]: 'club', [cleared]: 'off' });
      await set(db, marked, 'off');
      await set(db, cleared, 'club');
      expect((await db.select().from(players).where(inArray(players.id, [marked, cleared]))).map((p) => [p.id, p.clubPlayer, p.memberState]).sort()).toEqual(
        [[marked, false, 'off'], [cleared, true, 'club']].sort(),
      );
    }));

  it('ADM-022 AC1, AC4: PUT /players/:id/state sets the state, checks its input and says why it refuses', () =>
    withDb(async (db) => {
      const app = registerErrorHandlers(new Hono().route('/p', createRegistrationRoutes(db) as unknown as Hono));
      const put = (id: string, body: unknown) =>
        app.request(`/p/${id}/state`, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'x-request-id': randomUUID() }, body: JSON.stringify(body) });
      const id = await player(db, 'Peter Novák', 'off');
      const ok = await put(id, { state: 'sstz' });
      expect(ok.status).toBe(200);
      expect(((await ok.json()) as { player: { memberState: string } }).player.memberState).toBe('sstz');
      for (const body of [{ state: 'ine' }, {}, { state: 'off', name: 'x' }]) expect((await put(id, body)).status).toBe(400);
      expect((await put(randomUUID(), { state: 'off' })).status).toBe(404);
      const deleted = await player(db, 'Ján Vlček', 'off', { personalTokenHash: 'deleted' });
      expect((await put(deleted, { state: 'sstz' })).status).toBe(404);
      await db.update(players).set({ status: 'withdrawn' }).where(and(eq(players.id, id), eq(players.tournamentId, T)));
      const refused = await put(id, { state: 'off' });
      expect([refused.status, ((await refused.json()) as { field: string }).field]).toEqual([409, 'state']);
    }));
});
