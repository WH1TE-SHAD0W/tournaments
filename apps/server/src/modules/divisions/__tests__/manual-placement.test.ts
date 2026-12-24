import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { and, asc, eq, or } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import type { Db } from '../../../lib/db.js';
import { tournaments } from '../../tournament/schema.js';
import { players } from '../../registration/schema.js';
import { auditEntries } from '../../audit/schema.js';
import { getQualifiers, setQualifiersRule } from '../../playoffs/service.js';
import { matches } from '../../scoring/schema.js';
import { divisions } from '../schema.js';
import { groups, groupMemberships } from '../group-schema.js';
import { createDivisionsService } from '../service.js';

// #1527: the organiser places a present player by hand (DIV-014). Synthetic Slovak names (docs/05-slovak.md).

const T = 'placement-t';
const ADMIN = 'admin@example.test';
const service = createDivisionsService();
const NAMES = ['Peter Novák', 'Ján Vlček', 'Martin Horváth', 'Tomáš Baláž', 'Jozef Kováč', 'Lukáš Varga', 'Michal Tóth', 'Marek Molnár'];

async function withDb(run: (db: Db) => Promise<void>) {
  const { db, cleanup } = await createTestDatabase();
  try {
    await db.insert(tournaments).values({ id: T, name: 'Vianočný turnaj', date: '2026-12-29', venue: 'Trnava', status: 'Running', refereePinHash: 'dummyhash', registrationKeyHash: 'open' });
    await run(db);
  } finally {
    await cleanup();
  }
}

async function player(db: Db, name: string, extra: Partial<typeof players.$inferInsert> = {}) {
  const id = randomUUID();
  await db.insert(players).values({ id, tournamentId: T, name, age: 10, sex: 'M', status: 'active', source: 'qr', personalTokenHash: `h-${id}`, arrivedAt: new Date(), ...extra });
  return id;
}

/** A started category of `n` present players: groups drawn, matches not begun. */
async function started(db: Db, id = 'deti', n = 8, extra: Partial<typeof divisions.$inferInsert> = {}) {
  await db.insert(divisions).values({ id, tournamentId: T, name: id, minAge: 0, maxAge: 17, sexRule: 'any', groupSize: 4, ...extra });
  const ids: string[] = [];
  for (let i = 0; i < n; i++) ids.push(await player(db, NAMES[i % NAMES.length]!, { phase: extra.phase ?? 1 }));
  await service.startDivision(db, id, { seed: 3 }, ADMIN);
  return { ids, groups: await groupsOf(db, id) };
}

const groupsOf = (db: Db, id: string) => db.select().from(groups).where(eq(groups.divisionId, id)).orderBy(asc(groups.name));
const row = async (db: Db, id: string) => (await db.select().from(players).where(eq(players.id, id)))[0]!;
const membersOf = async (db: Db, groupId: string) =>
  (await db.select().from(groupMemberships).where(eq(groupMemberships.groupId, groupId)).orderBy(asc(groupMemberships.position))).map((m) => m.playerId);
const places = async (db: Db) => (await db.select().from(groupMemberships)).map((m) => `${m.playerId}:${m.groupId}:${m.position}`).sort();
const matchesOf = (db: Db, id: string) => db.select().from(matches).where(or(eq(matches.playerAId, id), eq(matches.playerBId, id)));
const move = (db: Db, playerIds: string[], targetDivisionId: string, targetGroupId?: string) =>
  service.movePlayersDivision(db, { playerIds, targetDivisionId, ...(targetGroupId === undefined ? {} : { targetGroupId }) }, ADMIN);
const NO_GROUP = { status: 400, code: 'VALIDATION_ERROR', field: 'targetGroupId' };

describe('DIV-014 (#1527): a player is placed by hand into a started category', () => {
  it('DIV-014 AC3: the late player is last in the chosen group, nobody else moves, and the group matches can begin', () =>
    withDb(async (db) => {
      const { groups: gs } = await started(db, 'deti', 8, { phase: 2 });
      // Outside the category's age range: a placing by hand does not ask (Default).
      const late = await player(db, 'Rastislav Oravec', { age: 40, phase: 3 });
      const before = await places(db);
      await move(db, [late], 'deti', gs[1]!.id);
      expect(await row(db, late)).toMatchObject({ divisionId: 'deti', divisionManual: true, phase: 2 });
      expect((await membersOf(db, gs[1]!.id)).at(-1)).toBe(late);
      expect((await places(db)).filter((p) => !p.startsWith(late))).toEqual(before);
      expect(await matchesOf(db, late)).toHaveLength(0);
      await service.lockDivisionGroupsAndGenerateFixtures(db, 'deti', {}, ADMIN);
      expect(await matchesOf(db, late)).toHaveLength((await membersOf(db, gs[1]!.id)).length - 1);
    }));

  it('DIV-014 AC3: without a group the move is refused and nothing changes', () =>
    withDb(async (db) => {
      await started(db);
      const late = await player(db, 'Rastislav Oravec');
      await expect(move(db, [late], 'deti')).rejects.toMatchObject(NO_GROUP);
      await expect(move(db, [late], 'deti', 'no-such-group')).rejects.toMatchObject({ status: 404, field: 'targetGroupId' });
      const other = await started(db, 'ini', 3);
      const before = await places(db);
      await expect(move(db, [late], 'deti', other.groups[0]!.id)).rejects.toMatchObject(NO_GROUP);
      expect((await row(db, late)).divisionId).not.toBe('deti');
      expect(await places(db)).toEqual(before);
    }));

  it('DIV-014 AC2, DIV-003: a category in stage pool takes the player without a group, and its start draws them', () =>
    withDb(async (db) => {
      const { groups: gs } = await started(db);
      await db.insert(divisions).values({ id: 'muzi', tournamentId: T, name: 'muzi', minAge: 18, maxAge: 99, sexRule: 'any' });
      const kid = await player(db, 'Rastislav Oravec');
      await expect(move(db, [kid], 'muzi', gs[0]!.id)).rejects.toMatchObject(NO_GROUP);
      await move(db, [kid], 'muzi');
      const adult = await player(db, 'Štefan Urban', { age: 30 });
      const drawn = await service.startDivision(db, 'muzi', {}, ADMIN);
      expect(drawn.memberships.map((m) => m.playerId).sort()).toEqual([kid, adult].sort());
    }));

  it('DIV-014 AC4, AC8: a player of the category without a group blocks the matches until placed; one with a group changes it', () =>
    withDb(async (db) => {
      const { groups: gs } = await started(db);
      // Moved in before #1527: stored in the category, in no group. Their mark was taken back since.
      const stuck = await player(db, 'Rastislav Oravec', { divisionId: 'deti', divisionManual: true, arrivedAt: null });
      await expect(service.lockDivisionGroupsAndGenerateFixtures(db, 'deti', {}, ADMIN)).rejects.toMatchObject({ status: 409, code: 'INVALID_STATE', field: 'playerId' });
      await move(db, [stuck], 'deti', gs[0]!.id);
      await expect(move(db, [stuck], 'deti', gs[0]!.id)).rejects.toMatchObject(NO_GROUP);
      await move(db, [stuck], 'deti', gs[1]!.id);
      const placed = await db.select().from(auditEntries).where(eq(auditEntries.what, 'division.place_player'));
      expect(placed).toHaveLength(2);
      expect(placed).toContainEqual(expect.objectContaining({
        before: expect.objectContaining({ divisionId: 'deti', groupId: gs[0]!.id }),
        after: expect.objectContaining({ divisionId: 'deti', groupId: gs[1]!.id }),
      }));
      expect(await membersOf(db, gs[0]!.id)).not.toContain(stuck);
      expect((await membersOf(db, gs[1]!.id)).at(-1)).toBe(stuck);
      await service.lockDivisionGroupsAndGenerateFixtures(db, 'deti', {}, ADMIN);
    }));

  it('DIV-014 AC6: one refused player refuses the whole selection', () =>
    withDb(async (db) => {
      const { groups: gs } = await started(db);
      const here = await player(db, 'Rastislav Oravec');
      const missing = await player(db, 'Štefan Urban', { arrivedAt: null });
      const before = await places(db);
      await expect(move(db, [here, missing], 'deti', gs[0]!.id)).rejects.toMatchObject({ status: 409, code: 'INVALID_STATE', field: 'arrived' });
      for (const status of ['withdrawn', 'waitlist', 'pending'] as const) {
        await db.update(players).set({ status }).where(eq(players.id, missing));
        await expect(move(db, [here, missing], 'deti', gs[0]!.id)).rejects.toMatchObject({ status: 400, code: 'VALIDATION_ERROR', field: 'playerId' });
      }
      expect(await places(db)).toEqual(before);
      expect((await row(db, here)).divisionId).toBeNull();
    }));

  it('DIV-014 AC6: a player who has played undoes the move of those handled before them', () =>
    withDb(async (db) => {
      const a = await started(db, 'a');
      await service.lockDivisionGroupsAndGenerateFixtures(db, 'a', {}, ADMIN);
      const b = await started(db, 'b');
      const [mover] = await membersOf(db, a.groups[0]!.id);
      const [played] = await membersOf(db, a.groups[1]!.id);
      const [m] = await matchesOf(db, played!);
      await db.update(matches).set({ status: 'completed', winnerId: played! }).where(eq(matches.id, m!.id));
      const before = await places(db);
      const count = (await matchesOf(db, mover!)).length;
      for (const order of [[mover!, played!], [played!, mover!]]) {
        await expect(move(db, order, 'b', b.groups[0]!.id)).rejects.toMatchObject({ status: 409, code: 'MATCH_LOCKED', field: 'playerId' });
      }
      expect(await places(db)).toEqual(before);
      expect(await matchesOf(db, mover!)).toHaveLength(count);
      expect((await row(db, mover!)).divisionId).toBe('a');
    }));

  it('DIV-014 AC7: every placed player has an audit entry with ids and no name; uneven groups only warn', () =>
    withDb(async (db) => {
      const { groups: gs } = await started(db);
      const late = [await player(db, 'Rastislav Oravec'), await player(db, 'Štefan Urban')];
      expect(await move(db, late, 'deti', gs[0]!.id)).toEqual({ movedCount: 2, unevenWarning: 'UNEVEN_GROUP_SIZES' });
      const entries = await db.select().from(auditEntries).where(eq(auditEntries.what, 'division.place_player'));
      expect(entries.map((e) => e.playerId).sort()).toEqual([...late].sort());
      for (const e of entries) {
        expect(e).toMatchObject({ who: ADMIN, before: { divisionId: null, groupId: null }, after: { divisionId: 'deti', groupId: gs[0]!.id } });
        expect(JSON.stringify([e.before, e.after])).not.toMatch(/Oravec|Urban/);
      }
    }));

  it('DIV-014 AC3, DIV-003 AC2: from a locked group the unplayed matches go and none is made yet; who has played stays', () =>
    withDb(async (db) => {
      const a = await started(db, 'a');
      await service.lockDivisionGroupsAndGenerateFixtures(db, 'a', {}, ADMIN);
      const b = await started(db, 'b');
      const [mover, played] = await membersOf(db, a.groups[0]!.id);
      await expect(move(db, [mover!], 'b')).rejects.toMatchObject(NO_GROUP);
      await move(db, [mover!], 'b', b.groups[0]!.id);
      expect((await membersOf(db, b.groups[0]!.id)).at(-1)).toBe(mover);
      expect(await matchesOf(db, mover!)).toHaveLength(0);
      const [m] = await matchesOf(db, played!);
      await db.update(matches).set({ status: 'completed', winnerId: played! }).where(eq(matches.id, m!.id));
      await expect(move(db, [played!], 'b', b.groups[0]!.id)).rejects.toMatchObject({ status: 409, code: 'MATCH_LOCKED', field: 'playerId' });
      await service.lockDivisionGroupsAndGenerateFixtures(db, 'b', {}, ADMIN);
      expect(await matchesOf(db, mover!)).toHaveLength((await membersOf(db, b.groups[0]!.id)).length - 1);
    }));

  it('DIV-014 AC5: once the matches have begun the player gets matches against the group; in playoffs or completed nobody is taken', () =>
    withDb(async (db) => {
      const { groups: gs } = await started(db);
      await service.lockDivisionGroupsAndGenerateFixtures(db, 'deti', {}, ADMIN);
      const [late, later] = [await player(db, 'Rastislav Oravec'), await player(db, 'Štefan Urban')];
      await expect(move(db, [late], 'deti')).rejects.toMatchObject(NO_GROUP);
      await move(db, [late], 'deti', gs[0]!.id);
      expect(await matchesOf(db, late)).toHaveLength((await membersOf(db, gs[0]!.id)).length - 1);
      for (const stage of ['playoffs', 'completed'] as const) {
        await db.update(divisions).set({ stage }).where(eq(divisions.id, 'deti'));
        await expect(move(db, [later], 'deti', gs[0]!.id)).rejects.toMatchObject({ status: 409, code: 'MATCH_LOCKED', field: 'targetGroupId' });
      }
    }));
});

describe('DIV-014 AC9 (#1527), BRK-002 AC4: "Všetci" stays everyone when a player is placed', () => {
  // The stored number of a one-group category of 6, and how many of the 7 advance after one more is placed.
  it.each([
    ['the usual 2 (everyone)', 2, false, 7],
    ['the usual 2 (everyone)', 2, true, 7],
    ['"Všetci" stored as 6', 6, false, 7],
    ['"Všetci" stored as 6', 6, true, 7],
    ['a smaller number, 4', 4, false, 4],
    ['a smaller number, 4', 4, true, 4],
  ])('DIV-014 AC9: %s (%i), groups locked %s: %i advance', (_label, count, lockFirst, advancing) =>
    withDb(async (db) => {
      const { groups: gs } = await started(db, 'deti', 6, { groupCount: 1 });
      if (count >= 4) await setQualifiersRule(db, 'deti', { mode: 'total', count }, ADMIN);
      const lock = () => service.lockDivisionGroupsAndGenerateFixtures(db, 'deti', {}, ADMIN);
      if (lockFirst) await lock();
      await move(db, [await player(db, 'Rastislav Oravec')], 'deti', gs[0]!.id);
      if (!lockFirst) await lock();
      const view = await getQualifiers(db, 'deti');
      expect(view.rule.count).toBe(advancing);
      const changed = await db.select().from(auditEntries).where(and(eq(auditEntries.what, 'division.qualifiers')));
      expect(changed).toHaveLength(count === 2 ? 0 : count === 6 ? 2 : 1);
    }));

  it('DIV-014 AC9: a club player, who cannot advance, does not raise the number', () =>
    withDb(async (db) => {
      const { groups: gs } = await started(db, 'deti', 6, { groupCount: 1 });
      await setQualifiersRule(db, 'deti', { mode: 'total', count: 6 }, ADMIN);
      await move(db, [await player(db, 'Rastislav Oravec', { clubPlayer: true })], 'deti', gs[0]!.id);
      expect((await getQualifiers(db, 'deti')).rule.count).toBe(6);
    }));

  it('DIV-014 AC9: the number of a category of several groups does not change', () =>
    withDb(async (db) => {
      const { groups: gs } = await started(db);
      await setQualifiersRule(db, 'deti', { mode: 'total', count: 8 }, ADMIN);
      await move(db, [await player(db, 'Rastislav Oravec')], 'deti', gs[0]!.id);
      expect((await db.select().from(divisions).where(eq(divisions.id, 'deti')))[0]!.qualifiersCount).toBe(8);
    }));
});
