import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { eq, inArray, sql } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import type { Db } from '../../../lib/db.js';
import { tournaments } from '../../tournament/schema.js';
import { players } from '../../registration/schema.js';
import { setArrived } from '../../registration/service.js';
import { auditEntries } from '../../audit/schema.js';
import { matches } from '../../scoring/schema.js';
import { divisions } from '../schema.js';
import { groups, groupMemberships } from '../group-schema.js';
import { createDivisionsRoutes } from '../routes.js';
import { createDivisionsService } from '../service.js';

// #1478: only present players (ADM-021) count in a category and start in it (DIV-001 item 7, DIV-004 items 3 and 6,
// DIV-012 item 2). Synthetic Slovak names (docs/05-slovak.md).

const T = 'present-t';
const ADMIN = 'admin@example.test';
const service = createDivisionsService();
const NAMES = ['Peter Novák', 'Ján Vlček', 'Martin Horváth', 'Tomáš Baláž', 'Jozef Kováč', 'Lukáš Varga', 'Michal Tóth', 'Marek Molnár', 'Pavol Szabó', 'Juraj Polák', 'Milan Hudák', 'Igor Šimko'];

async function withDb(run: (db: Db) => Promise<void>) {
  const { db, cleanup } = await createTestDatabase();
  try {
    await db.insert(tournaments).values({ id: T, name: 'Vianočný turnaj', date: '2026-12-29', venue: 'Trnava', status: 'Running', refereePinHash: 'dummyhash', registrationKeyHash: 'open' });
    await run(db);
  } finally {
    await cleanup();
  }
}

async function division(db: Db, id: string, minAge: number, maxAge: number, extra: Partial<typeof divisions.$inferInsert> = {}) {
  await db.insert(divisions).values({ id, tournamentId: T, name: id, minAge, maxAge, sexRule: 'any', groupSize: 3, ...extra });
}

async function player(db: Db, name: string, age: number, present: boolean, extra: Partial<typeof players.$inferInsert> = {}) {
  const id = randomUUID();
  await db.insert(players).values({ id, tournamentId: T, name, age, sex: 'M', status: 'active', source: 'qr', personalTokenHash: `h-${id}`, arrivedAt: present ? new Date() : null, ...extra });
  return id;
}

const row = async (db: Db, id: string) => (await db.select().from(players).where(eq(players.id, id)))[0]!;
const placesOf = async (db: Db, ids: string[]) => await db.select().from(groupMemberships).where(inArray(groupMemberships.playerId, ids));
const NOT_PRESENT = { status: 409, code: 'INVALID_STATE', field: 'arrived' };

async function twelve(db: Db) {
  const ids: string[] = [];
  for (const [i, name] of NAMES.entries()) ids.push(await player(db, name, 10, i < 9));
  return { present: ids.slice(0, 9), missing: ids.slice(9) };
}

/** Both ways a start runs (DIV-004 item 6: the rule holds for every one). */
const STARTS = [
  ['startDivision', (db: Db, id: string) => service.startDivision(db, id, {}, ADMIN)],
  ['updateDivisionStage', (db: Db, id: string) => service.updateDivisionStage(db, id, { stage: 'started' }, ADMIN)],
] as const;

describe.each(STARTS)('DIV-004 items 3 and 6 (#1478): only present players start, by %s', (_name, start) => {
  it('DIV-004 AC3, AC6: of 12 fitting players 9 are present: 9 are drawn, 3 are in no category and still active', () =>
    withDb(async (db) => {
      await division(db, 'deti', 0, 17);
      const { present, missing } = await twelve(db);
      await start(db, 'deti');
      const places = await placesOf(db, [...present, ...missing]);
      expect(places.map((p) => p.playerId).sort()).toEqual([...present].sort());
      for (const id of present) expect((await row(db, id)).divisionId).toBe('deti');
      for (const id of missing) expect(await row(db, id)).toMatchObject({ divisionId: null, status: 'active' });
    }));

  it('DIV-004 AC6: a held player who is not present loses the category, the manual mark and the group place', () =>
    withDb(async (db) => {
      await division(db, 'deti', 0, 17);
      const here: string[] = [];
      for (const name of NAMES.slice(0, 4)) here.push(await player(db, name, 10, true));
      const missing = await player(db, NAMES[4]!, 10, false, { divisionId: 'deti', divisionManual: true });
      await service.placePlayerInGroup(db, 'deti', { playerId: missing, groupNumber: 1 }, ADMIN);
      expect(await placesOf(db, [missing])).toHaveLength(1);
      await start(db, 'deti');
      expect(await row(db, missing)).toMatchObject({ divisionId: null, divisionManual: false, status: 'active' });
      expect(await placesOf(db, [missing])).toHaveLength(0);
      expect((await placesOf(db, here)).length).toBe(4);
    }));

  it('DIV-004 AC6: a mark taken back while the start runs leaves nobody in the started category without a group', () =>
    withDb(async (db) => {
      await division(db, 'deti', 0, 17);
      const ids: string[] = [];
      for (const name of NAMES.slice(0, 4)) ids.push(await player(db, name, 10, true));
      // The start stores the players after it read who is present; the trigger takes the marks back at that moment.
      await db.execute(sql`CREATE FUNCTION take_mark_back() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.arrived_at := NULL; RETURN NEW; END $$`);
      await db.execute(sql`CREATE TRIGGER take_mark_back BEFORE UPDATE OF division_id ON players FOR EACH ROW EXECUTE FUNCTION take_mark_back()`);
      await start(db, 'deti');
      expect((await row(db, ids[0]!)).arrivedAt).toBeNull();
      const stored = await db.select().from(players).where(eq(players.divisionId, 'deti'));
      expect(stored).toHaveLength(4);
      expect((await placesOf(db, ids)).map((p) => p.playerId).sort()).toEqual([...ids].sort());
    }));

  it('DIV-004 AC6: with nobody present the start is refused and nothing changes', () =>
    withDb(async (db) => {
      await division(db, 'deti', 0, 17);
      const held = await player(db, NAMES[0]!, 10, false, { divisionId: 'deti', divisionManual: true });
      await player(db, NAMES[1]!, 11, false);
      await expect(start(db, 'deti')).rejects.toMatchObject(NOT_PRESENT);
      expect((await db.select().from(divisions).where(eq(divisions.id, 'deti')))[0]).toMatchObject({ stage: 'pool', startTime: null });
      expect(await row(db, held)).toMatchObject({ divisionId: 'deti', divisionManual: true });
    }));

  it('DIV-004 AC6: a category with no player at all is refused too', () =>
    withDb(async (db) => {
      await division(db, 'deti', 0, 17);
      await expect(start(db, 'deti')).rejects.toMatchObject({ status: 400, code: 'VALIDATION_ERROR', field: 'divisionId' });
    }));
});

describe('ADM-021 item 8 (#1478): a player who is not present counts in no category', () => {
  it('DIV-001 AC7, DIV-004 AC6: group-sizes gives the count the start takes and names who is left out', () =>
    withDb(async (db) => {
      await division(db, 'deti', 0, 17);
      await division(db, 'muzi', 18, 99);
      const { present, missing } = await twelve(db);
      // Held here, but would count for the other category if present: released, not named.
      const elsewhere = await player(db, 'Rastislav Oravec', 30, false, { divisionId: 'deti' });
      await player(db, 'Štefan Urban', 10, false, { status: 'withdrawn' });
      const app = registerErrorHandlers(new Hono().route('/api/divisions', createDivisionsRoutes(db)));
      const sizes = (await (await app.request('/api/divisions/deti/group-sizes')).json()) as { playerCount: number; absent: Array<{ id: string; name: string }> };
      expect(sizes.playerCount).toBe(9);
      expect(sizes.absent.map((p) => p.id).sort()).toEqual([...missing].sort());
      expect(sizes.absent.map((p) => p.name).sort()).toEqual([...NAMES.slice(9)].sort());

      const started = await service.startDivision(db, 'deti', {}, ADMIN);
      expect(started.memberships).toHaveLength(sizes.playerCount);
      expect(present).toHaveLength(sizes.playerCount);
      expect((await row(db, elsewhere)).divisionId).toBeNull();
      const [entry] = await db.select().from(auditEntries).where(eq(auditEntries.what, 'division.start'));
      expect(entry!.after).toMatchObject({ takenCount: 9, releasedCount: 1, absentCount: 3 });
      for (const name of NAMES) expect(JSON.stringify(entry!.after)).not.toContain(name);
      expect((await service.getDivisionGroupSizes(db, 'deti')).absent).toEqual([]);
    }));

  it('ADM-021 AC8: a draw before the start takes present players only', () =>
    withDb(async (db) => {
      await division(db, 'deti', 0, 17);
      const here: string[] = [];
      for (const name of NAMES.slice(0, 3)) here.push(await player(db, name, 10, true, { divisionId: 'deti' }));
      const missing = await player(db, NAMES[3]!, 10, false, { divisionId: 'deti' });
      const drawn = await service.runDivisionDraw(db, 'deti', { seed: 1 }, ADMIN);
      expect(drawn.memberships.map((m) => m.playerId).sort()).toEqual([...here].sort());
      await db.update(players).set({ arrivedAt: null }).where(inArray(players.id, here));
      await expect(service.runDivisionDraw(db, 'deti', { seed: 1 }, ADMIN)).rejects.toMatchObject(NOT_PRESENT);
      expect((await row(db, missing)).divisionId).toBe('deti');
    }));

  it('DIV-004 AC6, DIV-012 AC3: a player ticked after the start is in no category and "Vytvoriť ďalšiu fázu" moves them', () =>
    withDb(async (db) => {
      await division(db, 'deti', 0, 17);
      const { missing } = await twelve(db);
      await service.startDivision(db, 'deti', {}, ADMIN);
      const late = missing[0]!;
      await setArrived(db, late, true, ADMIN, T);
      expect(await row(db, late)).toMatchObject({ divisionId: null, phase: 1 });
      await service.createNextPhase(db, T, ADMIN);
      expect((await row(db, late)).phase).toBe(2);
    }));

  it('ADM-021 Default: taking the mark back after the start changes no group, match or place, and a re-draw keeps the player', () =>
    withDb(async (db) => {
      await division(db, 'deti', 0, 17);
      const { present } = await twelve(db);
      await service.startDivision(db, 'deti', {}, ADMIN);
      const gone = present[0]!;
      await setArrived(db, gone, false, ADMIN, T);
      const drawn = await service.runDivisionDraw(db, 'deti', { seed: 5 }, ADMIN);
      expect(drawn.memberships.map((m) => m.playerId)).toContain(gone);

      const read = async () => ({
        places: (await db.select().from(groupMemberships)).map((m) => `${m.groupId}:${m.playerId}:${m.position}`).sort(),
        matches: (await db.select().from(matches)).map((m) => `${m.id}:${m.status}:${m.playerAId}:${m.playerBId}`).sort(),
      });
      await setArrived(db, gone, true, ADMIN, T);
      await service.lockDivisionGroupsAndGenerateFixtures(db, 'deti', {}, ADMIN);
      const before = await read();
      expect(before.matches.length).toBeGreaterThan(0);
      await setArrived(db, gone, false, ADMIN, T);
      expect(await read()).toEqual(before);
      expect((await row(db, gone)).divisionId).toBe('deti');
    }));

  it('DIV-004 AC6: a hand move into a started category is refused until the player is ticked; into one not started it is not', () =>
    withDb(async (db) => {
      await division(db, 'deti', 0, 17);
      await division(db, 'muzi', 18, 99);
      const { missing } = await twelve(db);
      await service.startDivision(db, 'deti', {}, ADMIN);
      const [late, second] = missing as [string, string];
      const here = await player(db, 'Rastislav Oravec', 30, true);
      // All or nothing: one missing player refuses the whole selection.
      await expect(service.movePlayersDivision(db, { playerIds: [here, late], targetDivisionId: 'deti' }, ADMIN)).rejects.toMatchObject(NOT_PRESENT);
      expect((await row(db, here)).divisionId).toBeNull();
      await service.movePlayersDivision(db, { playerIds: [second], targetDivisionId: 'muzi' }, ADMIN);
      expect((await row(db, second)).divisionId).toBe('muzi');
      await setArrived(db, late, true, ADMIN, T);
      const [group] = await db.select().from(groups).where(eq(groups.divisionId, 'deti'));
      await service.movePlayersDivision(db, { playerIds: [late], targetDivisionId: 'deti', targetGroupId: group!.id }, ADMIN);
      expect((await row(db, late)).divisionId).toBe('deti');
    }));

  it('DIV-004 AC6: a move into a locked group is refused the same way, and one inside the own category stays allowed', () =>
    withDb(async (db) => {
      await division(db, 'deti', 0, 17);
      const { present, missing } = await twelve(db);
      await service.startDivision(db, 'deti', {}, ADMIN);
      await service.lockDivisionGroupsAndGenerateFixtures(db, 'deti', {}, ADMIN);
      const [first, other] = await db.select().from(groups).where(eq(groups.divisionId, 'deti'));
      await expect(service.movePlayersDivision(db, { playerIds: [missing[0]!], targetDivisionId: 'deti', targetGroupId: first!.id }, ADMIN)).rejects.toMatchObject(NOT_PRESENT);
      const mover = (await placesOf(db, present)).find((p) => p.groupId === first!.id)!.playerId;
      await setArrived(db, mover, false, ADMIN, T);
      await service.movePlayersDivision(db, { playerIds: [mover], targetDivisionId: 'deti', targetGroupId: other!.id }, ADMIN);
      expect((await placesOf(db, [mover]))[0]!.groupId).toBe(other!.id);
    }));
});
