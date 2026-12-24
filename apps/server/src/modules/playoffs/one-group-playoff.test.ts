import { and, eq, isNotNull } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { divisions } from '../divisions/schema.js';
import { divisionsService } from '../divisions/service.js';
import { getPublicStandings } from '../public/service.js';
import { players } from '../registration/schema.js';
import { games, matches } from '../scoring/schema.js';
import { addGroup, addPlayers, beat, seedBase, withApp, type Ctx, type Db } from './helpers.test-util.js';
import { advanceDecidedMatches } from './service.js';

/**
 * #1498: the organiser chooses whether one group is followed by a bracket (DIV-005 items 4 to 6), and every eligible
 * player of such a group advances unless a number from 4 is set (BRK-002 item 4).
 */

const ADMIN = 'admin@example.test';
type Choice = 'on' | 'off' | null;

const choose = (db: Db, oneGroupPlayoff: Choice) => divisionsService.updateDivision(db, 'd1', { oneGroupPlayoff }, ADMIN);
const keysOf = (n: number, letter = 'a') => Array.from({ length: n }, (_, i) => `${letter}${i + 1}`);

/** One locked group of `n` players, every match played: the earlier player beats each later one 2-0. */
async function playedGroup(ctx: Ctx, n: number, opts: { count?: number; mode?: 'per_group' | 'total' } = {}) {
  await seedBase(ctx.db, opts);
  const p = await addPlayers(ctx.db, keysOf(n));
  const ids = keysOf(n).map((k) => p[k]!);
  await addGroup(ctx.db, 'ga', ids);
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) await beat(ctx.db, 'ga', ids[i]!, ids[j]!);
  return ids;
}

const preview = async (ctx: Ctx) => (await ctx.get('d1/bracket-preview')).body;
const placings = async (ctx: Ctx) => (await ctx.get('d1/placings')).body;
const stageOf = async (db: Db) => (await db.select().from(divisions).where(eq(divisions.id, 'd1')))[0]!.stage;
const stored = async (db: Db) =>
  Object.fromEntries(
    (await db.select({ id: players.id, place: players.finalPlacing }).from(players).where(and(eq(players.divisionId, 'd1'), isNotNull(players.finalPlacing))))
      .map((r) => [r.id, r.place]),
  );
const publicCut = async (db: Db) => (await getPublicStandings(db, {}))!.divisions[0]!.qualifiers;

describe('DIV-005 items 5 and 6: automatic, on and off', () => {
  // players: whether a bracket follows when automatic, on and off
  it.each([
    [3, false, false, false],
    [4, false, true, false],
    [5, false, true, false],
    [6, true, true, false],
    [8, true, true, false],
  ])('DIV-005 AC5, AC6, BRK-001 AC4: %i players in one group: automatic %s, on %s, off %s', async (n, automatic, on, off) => {
    await withApp(async (ctx) => {
      await playedGroup(ctx, n);
      for (const [choice, bracket] of [[null, automatic], ['on', on], ['off', off]] as const) {
        await choose(ctx.db, choice);
        const view = await preview(ctx);
        const final = await placings(ctx);
        if (bracket) {
          expect(view).toMatchObject({ canConfirm: true, blocker: null });
          expect(view.qualifiers).toHaveLength(n);
          expect(final).toMatchObject({ status: 'no_bracket', placings: [] });
        } else {
          expect(view).toMatchObject({ canConfirm: false, blocker: 'small_division' });
          expect(final).toMatchObject({ status: 'fixed', canComplete: true });
          const confirm = await ctx.send('POST', 'd1/bracket', { mode: 'byes', version: 'f'.repeat(32) });
          expect(confirm.res.status).toBe(409);
          expect(confirm.body).toMatchObject({ code: 'INVALID_STATE', field: 'small_division' });
          await expect(divisionsService.updateDivisionStage(ctx.db, 'd1', { stage: 'playoffs' }, ADMIN)).rejects.toMatchObject({
            status: 409, code: 'INVALID_STATE', field: 'stage',
          });
        }
      }
    });
  });

  it('DIV-005 AC6: 6 players of whom 3 are club players leave 3 eligible, so there is no bracket, also switched on', async () => {
    await withApp(async (ctx) => {
      const ids = await playedGroup(ctx, 6);
      for (const id of [ids[0]!, ids[2]!, ids[4]!]) await ctx.db.update(players).set({ clubPlayer: true }).where(eq(players.id, id));
      for (const choice of [null, 'on'] as const) {
        await choose(ctx.db, choice);
        expect((await preview(ctx)).blocker).toBe('small_division');
        const final = await placings(ctx);
        expect(final.placings.map((p: { place: number; playerId: string }) => [p.place, p.playerId])).toEqual([[1, ids[1]], [2, ids[3]], [3, ids[5]]]);
      }
    });
  });

  it('DIV-005 AC5 Default: the count is taken when asked: a withdrawal takes an automatic group of 6 to 5 and closes its bracket', async () => {
    await withApp(async (ctx) => {
      const ids = await playedGroup(ctx, 6);
      expect((await preview(ctx)).blocker).toBeNull();
      await ctx.db.update(players).set({ status: 'withdrawn' }).where(eq(players.id, ids[5]!));
      expect((await preview(ctx)).blocker).toBe('small_division');
      await choose(ctx.db, 'on');
      expect((await preview(ctx)).qualifiers).toHaveLength(5);
    });
  });

  it('DIV-005 AC4, BRK-002 AC4: with two groups the choice changes nothing', async () => {
    await withApp(async (ctx) => {
      await seedBase(ctx.db);
      const p = await addPlayers(ctx.db, [...keysOf(3), ...keysOf(3, 'b')]);
      // The groups differ in points, so no seed draw is needed.
      for (const [letter, points, step] of [['a', 3, 1], ['b', 5, 3]] as const) {
        const ids = keysOf(3, letter).map((k) => p[k]!);
        await addGroup(ctx.db, `g${letter}`, ids);
        for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) await beat(ctx.db, `g${letter}`, ids[i]!, ids[j]!, [[11, points + i * step], [11, points + i * step]]);
      }
      const automatic = await preview(ctx);
      expect(automatic).toMatchObject({ canConfirm: true, blocker: null });
      expect(automatic.qualifiers).toHaveLength(4);
      for (const choice of ['on', 'off'] as const) {
        await choose(ctx.db, choice);
        expect(await preview(ctx)).toEqual(automatic);
        expect((await ctx.get('d1/qualifiers')).body).toMatchObject({ rule: { mode: 'per_group', count: 2 }, everyone: false });
        expect((await ctx.send('PUT', 'd1/qualifiers-rule', { mode: 'per_group', count: 2 })).res.status).toBe(200);
      }
    });
  });
});

describe('BRK-002 item 4: who advances from one group', () => {
  it('BRK-002 AC4, BRK-006 AC1: on with 5 players all 5 advance, the bracket has byes and places 1 to 4 are fixed', async () => {
    await withApp(async (ctx) => {
      const ids = await playedGroup(ctx, 5);
      await choose(ctx.db, 'on');
      const view = await preview(ctx);
      expect(view.qualifiers.map((q: { playerId: string }) => q.playerId)).toEqual(ids);
      const confirm = await ctx.send('POST', 'd1/bracket', { mode: 'byes', version: view.version });
      expect(confirm.res.status).toBe(201);
      expect(await stageOf(ctx.db)).toBe('playoffs');
      // 5 players in a bracket of 8 places: one quarter-final is played, three players have a bye; then two semi-finals,
      // the final and the third-place match.
      expect(confirm.body.matchIds).toHaveLength(5);

      // The better group place wins every match, round after round.
      for (let step = 0; step < 6; step++) {
        const open = (await ctx.db.select().from(matches).where(and(eq(matches.divisionId, 'd1'), eq(matches.stage, 'playoff'))))
          .filter((m) => m.winnerId === null && m.playerAId && m.playerBId);
        if (open.length === 0) break;
        for (const m of open) {
          const aWins = ids.indexOf(m.playerAId!) < ids.indexOf(m.playerBId!);
          const [a, b] = aWins ? [11, 5] : [5, 11];
          await ctx.db.insert(games).values([1, 2].map((index) => ({ id: `${m.id}-${index}`, matchId: m.id, index, pointsA: a!, pointsB: b!, endedAt: new Date('2026-12-29T12:00:00Z') })));
          await ctx.db.update(matches).set({ status: 'completed', winnerId: aWins ? m.playerAId : m.playerBId }).where(eq(matches.id, m.id));
        }
        await ctx.db.transaction((tx) => advanceDecidedMatches(tx, 'current', ADMIN));
      }
      const final = await placings(ctx);
      expect(final).toMatchObject({ status: 'fixed', canComplete: true });
      expect(final.placings.map((p: { place: number }) => p.place)).toEqual([1, 2, 3, 4]);
      expect(final.placings[0].playerId).toBe(ids[0]);
    });
  });

  it.each(['per_group', 'total'] as const)('BRK-002 AC4: 8 players with 4 set (%s): 4 advance; 3 is refused (400 count) and changes nothing', async (mode) => {
    await withApp(async (ctx) => {
      const ids = await playedGroup(ctx, 8);
      await choose(ctx.db, 'on');
      expect((await ctx.send('PUT', 'd1/qualifiers-rule', { mode, count: 4 })).res.status).toBe(200);
      const refused = await ctx.send('PUT', 'd1/qualifiers-rule', { mode, count: 3 });
      expect(refused.res.status).toBe(400);
      expect(refused.body).toMatchObject({ code: 'VALIDATION_ERROR', field: 'count' });
      expect((await preview(ctx)).qualifiers.map((q: { playerId: string }) => q.playerId)).toEqual(ids.slice(0, 4));
      expect((await ctx.get('d1/qualifiers')).body).toMatchObject({ rule: { mode, count: 4 }, everyone: false });
      expect(await publicCut(ctx.db)).toMatchObject({ mode, count: 4, everyone: false, status: 'final', tied: [] });
    });
  });

  it('BRK-002 AC4 Default: a stored number under 4 or above the eligible players counts as everyone, with no cut line and no tie for the last spot', async () => {
    await withApp(async (ctx) => {
      const ids = await playedGroup(ctx, 7);
      await ctx.db.update(players).set({ clubPlayer: true }).where(eq(players.id, ids[6]!));
      for (const mode of ['per_group', 'total'] as const) {
        for (const count of [2, 3, 6, 7, 20]) {
          await ctx.db.update(divisions).set({ qualifiersMode: mode, qualifiersCount: count }).where(eq(divisions.id, 'd1'));
          const { body } = await ctx.get('d1/qualifiers');
          expect(body).toMatchObject({ status: 'settled', rule: { mode, count: 6 }, everyone: true, lastSpotTie: null });
          expect(body.qualifiers.map((q: { playerId: string }) => q.playerId)).toEqual(ids.slice(0, 6));
          const cut = await publicCut(ctx.db);
          expect(cut).toMatchObject({ mode, count: 6, everyone: true, status: 'final', tied: [] });
          expect(cut.qualified).toHaveLength(6);
        }
      }
    });
  });

  it('BRK-002 AC4: without a bracket the usual number under 4 is still accepted', async () => {
    await withApp(async (ctx) => {
      await playedGroup(ctx, 5);
      expect((await ctx.send('PUT', 'd1/qualifiers-rule', { mode: 'per_group', count: 3 })).res.status).toBe(200);
    });
  });
});

describe('BRK-002 items 1 and 4: after the confirmation the bracket decides', () => {
  it('BRK-002 AC4: a withdrawal during the playoffs changes neither the public number nor the missing or drawn cut line', async () => {
    // Everyone of 6 advanced; one withdrawn leaves 5, which automatic alone would read as no bracket.
    await withApp(async (ctx) => {
      const ids = await playedGroup(ctx, 6);
      const view = await preview(ctx);
      expect((await ctx.send('POST', 'd1/bracket', { mode: 'byes', version: view.version })).res.status).toBe(201);
      const before = await publicCut(ctx.db);
      expect(before).toMatchObject({ count: 6, everyone: true, status: 'final', qualified: [...ids].sort() });
      await ctx.db.update(players).set({ status: 'withdrawn' }).where(eq(players.id, ids[5]!));
      expect(await publicCut(ctx.db)).toEqual(before);
      expect((await ctx.get('d1/qualifiers')).body).toMatchObject({ status: 'confirmed', rule: { count: 6 }, everyone: true });
    });
    // 4 of 5 advanced: the line stays when one of the four withdraws.
    await withApp(async (ctx) => {
      const ids = await playedGroup(ctx, 5, { count: 4 });
      await choose(ctx.db, 'on');
      const view = await preview(ctx);
      expect((await ctx.send('POST', 'd1/bracket', { mode: 'byes', version: view.version })).res.status).toBe(201);
      const before = await publicCut(ctx.db);
      expect(before).toMatchObject({ count: 4, everyone: false, status: 'final', qualified: ids.slice(0, 4).sort() });
      await ctx.db.update(players).set({ status: 'withdrawn' }).where(eq(players.id, ids[3]!));
      expect(await publicCut(ctx.db)).toEqual(before);
    });
  });
});

describe('BRK-006 item 4: one group of any size without a bracket', () => {
  it('BRK-006 AC4, DIV-005 AC4: off with 8 players the standings are the final placings and the division completes; then the choice is closed', async () => {
    await withApp(async (ctx) => {
      const ids = await playedGroup(ctx, 8);
      await choose(ctx.db, 'off');
      const view = await placings(ctx);
      // Nobody goes through, so the public standings mark no one and draw no line, before and after the completion.
      const noCut = { everyone: false, status: 'none', qualified: [], tied: [] };
      expect(await publicCut(ctx.db)).toMatchObject(noCut);
      expect(view.placings.map((p: { place: number; playerId: string }) => [p.place, p.playerId])).toEqual([[1, ids[0]], [2, ids[1]], [3, ids[2]], [4, ids[3]]]);
      expect((await ctx.send('POST', 'd1/complete', { version: view.version })).res.status).toBe(200);
      expect(await stageOf(ctx.db)).toBe('completed');
      const places = { [ids[0]!]: 1, [ids[1]!]: 2, [ids[2]!]: 3, [ids[3]!]: 4 };
      expect(await stored(ctx.db)).toEqual(places);
      expect((await preview(ctx)).blocker).toBe('small_division');
      expect(await publicCut(ctx.db)).toMatchObject(noCut);

      await expect(choose(ctx.db, 'on')).rejects.toMatchObject({ status: 409, code: 'INVALID_STATE', field: 'oneGroupPlayoff' });
      expect(await stored(ctx.db)).toEqual(places);
    });
  });

  it('DIV-005 AC5 Default: switched on after the group stage is complete, the stored placings are cleared and the preview opens', async () => {
    await withApp(async (ctx) => {
      const ids = await playedGroup(ctx, 5);
      const view = await placings(ctx);
      await ctx.db.update(players).set({ finalPlacing: 1 }).where(eq(players.id, ids[0]!));
      await ctx.db.update(players).set({ finalPlacing: 2 }).where(eq(players.id, ids[1]!));

      await choose(ctx.db, 'on');
      expect(await stored(ctx.db)).toEqual({});
      expect(await preview(ctx)).toMatchObject({ canConfirm: true, blocker: null });
      // A completion the admin prepared before the switch is refused: the division now goes on to its bracket.
      const late = await ctx.send('POST', 'd1/complete', { version: view.version });
      expect(late.res.status).toBe(409);
      expect(late.body).toMatchObject({ code: 'INVALID_STATE', field: 'stage' });
    });
  });

  it('DIV-005 AC5: refused once the bracket is confirmed', async () => {
    await withApp(async (ctx) => {
      await playedGroup(ctx, 6);
      const view = await preview(ctx);
      expect((await ctx.send('POST', 'd1/bracket', { mode: 'byes', version: view.version })).res.status).toBe(201);
      for (const choice of ['off', 'on', null] as const) {
        await expect(choose(ctx.db, choice)).rejects.toMatchObject({ status: 409, code: 'INVALID_STATE', field: 'oneGroupPlayoff' });
      }
      expect(await stageOf(ctx.db)).toBe('playoffs');
    });
  });

  it('DIV-005 AC6: switching on with 3 players keeps the placings, since there is still no bracket', async () => {
    await withApp(async (ctx) => {
      const ids = await playedGroup(ctx, 3);
      await ctx.db.update(players).set({ finalPlacing: 1 }).where(eq(players.id, ids[0]!));
      await choose(ctx.db, 'on');
      expect(await stored(ctx.db)).toEqual({ [ids[0]!]: 1 });
    });
  });
});
