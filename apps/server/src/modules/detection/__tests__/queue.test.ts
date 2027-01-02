import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { divisions } from '../../divisions/schema.js';
import { groups, groupMemberships } from '../../divisions/group-schema.js';
import { deletePlayerData, playerVersion } from '../../registration/delete.js';
import { removeEventData } from '../../registration/event-data.js';
import { mergePlayers } from '../../registration/merge.js';
import { players } from '../../registration/schema.js';
import { addPlayerByHand, editPlayer, executeBulkImport } from '../../registration/service.js';
import { getOrCreateTournament, updateTournamentDetails } from '../../tournament/service.js';
import { tournaments } from '../../tournament/schema.js';
import { nudgeQueue, queueState, unqueue } from '../queue.js';
import { RegisterError } from '../register.js';
import { playerDetections, registrySearches } from '../schema.js';
import { detectionOf, harness, person, register } from './queue.test-util.js';

const SECOND = 1000;
const MINUTE = 60 * SECOND;

describe('the queue of the register checks', () => {
  let t: Awaited<ReturnType<typeof createTestDatabase>>;
  let tid: string;
  beforeEach(async () => {
    t = await createTestDatabase();
    tid = (await getOrCreateTournament(t.db)).id;
    await t.db.update(tournaments).set({ date: '2026-12-29' }).where(eq(tournaments.id, tid));
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await t.cleanup();
  });

  const state = async (id: string) => (await detectionOf(t.db, id))?.state;
  const waiting = async () => (await t.db.select().from(playerDetections).where(eq(playerDetections.state, 'waiting'))).length;
  const refuse = (reason: ConstructorParameters<typeof RegisterError>[0], retryAfterMs: number | null = null) => () => {
    throw new RegisterError(reason, retryAfterMs);
  };
  const player = async (id: string) => (await t.db.select().from(players).where(eq(players.id, id)))[0]!;
  /** The likely birth year is the year of registration less the age (DET-004), so a test that names birth years fixes that year. */
  const registeredIn2026 = (id: string) => t.db.update(players).set({ createdAt: new Date('2026-12-20T12:00:00Z') }).where(eq(players.id, id));

  describe('who is queued', () => {
    it('DET-001 AC1: a registration, an add by hand and an import queue each new player', async () => {
      const id = await register(t.db, 'Ján Vlček');
      const added = await addPlayerByHand(t.db, { name: 'Peter Novák', age: 40, sex: 'M' } as Parameters<typeof addPlayerByHand>[1]);
      await executeBulkImport(t.db, 'Jozef Hruška;31;M\nMária Kováčová;30;F', 'admin@example.test');
      expect(await waiting()).toBe(4);
      expect(await state(id)).toBe('waiting');
      expect(await state(added.player.id)).toBe('waiting');
    });

    it('DET-001 AC1: a new name is checked again and clears what was found and decided for the old one; age and sex queue nothing', async () => {
      const id = await register(t.db, 'Ján Vlček');
      await harness(t.db, [person('Vlček Ján')]).drive();
      await t.db.update(playerDetections).set({ decision: 'confirmed', decidedNumbers: ['1'], decidedAt: new Date(), licenceOverride: false }).where(eq(playerDetections.playerId, id));
      await editPlayer(t.db, id, { age: 37, sex: 'F' });
      expect(await detectionOf(t.db, id)).toMatchObject({ state: 'found', decision: 'confirmed' });
      await editPlayer(t.db, id, { name: 'Ján Vlček' });
      expect(await state(id)).toBe('found');
      await editPlayer(t.db, id, { name: 'Ján Hruška' });
      expect(await detectionOf(t.db, id)).toMatchObject({
        state: 'waiting', people: [], foundCount: 0, decision: null, decidedNumbers: [], decidedAt: null, checkedAt: null, licenceUntil: null, licenceActive: null,
        licenceOverride: false, // set by hand: it stays (DET-011 item 6)
      });
    });

    it('DET-011 AC4: a player whose automatic check is off is not queued by a new name, but the old result still goes', async () => {
      const id = await register(t.db, 'Ján Vlček');
      await harness(t.db, [person('Vlček Ján')]).drive();
      await t.db.update(playerDetections).set({ autoCheck: false }).where(eq(playerDetections.playerId, id));
      await editPlayer(t.db, id, { name: 'Ján Hruška' });
      expect(await detectionOf(t.db, id)).toMatchObject({ state: 'unchecked', people: [], autoCheck: false });
    });

    it('DET-001 AC6: while the check is off for the tournament nobody is queued and nobody who waits is searched', async () => {
      await register(t.db, 'Ján Vlček');
      await t.db.update(tournaments).set({ detectionOn: false }).where(eq(tournaments.id, tid));
      const later = await register(t.db, 'Peter Novák');
      expect(await detectionOf(t.db, later)).toBeUndefined();
      const h = harness(t.db, []);
      await h.drive();
      expect(h.asked).toEqual([]);
      expect(await waiting()).toBe(0);
    });

    it('DET-001 AC5: a player stored before the feature has no check and none is started for them', async () => {
      await t.db.insert(players).values({ tournamentId: tid, name: 'Jozef Hruška', age: 31, sex: 'M', personalTokenHash: 'old' });
      const h = harness(t.db, []);
      await h.drive();
      expect(h.asked).toEqual([]);
      expect(await t.db.select().from(playerDetections)).toEqual([]);
    });

    it('DET-001 Default: a withdrawn player is not searched, a waitlisted and a pending one are', async () => {
      const [gone, waitlisted, pending] = [await register(t.db, 'Ján Vlček'), await register(t.db, 'Peter Novák'), await register(t.db, 'Jozef Hruška')];
      for (const [id, status] of [[gone, 'withdrawn'], [waitlisted, 'waitlist'], [pending, 'pending']] as const) await t.db.update(players).set({ status }).where(eq(players.id, id));
      const h = harness(t.db, []);
      await h.drive();
      expect(h.asked.map((q) => q.term)).toEqual(['novak', 'hruska']);
      expect([await state(gone), await state(waitlisted), await state(pending)]).toEqual(['unchecked', 'none', 'none']);
    });

    it('DET-001 AC2: a sign-up, an import and an edit succeed also when the queue cannot be written, and no name is logged', async () => {
      const lines: string[] = [];
      vi.spyOn(process.stdout, 'write').mockImplementation((line) => {
        lines.push(String(line));
        return true;
      });
      const id = await register(t.db, 'Peter Novák');
      await t.db.execute(sql`ALTER TABLE player_detections RENAME TO away`);
      await register(t.db, 'Ján Vlček');
      await executeBulkImport(t.db, 'Jozef Hruška;31;M', 'admin@example.test');
      await editPlayer(t.db, id, { name: 'Peter Vlček' });
      expect((await t.db.select({ name: players.name }).from(players)).map((p) => p.name).sort()).toEqual(['Jozef Hruška', 'Ján Vlček', 'Peter Vlček']);
      const failed = lines.filter((line) => line.includes('detection queue failed'));
      expect(failed.length).toBeGreaterThanOrEqual(3);
      expect(failed.join('')).toContain('42P01');
      expect(failed.join('')).not.toMatch(/Vlček|Hruška|Novák/);
    });

    it('DET-005 AC4: a player who waits is not queued twice', async () => {
      const id = await register(t.db, 'Ján Vlček');
      await editPlayer(t.db, id, { name: 'Ján Vlk' });
      await editPlayer(t.db, id, { name: 'Ján Vlček' });
      const h = harness(t.db, [person('Vlček Ján')]);
      await h.drive();
      expect(h.asked.map((q) => q.term)).toEqual(['vlcek']);
    });
  });

  describe('results', () => {
    it('DET-005 AC1: found, no match, too many and a short name each have their state; a short name is never sent', async () => {
      const crowd = Array.from({ length: 241 }, (_, i) => person(`Vlček Ján Jozef${i}`));
      const [found, none, many, short] = [await register(t.db, 'Mária Kováčová', { sex: 'F' }), await register(t.db, 'Peter Novák'), await register(t.db, 'Ján Vlček'), await register(t.db, 'Hruška')];
      const h = harness(t.db, [...crowd, person('Kováčová Mária', { sex: 'F' })]);
      await h.drive();
      expect(await detectionOf(t.db, found)).toMatchObject({ state: 'found', reason: null, foundCount: 1, attempts: 0, nextAttemptAt: null });
      expect(await detectionOf(t.db, none)).toMatchObject({ state: 'none', reason: null, people: [] });
      expect(await detectionOf(t.db, many)).toMatchObject({ state: 'manual_review', reason: 'TOO_MANY' });
      expect(await detectionOf(t.db, short)).toMatchObject({ state: 'manual_review', reason: 'NAME_TOO_SHORT' });
      expect(h.asked.map((q) => q.term)).not.toContain('hruska');
      for (const id of [found, none, many, short]) expect((await detectionOf(t.db, id))!.checkedAt).toBeInstanceOf(Date);
    });

    it('DET-004 AC5, DET-006 Default: the people are kept in order with the sex that was asked, at most 10 of them', async () => {
      const id = await register(t.db, 'Sáša Vlček');
      await registeredIn2026(id);
      const namesakes = Array.from({ length: 12 }, (_, i) => person('Vlček Sáša', { birthYear: 1990 - i }));
      const woman = person('Vlček Sáša', { sex: 'F', number: '1' });
      const h = harness(t.db, [...namesakes, woman]);
      await h.drive();
      expect(h.asked.map((q) => [q.term, q.menOnly])).toEqual([['vlcek', false], ['vlcek', true]]);
      const row = (await detectionOf(t.db, id))!;
      expect(row.foundCount).toBe(13);
      expect(row.people).toHaveLength(10);
      expect(row.people.slice(0, 3).map((p) => [p.sex, p.birthYear])).toEqual([['M', 1990], ['M', 1989], ['F', 1990]]);
    });

    it('DET-010 AC3: the licence is that of the only or likely person, and follows an edited age and the date of the tournament', async () => {
      const id = await register(t.db, 'Ján Vlček', { age: 14 });
      await registeredIn2026(id);
      await harness(t.db, [person('Vlček Ján', { birthYear: 2011, licenceUntil: '2026-12-29' }), person('Vlček Ján', { birthYear: 1990, licenceUntil: '2020-06-30' })]).drive();
      expect(await detectionOf(t.db, id)).toMatchObject({ licenceUntil: '2026-12-29', licenceActive: true });
      await updateTournamentDetails(t.db, { date: '2026-12-30' }, 'admin@example.test', tid);
      expect(await detectionOf(t.db, id)).toMatchObject({ licenceUntil: '2026-12-29', licenceActive: false });
      await editPlayer(t.db, id, { age: 36 });
      expect(await detectionOf(t.db, id)).toMatchObject({ licenceUntil: '2020-06-30', licenceActive: false });
      await editPlayer(t.db, id, { age: 25 }); // born 2001 or 2000: 1990 and 2011 are equally far: nobody is ahead
      expect(await detectionOf(t.db, id)).toMatchObject({ licenceUntil: null, licenceActive: null });
    });

    it('DET-010 AC3: a licence without a readable date leaves both columns empty', async () => {
      const id = await register(t.db, 'Ján Vlček');
      await harness(t.db, [person('Vlček Ján', { licenceUntil: null })]).drive();
      expect(await detectionOf(t.db, id)).toMatchObject({ state: 'found', licenceUntil: null, licenceActive: null });
    });

    it('DET-005 AC3: a later failure keeps the people who were found before', async () => {
      const id = await register(t.db, 'Ján Vlček');
      await harness(t.db, [person('Vlček Ján')]).drive();
      const before = (await detectionOf(t.db, id))!;
      await t.db.delete(registrySearches);
      await t.db.update(playerDetections).set({ state: 'waiting', nextAttemptAt: new Date() });
      await harness(t.db, [], { fail: refuse('FORMAT_CHANGED') }).drive();
      expect(await detectionOf(t.db, id)).toMatchObject({ state: 'manual_review', reason: 'FORMAT_CHANGED', people: before.people, licenceUntil: before.licenceUntil });
    });

    it('DET-011 AC5: a player taken out of the queue is again what they were before', async () => {
      const [found, none, manual, fresh] = [await register(t.db, 'Ján Vlček'), await register(t.db, 'Peter Novák'), await register(t.db, 'Hruška'), await register(t.db, 'Mária Kováčová')];
      await t.db.delete(playerDetections).where(eq(playerDetections.playerId, fresh));
      await harness(t.db, [person('Vlček Ján')]).drive();
      await t.db.insert(playerDetections).values({ playerId: fresh });
      await t.db.update(playerDetections).set({ state: 'waiting', nextAttemptAt: new Date() });
      expect(await unqueue(t.db, sql`true`)).toBe(4);
      expect([await state(found), await state(none), await state(manual), await state(fresh)]).toEqual(['found', 'none', 'manual_review', 'unchecked']);
    });
  });

  describe('pace', () => {
    it('DET-003 AC1, DET-002 example: 150 players at once are asked one by one, 6 to 12 seconds apart, once per surname', async () => {
      const surnames = Array.from({ length: 90 }, (_, i) => `Hruška${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}`);
      await executeBulkImport(t.db, Array.from({ length: 150 }, (_, i) => `Jozef${i} ${surnames[i % 90]};31;M`).join('\n'), 'admin@example.test');
      expect(await waiting()).toBe(150);
      const h = harness(t.db, []);
      const started = h.clock.time;
      await h.drive();
      expect(await waiting()).toBe(0);
      expect(h.asked).toHaveLength(90);
      const pauses = h.asked.slice(1).map((q, i) => q.at - (h.asked[i]!.at + 1500));
      expect(Math.min(...pauses)).toBeGreaterThanOrEqual(6 * SECOND);
      expect(Math.max(...pauses)).toBeLessThanOrEqual(12 * SECOND);
      expect(new Set(pauses.map(Math.round)).size).toBeGreaterThan(20); // random, not one fixed pause
      // Another server may have lost the queue in the middle of a request, which ends within 10 seconds.
      expect(h.asked[0]!.at - started).toBeGreaterThanOrEqual(16 * SECOND);
    });

    it('DET-002 AC2: players with a surname that is known are finished without a request, also during a wait', async () => {
      await register(t.db, 'Ján Vlček');
      const h = harness(t.db, [person('Vlček Ján')], { fail: (_q, nth) => { if (nth === 2) throw new RegisterError('UNAVAILABLE'); } });
      await h.drive();
      await register(t.db, 'Peter Novák');
      await h.drive(2);
      const late = await register(t.db, 'Jozef Vlček');
      const result = await h.step();
      expect(await state(late)).toBe('none');
      expect(result).toMatchObject({ did: 'nothing', until: expect.any(Number) as number });
      expect(h.asked).toHaveLength(2);
    });

    it('DET-006 AC10: a nudge cuts the pause to 6 seconds after the last request, never shorter', async () => {
      await register(t.db, 'Ján Vlček');
      await register(t.db, 'Peter Novák');
      const h = harness(t.db, [], { random: () => 1 });
      await h.drive(1);
      expect(h.pace.readyAt() - h.clock.time).toBe(12 * SECOND);
      h.pace.hurry();
      h.pace.hurry();
      expect(h.pace.readyAt() - h.clock.time).toBe(6 * SECOND);
      await h.drive(2);
      expect(h.asked[1]!.at - (h.asked[0]!.at + 1500)).toBe(6 * SECOND);
      expect(h.pace.readyAt() - h.clock.time).toBe(12 * SECOND);
    });
  });

  describe('failures', () => {
    it('DET-003 AC3: without Retry-After the waits are 30 seconds, 2 and 8 minutes, each up to 25 % longer', async () => {
      for (const [random, factor] of [[() => 0, 1], [() => 1, 1.25]] as const) {
        const id = await register(t.db, 'Ján Vlček');
        const h = harness(t.db, [], { fail: refuse('UNAVAILABLE'), random });
        await h.drive();
        const gaps = h.asked.slice(1).map((q, i) => q.at - (h.asked[i]!.at + 1500));
        expect(gaps).toEqual([30 * SECOND * factor, 2 * MINUTE * factor, 8 * MINUTE * factor]);
        expect(await detectionOf(t.db, id)).toMatchObject({ state: 'manual_review', reason: 'UNAVAILABLE', attempts: 0 });
        await t.db.delete(players);
      }
    });

    it.each(['RATE_LIMITED', 'UNAVAILABLE', 'TIMEOUT'] as const)('DET-003 AC3: after %s the search is repeated and can still succeed', async (reason) => {
      const id = await register(t.db, 'Ján Vlček');
      const h = harness(t.db, [person('Vlček Ján')], { fail: (_q, nth) => { if (nth <= 3) throw new RegisterError(reason); } });
      await h.drive();
      expect(h.asked).toHaveLength(4);
      expect(await detectionOf(t.db, id)).toMatchObject({ state: 'found', attempts: 0, nextAttemptAt: null });
    });

    it('DET-003 AC3: Retry-After is obeyed by the whole queue, new players included', async () => {
      await register(t.db, 'Ján Vlček');
      await register(t.db, 'Peter Novák');
      const h = harness(t.db, [], { fail: (_q, nth) => { if (nth === 1) throw new RegisterError('RATE_LIMITED', 5 * MINUTE); } });
      await h.drive(1);
      await register(t.db, 'Jozef Hruška');
      expect(await queueState(t.db, new Date(h.clock.time))).toEqual({ state: 'waiting', until: new Date(h.clock.time + 5 * MINUTE) });
      const refused = h.clock.time;
      await h.drive();
      expect(h.asked).toHaveLength(4);
      expect(h.asked[1]!.at - refused).toBe(5 * MINUTE);
      expect(await waiting()).toBe(0);
    });

    it('DET-003 AC4: only the players of the search that failed for the last time are given up, all of them together', async () => {
      const [a, b, c] = [await register(t.db, 'Ján Vlček'), await register(t.db, 'Peter Vlček'), await register(t.db, 'Jozef Hruška')];
      const h = harness(t.db, [], { fail: (q) => { if (q.term === 'vlcek') throw new RegisterError('TIMEOUT'); } });
      await h.drive();
      expect([await state(a), await state(b), await state(c)]).toEqual(['manual_review', 'manual_review', 'none']);
      expect(h.asked.map((q) => q.term)).toEqual(['vlcek', 'vlcek', 'vlcek', 'vlcek', 'hruska']);
      await h.drive();
      expect(h.asked).toHaveLength(5); // not tried again by itself
    });

    it('DET-003 AC4: a Retry-After over 30 minutes gives these players up at once, and the others still wait that long', async () => {
      const a = await register(t.db, 'Ján Vlček');
      const b = await register(t.db, 'Jozef Hruška');
      const h = harness(t.db, [], { fail: (_q, nth) => { if (nth === 1) throw new RegisterError('RATE_LIMITED', 31 * MINUTE); } });
      await h.drive(1);
      const refused = h.clock.time;
      expect(await detectionOf(t.db, a)).toMatchObject({ state: 'manual_review', reason: 'RATE_LIMITED' });
      // A new worker, as after a restart, knows the wait too.
      const next = harness(t.db, [], { clock: h.clock });
      await next.drive();
      expect(next.asked.map((q) => q.at - refused)).toEqual([31 * MINUTE]);
      expect(await state(b)).toBe('none');
    });

    it.each(['REFUSED', 'SESSION_EXPIRED'] as const)('DET-003 AC5: %s stops the whole queue, also after a restart and for new players, until a person asks', async (reason) => {
      const a = await register(t.db, 'Ján Vlček');
      const h = harness(t.db, [], { fail: refuse(reason) });
      await h.drive();
      expect(h.asked).toHaveLength(1);
      const b = await register(t.db, 'Peter Novák');
      const next = harness(t.db, [], { clock: h.clock });
      await next.drive();
      expect(next.asked).toEqual([]);
      expect([await state(a), await state(b)]).toEqual(['waiting', 'waiting']);
      expect(await queueState(t.db, new Date(h.clock.time))).toEqual({ state: 'stopped' });
      expect(h.lines).toMatchObject([{ msg: 'detection queue stopped', reason }]);

      await nudgeQueue(t.db);
      expect(await queueState(t.db, new Date(h.clock.time))).toEqual({ state: 'running' });
      await next.drive();
      expect([await state(a), await state(b)]).toEqual(['none', 'none']);
    });

    it('DET-003 AC5: the stop does not depend on the player who met it: withdrawn, deleted, renamed or deleted in the middle', async () => {
      const cases: Array<(id: string) => Promise<unknown>> = [
        (id) => t.db.update(players).set({ status: 'withdrawn' }).where(eq(players.id, id)),
        async (id) => deletePlayerData(t.db, id, playerVersion((await player(id)).updatedAt)),
        (id) => editPlayer(t.db, id, { name: 'Vlček' }),
      ];
      for (const leave of cases) {
        const id = await register(t.db, 'Ján Vlček');
        const h = harness(t.db, [], { fail: refuse('REFUSED') });
        await h.drive();
        await leave(id);
        await register(t.db, 'Peter Novák');
        const next = harness(t.db, [], { clock: h.clock });
        await next.drive();
        expect(next.asked).toEqual([]);
        expect((await queueState(t.db, new Date(h.clock.time))).state).toBe('stopped');
        await nudgeQueue(t.db);
        await t.db.delete(players);
      }
      const id = await register(t.db, 'Ján Vlček');
      const h = harness(t.db, [], { during: async () => { await deletePlayerData(t.db, id, playerVersion((await player(id)).updatedAt)); throw new RegisterError('REFUSED'); } });
      await h.drive();
      await register(t.db, 'Peter Novák');
      expect((await queueState(t.db, new Date(h.clock.time))).state).toBe('stopped');
    });

    it('DET-003 AC3: a wait outlives the player who met it and the removal of the event data', async () => {
      const id = await register(t.db, 'Ján Vlček');
      const h = harness(t.db, [], { fail: refuse('RATE_LIMITED', 20 * MINUTE) });
      await h.drive(1);
      const refused = h.clock.time;
      await deletePlayerData(t.db, id, playerVersion((await player(id)).updatedAt));
      await t.db.update(tournaments).set({ status: 'Completed' }).where(eq(tournaments.id, tid));
      await t.db.update(divisions).set({ stage: 'completed' });
      await removeEventData(t.db, 'admin@example.test', { tournamentId: tid });
      await register(t.db, 'Peter Novák');
      const next = harness(t.db, [], { clock: h.clock });
      await next.drive();
      expect(next.asked.map((q) => q.at - refused)).toEqual([20 * MINUTE]);
    });

    it('DET-003 AC4: the repeats are counted for each search, so the second search of a player has all of its own', async () => {
      const id = await register(t.db, 'Sáša Vlček');
      const people = [person('Vlček Sáša'), person('Vlček Sáša', { sex: 'F' })];
      const h = harness(t.db, people, { fail: (_q, nth) => { if ([1, 2, 3, 5, 6, 7].includes(nth)) throw new RegisterError('UNAVAILABLE'); }, random: () => 0 });
      await h.drive();
      expect(h.asked.map((q) => q.menOnly)).toEqual([false, false, false, false, true, true, true, true]);
      expect(h.asked[5]!.at - (h.asked[4]!.at + 1500)).toBe(30 * SECOND);
      expect(await state(id)).toBe('found');
    });

    it('DET-003 AC3, AC5: a refusal that cannot be stored is remembered and stored before anything else is asked', async () => {
      await register(t.db, 'Ján Vlček');
      const memory = { hold: null as Date | 'stopped' | null };
      const h = harness(t.db, [], { memory, during: async () => { await t.db.execute(sql`ALTER TABLE registry_searches RENAME TO away`); throw new RegisterError('REFUSED'); } });
      await expect(h.drive()).rejects.toThrow();
      await t.db.execute(sql`ALTER TABLE away RENAME TO registry_searches`);
      const next = harness(t.db, [], { memory, clock: h.clock });
      await next.drive();
      expect(next.asked).toEqual([]);
      expect((await queueState(t.db, new Date(h.clock.time))).state).toBe('stopped');
      expect(memory.hold).toBeNull();
    });

    it('DET-001 AC1: a player renamed just when the search fails for the last time is still checked under the new name', async () => {
      const id = await register(t.db, 'Ján Vlček');
      const h = harness(t.db, [person('Novák Ján')], {
        during: async (q) => {
          if (q.term !== 'vlcek') return;
          await editPlayer(t.db, id, { name: 'Ján Novák' });
          throw new RegisterError('FORMAT_CHANGED');
        },
      });
      await h.drive();
      expect(await state(id)).toBe('found');
    });

    it('DET-001 AC2: an edited age is stored also when the licence cannot be renewed', async () => {
      const id = await register(t.db, 'Ján Vlček');
      await t.db.execute(sql`ALTER TABLE player_detections RENAME TO away`);
      await editPlayer(t.db, id, { age: 40 });
      expect((await player(id)).age).toBe(40);
    });

    it('DET-006 AC10: a nudge does not cut a wait after 429 or 5xx short', async () => {
      await register(t.db, 'Ján Vlček');
      const h = harness(t.db, [], { fail: (_q, nth) => { if (nth === 1) throw new RegisterError('RATE_LIMITED', 5 * MINUTE); } });
      await h.drive(1);
      const refused = h.clock.time;
      h.pace.hurry();
      await nudgeQueue(t.db);
      await h.drive();
      expect(h.asked[1]!.at - refused).toBe(5 * MINUTE);
    });

    it('DET-003 AC9: a restart in the middle loses nobody and asks nothing twice', async () => {
      for (const name of ['Ján Vlček', 'Peter Novák', 'Jozef Hruška', 'Mária Kováčová']) await register(t.db, name);
      const first = harness(t.db, []);
      await first.drive(2);
      const second = harness(t.db, [], { clock: first.clock });
      await second.drive();
      expect([...first.asked, ...second.asked].map((q) => q.term)).toEqual(['vlcek', 'novak', 'hruska', 'kovacova']);
      expect(await waiting()).toBe(0);
    });

    it('DET-009 AC7: no line of the worker holds a name, a word or a number', async () => {
      await register(t.db, 'Ján Vlček');
      const h = harness(t.db, [person('Vlček Ján')], { fail: refuse('REFUSED') });
      await h.drive();
      expect(JSON.stringify(h.lines)).not.toMatch(/vl[cč]ek|ján|70\d{4}/i);
    });
  });

  describe('removal of data', () => {
    const everything = async () => JSON.stringify([await t.db.select().from(playerDetections), await t.db.select().from(registrySearches)]);

    async function withResult(name: string) {
      const id = await register(t.db, name);
      await harness(t.db, [person('Vlček Ján'), person('Novák Peter')]).drive();
      expect(await state(id)).toBe('found');
      return id;
    }

    it('DET-009 AC6, PRV-004 AC4: deleting a player removes the detection and the searches of their name, in both modes', async () => {
      const kept = await withResult('Ján Vlček');
      const removed = await withResult('Peter Novák');
      await t.db.insert(registrySearches).values({ word: 'vlcek jan', foundCount: 0, fetchedAt: new Date(), expiresAt: new Date(Date.now() + MINUTE) });
      await t.db.insert(divisions).values({ id: 'd1', tournamentId: tid, name: 'Muži' });
      await t.db.insert(groups).values({ id: 'g1', divisionId: 'd1', name: 'A' });
      await t.db.insert(groupMemberships).values({ id: 'm1', groupId: 'g1', playerId: kept, position: 1 });
      expect(await deletePlayerData(t.db, kept, playerVersion((await player(kept)).updatedAt))).toMatchObject({ mode: 'anonymised' });
      expect(await detectionOf(t.db, kept)).toBeUndefined();
      expect(await everything()).not.toMatch(/vl[cč]ek/i);
      expect(await everything()).toContain('Novák'); // the other player keeps theirs
      expect(await deletePlayerData(t.db, removed, playerVersion((await player(removed)).updatedAt))).toMatchObject({ mode: 'removed' });
      expect(await everything()).toBe('[[],[]]');
    });

    it('DET-009 AC6: a player deleted while their search is on its way leaves nothing behind', async () => {
      const id = await register(t.db, 'Ján Vlček');
      const h = harness(t.db, [person('Vlček Ján')], {
        during: async () => void (await deletePlayerData(t.db, id, playerVersion((await player(id)).updatedAt))),
      });
      await h.drive();
      expect(h.asked).toHaveLength(1);
      expect(await everything()).toBe('[[],[]]');
    });

    it('DET-009 AC6: the searches of an earlier name go with the new one, so a later deletion leaves none of them', async () => {
      const id = await register(t.db, 'Ján Vlček');
      const people = [person('Vlček Ján'), person('Novák Ján')];
      await harness(t.db, people).drive();
      await editPlayer(t.db, id, { name: 'Ján Novák' });
      expect((await t.db.select().from(registrySearches)).map((r) => r.word)).toEqual([]);
      await harness(t.db, people).drive();
      // The same two words the other way round: the answer for "novak" is kept, and only the new last word is asked.
      await editPlayer(t.db, id, { name: 'NOVÁK Ján' });
      const h = harness(t.db, people);
      await h.drive();
      expect(h.asked.map((q) => q.term)).toEqual(['jan']);
      await deletePlayerData(t.db, id, playerVersion((await player(id)).updatedAt));
      expect(await everything()).toBe('[[],[]]');
    });

    it('DET-001 AC1: a player renamed while their search is on its way is checked under the new name only', async () => {
      const id = await register(t.db, 'Ján Vlček');
      const h = harness(t.db, [person('Vlček Ján'), person('Novák Ján')], {
        during: async (q) => { if (q.term === 'vlcek') await editPlayer(t.db, id, { name: 'Ján Novák' }); },
      });
      await h.drive();
      expect(h.asked.map((q) => q.term)).toEqual(['vlcek', 'novak']);
      expect((await detectionOf(t.db, id))!.people.map((p) => p.name)).toEqual(['Novák Ján']);
      expect(await everything()).not.toMatch(/vl[cč]ek/i);
    });

    it('DET-009 AC5, PRV-003 AC5: removing the event data removes every detection of the tournament and the whole cache', async () => {
      await withResult('Ján Vlček');
      await t.db.insert(tournaments).values({ id: 'other', name: 'Iný', date: '2027-01-10', venue: 'Košice', refereePinHash: 'h' });
      const [other] = await t.db.insert(players).values({ tournamentId: 'other', name: 'Peter Novák', personalTokenHash: 'x' }).returning();
      await t.db.insert(playerDetections).values({ playerId: other!.id, state: 'none' });
      await t.db.update(tournaments).set({ status: 'Completed' }).where(eq(tournaments.id, tid));
      await t.db.update(divisions).set({ stage: 'completed' });
      await removeEventData(t.db, 'admin@example.test', { tournamentId: tid });
      expect((await t.db.select().from(playerDetections)).map((d) => d.playerId)).toEqual([other!.id]);
      expect(await t.db.select().from(registrySearches)).toEqual([]);
    });

    it('DET-009 AC6: a merge removes the detection of the deleted record and keeps the other one', async () => {
      const keep = await withResult('Ján Vlček');
      const remove = await register(t.db, 'Ján Vlček');
      await harness(t.db, []).drive();
      expect(await state(remove)).toBe('found');
      await mergePlayers(t.db, keep, remove);
      expect((await t.db.select().from(playerDetections)).map((d) => d.playerId)).toEqual([keep]);
    });
  });
});
