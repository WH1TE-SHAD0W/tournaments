import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, it, expect, vi } from 'vitest';
import { drawTie, MAX_SEED } from '@tournaments/rules';
import { createTestDatabase } from '../../lib/test-db.js';
import { createApp } from '../../app.js';
import { divisions } from '../divisions/schema.js';
import { players } from '../registration/schema.js';
import { games, matches } from '../scoring/schema.js';
import { auditEntries } from '../audit/schema.js';
import { readStoredDraws } from './drawStore.js';
import { addGroup, addPlayers, beat, pendingMatch, seedBase, signIn, symmetricGroup, withApp, type Db, type Sets } from './helpers.test-util.js';

/** Set while the request under test runs (BRK-002 AC1 query count). */
const inRequest = new AsyncLocalStorage<true>();
const ids = (qs: Array<{ playerId: string }>) => qs.map((q) => q.playerId);
const seeds = (body: { qualifiers: Array<{ seed: number }> }) => body.qualifiers.map((q) => q.seed);
const storedDraws = async (db: Db) => {
  const [row] = await db.select().from(divisions).where(eq(divisions.id, 'd1'));
  const read = readStoredDraws(row!.tieDraw);
  if (!read.ok) throw new Error('tie_draw cannot be read');
  return read.draws;
};

/** Two groups of three with A's results better than B's, so the order across groups is decided by results. */
async function twoClearGroups(db: Db) {
  const p = await addPlayers(db, ['a1', 'a2', 'a3', 'b1', 'b2', 'b3']);
  await addGroup(db, 'ga', [p.a1!, p.a2!, p.a3!]);
  await addGroup(db, 'gb', [p.b1!, p.b2!, p.b3!]);
  const a: Sets = [[11, 2], [11, 2]];
  await beat(db, 'ga', p.a1!, p.a2!, a); await beat(db, 'ga', p.a1!, p.a3!, a); await beat(db, 'ga', p.a2!, p.a3!, [[11, 3], [11, 3]]);
  await beat(db, 'gb', p.b1!, p.b2!, [[11, 7], [11, 7]]); await beat(db, 'gb', p.b1!, p.b3!, [[11, 7], [11, 7]]); await beat(db, 'gb', p.b2!, p.b3!, [[11, 9], [11, 9]]);
  return p;
}

describe('BRK-002 AC1: qualifiers per group and for the division', () => {
  it('BRK-002 AC1: per group (default 2) lists group winners then runners-up in seed order, with the cut line per group', async () => {
    await withApp(async ({ db, get }) => {
      await seedBase(db);
      const p = await twoClearGroups(db);
      const { res, body } = await get('d1/qualifiers');
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(body).toMatchObject({ status: 'settled', complete: true, qualifiersFinal: true, seedsFinal: true, rule: { mode: 'per_group', count: 2 } });
      expect(body.qualifiers.map((q: { playerId: string; position: number; seed: number }) => [q.playerId, q.position, q.seed])).toEqual([
        [p.a1, 1, 1], [p.b1, 1, 2], [p.a2, 2, 3], [p.b2, 2, 4],
      ]);
      expect(body.cutLine.total).toBe(4);
      expect(body.cutLine.groups.map((g: { groupId: string; qualifying: number; size: number }) => [g.groupId, g.size, g.qualifying])).toEqual([['ga', 3, 2], ['gb', 3, 2]]);
      expect(body.seedTies).toEqual([]);
    });
  });

  it('BRK-002 AC1: a division total fills positions in order; the cut line per group follows the qualifiers', async () => {
    await withApp(async ({ db, get }) => {
      await seedBase(db, { mode: 'total', count: 3 });
      const p = await twoClearGroups(db);
      const { body } = await get('d1/qualifiers');
      expect(body.status).toBe('settled');
      expect(ids(body.qualifiers)).toEqual([p.a1, p.b1, p.a2]);
      expect(body.cutLine.total).toBe(3);
      expect(body.cutLine.groups.map((g: { qualifying: number }) => g.qualifying)).toEqual([2, 1]);
    });
  });

  it('BRK-002 AC1 / RUL-009 AC2: uneven groups compare a position ignoring results against the last-placed of the larger group', async () => {
    await withApp(async ({ db, get }) => {
      await seedBase(db, { mode: 'total', count: 2 });
      const p = await addPlayers(db, ['a1', 'a2', 'a3', 'b1', 'b2', 'b3', 'b4']);
      await addGroup(db, 'ga', [p.a1!, p.a2!, p.a3!]);
      await addGroup(db, 'gb', [p.b1!, p.b2!, p.b3!, p.b4!]);
      // A1 wins two matches 4-0 in sets; B1 wins three. With B4 counted B1 would lead on set difference
      // (+6 against +4); without the match against the last-placed B4 both have +4 and A1's points decide.
      await beat(db, 'ga', p.a1!, p.a2!, [[11, 2], [11, 2]]); await beat(db, 'ga', p.a1!, p.a3!, [[11, 2], [11, 2]]); await beat(db, 'ga', p.a2!, p.a3!);
      await beat(db, 'gb', p.b1!, p.b2!); await beat(db, 'gb', p.b1!, p.b3!); await beat(db, 'gb', p.b1!, p.b4!);
      await beat(db, 'gb', p.b2!, p.b3!); await beat(db, 'gb', p.b2!, p.b4!); await beat(db, 'gb', p.b3!, p.b4!);
      const { body } = await get('d1/qualifiers');
      expect(body.status).toBe('settled');
      expect(ids(body.qualifiers)).toEqual([p.a1, p.b1]);
    });
  });

  it('BRK-002 AC1 / RUL-014: a walkover counts the sets needed and no points, a retirement counts as a finished match', async () => {
    await withApp(async ({ db, get }) => {
      await seedBase(db, { mode: 'per_group', count: 1 });
      const p = await addPlayers(db, ['a1', 'a2', 'a3', 'b1', 'b2', 'b3']);
      await addGroup(db, 'ga', [p.a1!, p.a2!, p.a3!]);
      await addGroup(db, 'gb', [p.b1!, p.b2!, p.b3!]);
      // A1 wins both by walkover: 4-0 in sets, no points. B1 wins both on court: 4-0 in sets and +12 points,
      // so B1 is first. B3 beats B2 by retirement, which finishes B's last match.
      await beat(db, 'ga', p.a1!, p.a2!, [], 'walkover'); await beat(db, 'ga', p.a1!, p.a3!, [], 'walkover'); await beat(db, 'ga', p.a2!, p.a3!);
      await beat(db, 'gb', p.b1!, p.b2!, [[11, 8], [11, 8]]); await beat(db, 'gb', p.b1!, p.b3!, [[11, 8], [11, 8]]);
      await beat(db, 'gb', p.b3!, p.b2!, [[11, 6], [4, 7]], 'retired');
      const { body } = await get('d1/qualifiers');
      expect(body.complete).toBe(true);
      expect(body.status).toBe('settled');
      expect(ids(body.qualifiers)).toEqual([p.b1, p.a1]);
    });
  });

  it('BRK-002 Default / DIV-009: a withdrawn player takes no place; the next moves up, he still counts for the group size', async () => {
    await withApp(async ({ db, get }) => {
      await seedBase(db, { mode: 'per_group', count: 2 });
      const p = await addPlayers(db, ['a1', 'a3', 'a4']);
      const w = await addPlayers(db, ['a2'], 'withdrawn');
      await addGroup(db, 'ga', [p.a1!, w.a2!, p.a3!, p.a4!]);
      await beat(db, 'ga', p.a1!, w.a2!); await beat(db, 'ga', p.a1!, p.a3!); await beat(db, 'ga', p.a1!, p.a4!);
      await beat(db, 'ga', w.a2!, p.a3!); await beat(db, 'ga', w.a2!, p.a4!); await beat(db, 'ga', p.a3!, p.a4!);
      const { body } = await get('d1/qualifiers');
      expect(body.status).toBe('settled');
      expect(body.qualifiers.map((q: { playerId: string; position: number }) => [q.playerId, q.position])).toEqual([[p.a1, 1], [p.a3, 2]]);
      expect(body.cutLine.groups[0]).toMatchObject({ size: 4, qualifying: 2 });
    });
  });

  it('BRK-002 Default / DIV-009 AC2: walkovers against a withdrawn player count; in a total the withdrawal can create a tie', async () => {
    await withApp(async ({ db, get }) => {
      await seedBase(db, { mode: 'total', count: 2 });
      const a = await addPlayers(db, ['a2', 'a3']);
      const w = await addPlayers(db, ['a1'], 'withdrawn');
      const b = await addPlayers(db, ['b1', 'b2', 'b3']);
      await addGroup(db, 'ga', [w.a1!, a.a2!, a.a3!]);
      await addGroup(db, 'gb', [b.b1!, b.b2!, b.b3!]);
      // A1 withdrew before playing: his two matches are walkovers for A2 and A3. A2 also beat A3 11-5 11-5.
      // B1 beat B2 11-5 11-5 and B3 did not show up (a walkover). Nobody is left out (both groups have 3 players).
      await beat(db, 'ga', a.a2!, w.a1!, [], 'walkover'); await beat(db, 'ga', a.a3!, w.a1!, [], 'walkover'); await beat(db, 'ga', a.a2!, a.a3!);
      await beat(db, 'gb', b.b1!, b.b2!); await beat(db, 'gb', b.b1!, b.b3!, [], 'walkover'); await beat(db, 'gb', b.b2!, b.b3!);
      const { body } = await get('d1/qualifiers');
      expect(body.status).toBe('seed_draw_pending');
      expect(ids(body.qualifiers).sort()).toEqual([a.a2, b.b1].sort());
      expect(body.seedTies).toHaveLength(1);
    });
  });

  it('BRK-002 Default: a withdrawal removes a tie inside a group, and a whole group withdrawn sends nobody', async () => {
    await withApp(async ({ db, get }) => {
      await seedBase(db, { mode: 'per_group', count: 1, tieDecider: 'sets_diff' });
      const p = await addPlayers(db, ['x', 'w', 'y']);
      const a = await addPlayers(db, ['a']);
      await addGroup(db, 'ga', [a.a!, p.x!, p.w!, p.y!]);
      // a > x > w > a, every set 11-5, and each of them beats y: a, x and w are level on every criterion (RUL-008), a tie at the top
      await beat(db, 'ga', a.a!, p.x!); await beat(db, 'ga', p.x!, p.w!); await beat(db, 'ga', p.w!, a.a!);
      await beat(db, 'ga', p.x!, p.y!); await beat(db, 'ga', p.w!, p.y!);
      const ymatch = await beat(db, 'ga', a.a!, p.y!);
      const before = (await get('d1/qualifiers')).body;
      expect(before.status).toBe('ties_to_settle');
      expect(before.groupTies[0]).toMatchObject({ positionFrom: 1, positionTo: 3, heldBack: true });
      // A withdraws: his match against Y becomes a walkover for Y, and the tie at the top is gone: X beat W, so X goes through
      await db.update(players).set({ status: 'withdrawn' }).where(eq(players.id, a.a!));
      await db.update(matches).set({ status: 'walkover', winnerId: p.y! }).where(eq(matches.id, ymatch));
      await db.delete(games).where(eq(games.matchId, ymatch));
      const after = (await get('d1/qualifiers')).body;
      expect(after.status).toBe('settled');
      expect(ids(after.qualifiers)).toEqual([p.x]);
      expect(after.groupTies).toEqual([]);
    });
    await withApp(async ({ db, get }) => {
      await seedBase(db, { mode: 'per_group', count: 1 });
      const w = await addPlayers(db, ['c1', 'c2'], 'withdrawn');
      const p = await addPlayers(db, ['a1', 'a2', 'a3']);
      await addGroup(db, 'gc', [w.c1!, w.c2!]);
      await beat(db, 'gc', w.c1!, w.c2!);
      await symmetricGroup(db, 'ga', [p.a1!, p.a2!, p.a3!]);
      const { body } = await get('d1/qualifiers');
      expect(ids(body.qualifiers)).toEqual([p.a1]);
      expect(body.cutLine.groups.map((g: { groupId: string; size: number; qualifying: number }) => [g.groupId, g.size, g.qualifying])).toEqual([['ga', 3, 1], ['gc', 2, 0]]);
    });
  });

  it('BRK-002 Default: once the bracket is confirmed the answer says so and recomputes nothing', async () => {
    await withApp(async ({ db, get }) => {
      await seedBase(db, { mode: 'per_group', count: 1 });
      const w = await addPlayers(db, ['c1', 'c2'], 'withdrawn');
      await addGroup(db, 'gc', [w.c1!, w.c2!]);
      await beat(db, 'gc', w.c1!, w.c2!);
      await db.update(divisions).set({ stage: 'playoffs' }).where(eq(divisions.id, 'd1'));
      const { body } = await get('d1/qualifiers');
      expect(body).toMatchObject({ status: 'confirmed', qualifiers: [], qualifiersFinal: false, seedsFinal: false });
    });
  });
});

describe('BRK-002 AC1: provisional until the group stage ends', () => {
  it('BRK-002 AC1: an unfinished match makes the answer provisional and the draw is refused', async () => {
    await withApp(async ({ db, get, send }) => {
      await seedBase(db, { mode: 'per_group', count: 1 });
      const p = await addPlayers(db, ['a1', 'a2', 'a3', 'b1', 'b2', 'b3']);
      await symmetricGroup(db, 'ga', [p.a1!, p.a2!, p.a3!]);
      await addGroup(db, 'gb', [p.b1!, p.b2!, p.b3!]);
      await beat(db, 'gb', p.b1!, p.b2!); await beat(db, 'gb', p.b1!, p.b3!); await pendingMatch(db, 'gb', p.b2!, p.b3!, 'in_play');
      const { body } = await get('d1/qualifiers');
      expect(body).toMatchObject({ status: 'provisional', complete: false, unfinishedMatches: 1, qualifiersFinal: false, seedsFinal: false });
      expect(body.qualifiers).toHaveLength(2);
      const draw = await send('POST', 'd1/seed-draw');
      expect(draw.res.status).toBe(409);
      expect(draw.body).toEqual({ code: 'INVALID_STATE', field: 'status' });
    });
  });

  it('BRK-002 AC1: no locked group gives no_groups and nothing final', async () => {
    await withApp(async ({ db, get }) => {
      await seedBase(db);
      const p = await addPlayers(db, ['a1', 'a2']);
      await addGroup(db, 'ga', [p.a1!, p.a2!], false);
      const { body } = await get('d1/qualifiers');
      expect(body).toMatchObject({ status: 'no_groups', complete: false, qualifiers: [], qualifiersFinal: false });
    });
  });

  it('BRK-002 AC1: reads the group stage in a fixed number of queries, small and large (24 groups)', async () => {
    const counts: number[] = [];
    for (const groupCount of [1, 24]) {
      await withApp(async ({ db, t, get }) => {
        await seedBase(db);
        for (let g = 0; g < groupCount; g++) {
          const p = await addPlayers(db, [`a${g}1`, `a${g}2`, `a${g}3`]);
          await symmetricGroup(db, `g${g}`, [p[`a${g}1`]!, p[`a${g}2`]!, p[`a${g}3`]!]);
        }
        // Count only the queries this request makes. The pool is shared with work the app starts on its own
        // (the idempotency prune runs 1 s after createApp), and on a slow runner that work can land while the
        // request runs (#953). A timer started outside `inRequest.run` carries no store, so it is not counted.
        const query = t.pool.query;
        let requestQueries = 0;
        const spy = vi.spyOn(t.pool, 'query').mockImplementation(function (this: unknown, ...args: unknown[]) {
          if (inRequest.getStore()) requestQueries++;
          return (query as (...a: unknown[]) => unknown).apply(this, args);
        } as typeof query);
        const { res, body } = await inRequest.run(true, () => get('d1/qualifiers'));
        spy.mockRestore();
        expect(res.status).toBe(200);
        expect(body.cutLine.groups).toHaveLength(groupCount);
        counts.push(requestQueries);
      });
    }
    expect(counts[0]).toBeGreaterThan(0);
    expect(counts[0]).toBe(counts[1]);
  });
});

describe('BRK-002 AC1 / RUL-010: ties', () => {
  it('BRK-002 AC1: a tie inside a group that crosses the line is held back and reported', async () => {
    await withApp(async ({ db, get }) => {
      await seedBase(db, { mode: 'per_group', count: 2 });
      const p = await addPlayers(db, ['x', 'y', 'z', 'v']);
      await addGroup(db, 'ga', [p.x!, p.y!, p.z!, p.v!]);
      // a cycle x > y > z > x, all by the same score, and all three beat v
      await beat(db, 'ga', p.x!, p.y!); await beat(db, 'ga', p.y!, p.z!); await beat(db, 'ga', p.z!, p.x!);
      for (const k of ['x', 'y', 'z']) await beat(db, 'ga', p[k]!, p.v!);
      const { body } = await get('d1/qualifiers');
      expect(body.status).toBe('ties_to_settle');
      expect(body.qualifiersFinal).toBe(false);
      expect(body.qualifiers).toEqual([]); // none of the three is let in until the tie is settled
      expect(body.groupTies).toHaveLength(1);
      expect(body.groupTies[0]).toMatchObject({ groupId: 'ga', positionFrom: 1, positionTo: 3, spots: 2, heldBack: true });
      expect(ids(body.groupTies[0].players).sort()).toEqual([p.x, p.y, p.z].sort());
      expect(body.cutLine.groups[0]).toMatchObject({ qualifying: 0, undecided: 3 });
    });
  });

  it('BRK-002 AC1: a tie inside a group above the last spot is reported, because it decides the seeds', async () => {
    await withApp(async ({ db, get }) => {
      await seedBase(db, { mode: 'per_group', count: 4 });
      const p = await addPlayers(db, ['x', 'y', 'z', 'v', 'w']);
      await addGroup(db, 'ga', [p.x!, p.y!, p.z!, p.v!, p.w!]);
      await beat(db, 'ga', p.x!, p.y!); await beat(db, 'ga', p.y!, p.z!); await beat(db, 'ga', p.z!, p.x!);
      for (const k of ['x', 'y', 'z']) { await beat(db, 'ga', p[k]!, p.v!); await beat(db, 'ga', p[k]!, p.w!); }
      await beat(db, 'ga', p.v!, p.w!);
      const { body } = await get('d1/qualifiers');
      expect(body).toMatchObject({ status: 'seed_draw_pending', drawPending: true }); // RUL-010 item 5: a draw settles it
      expect(body.groupTies[0]).toMatchObject({ positionFrom: 1, positionTo: 3, spots: 3, heldBack: false });
      expect(body.qualifiers.map((q: { position: number }) => q.position).sort()).toEqual([1, 2, 3, 4]);
    });
  });

  it("BRK-002 AC1 / RUL-010 AC4: the division's criterion is tried on what the group ranking leaves level; what stays level is held back", async () => {
    // Since RUL-008 completes every stored order (item 2 Default), the group ranking always holds set and point difference and
    // head-to-head, so the division's criterion is only tried on what all of them leave level. The cycle x > y > z > x with
    // every set 11-5 is level on all of them: neither criterion separates it, and the tie is held back.
    const settings = JSON.stringify({ tiebreakOrder: ['matches_won'] });
    for (const tieDecider of ['points_diff', 'sets_diff'] as const) {
      await withApp(async ({ db, get }) => {
        await seedBase(db, { settings, mode: 'per_group', count: 1, tieDecider });
        const p = await addPlayers(db, ['x', 'y', 'z']);
        await addGroup(db, 'ga', [p.x!, p.y!, p.z!]);
        await beat(db, 'ga', p.x!, p.y!); await beat(db, 'ga', p.y!, p.z!); await beat(db, 'ga', p.z!, p.x!);
        const { body } = await get('d1/qualifiers');
        expect(body.status).toBe('ties_to_settle');
        expect(body.groupTies[0]).toMatchObject({ positionFrom: 1, positionTo: 3, heldBack: true });
      });
      // RUL-008 item 2 Default: a stored order of wins alone is completed, so a cycle that point difference separates is no tie.
      await withApp(async ({ db, get }) => {
        await seedBase(db, { settings, mode: 'per_group', count: 1, tieDecider });
        const p = await addPlayers(db, ['x', 'y', 'z']);
        await addGroup(db, 'ga', [p.x!, p.y!, p.z!]);
        await beat(db, 'ga', p.x!, p.y!, [[11, 1], [11, 1]]); await beat(db, 'ga', p.y!, p.z!, [[11, 5], [11, 5]]); await beat(db, 'ga', p.z!, p.x!, [[11, 9], [11, 9]]);
        const { body } = await get('d1/qualifiers');
        expect(body.status).toBe('settled');
        expect(ids(body.qualifiers)).toEqual([p.x]);
        expect(body.groupTies).toEqual([]);
      });
    }
  });

  it('BRK-002 AC1 / RUL-010: a tie for the last spot is only reported, with the open spots and the criterion result', async () => {
    await withApp(async ({ db, get }) => {
      await seedBase(db, { mode: 'total', count: 3 });
      const p = await addPlayers(db, ['a1', 'a2', 'a3', 'b1', 'b2', 'b3']);
      await symmetricGroup(db, 'ga', [p.a1!, p.a2!, p.a3!]);
      await symmetricGroup(db, 'gb', [p.b1!, p.b2!, p.b3!]);
      const { body } = await get('d1/qualifiers');
      expect(body.status).toBe('ties_to_settle');
      expect(body.qualifiers).toHaveLength(2); // the two winners; the tie for the third spot is held back
      expect(body.lastSpotTie).toMatchObject({ position: 2, spots: 1 });
      expect(ids(body.lastSpotTie.players).sort()).toEqual([p.a2, p.b2].sort());
      expect(body.lastSpotTie.criterion).toMatchObject({ status: 'still_tied', stillTied: { spots: 1 }, otherLevelRanks: false });
      expect(body.criterion).toBe('head_to_head');
      expect(body.seedTies).toHaveLength(1); // the winners are level too: that is a seed tie, not a spot tie
    });
  });
});

describe('RUL-010 Default (seed order): level players of different groups are drawn once', () => {
  async function levelWinners(db: Db, groupsCount = 2) {
    await seedBase(db, { mode: 'per_group', count: 1 });
    const out: Record<string, string> = {};
    for (let g = 0; g < groupsCount; g++) {
      const p = await addPlayers(db, [`g${g}p1`, `g${g}p2`, `g${g}p3`]);
      Object.assign(out, p);
      await symmetricGroup(db, `g${g}`, [p[`g${g}p1`]!, p[`g${g}p2`]!, p[`g${g}p3`]!]);
    }
    return out;
  }

  it('RUL-010 Default: before the draw level players are returned tied, whatever the insertion order', async () => {
    const results: unknown[] = [];
    for (const reverse of [false, true]) {
      await withApp(async ({ db, get }) => {
        await seedBase(db, { mode: 'per_group', count: 1 });
        const a = await addPlayers(db, reverse ? ['a3', 'a2', 'a1'] : ['a1', 'a2', 'a3']);
        const b = await addPlayers(db, reverse ? ['b3', 'b2', 'b1'] : ['b1', 'b2', 'b3']);
        await symmetricGroup(db, reverse ? 'gb' : 'ga', [a.a1!, a.a2!, a.a3!]);
        await symmetricGroup(db, reverse ? 'ga' : 'gb', [b.b1!, b.b2!, b.b3!]);
        const { body } = await get('d1/qualifiers');
        expect(body.status).toBe('seed_draw_pending');
        expect(body.qualifiersFinal).toBe(true);
        expect(body.seedsFinal).toBe(false);
        expect(body.qualifiers.every((q: { seed: number; seedTo: number; seedFinal: boolean }) => q.seed === 1 && q.seedTo === 2 && !q.seedFinal)).toBe(true);
        expect(body.seedTies[0]).toMatchObject({ position: 1, seedFrom: 1, seedTo: 2 });
        expect(body.seedTies[0].ranks).toHaveLength(1);
        expect(body.seedTies[0].ranks[0]).toMatchObject({ drawn: false });
        results.push(body.qualifiers.map((q: { seed: number; seedTo: number; seedFinal: boolean }) => [q.seed, q.seedTo, q.seedFinal]));
      });
    }
    expect(results[0]).toEqual(results[1]);
  });

  it('RUL-010 Default: one recorded draw with its own server-made seed, stored in tie_draw, audited with the players, bracket event sent', async () => {
    await withApp(async ({ db, t, get, send }) => {
      const p = await levelWinners(db);
      const client = await t.pool.connect();
      const events: string[] = [];
      client.on('notification', (n) => events.push(n.payload ?? ''));
      await client.query('LISTEN "table_tbl-1"');
      try {
        const first = await send('POST', 'd1/seed-draw');
        expect(first.res.status).toBe(200);
        expect(first.body.drawn).toBe(1);
        const stored = await storedDraws(db);
        expect(stored).toHaveLength(1);
        const d = stored[0]!;
        expect(d.seed).toBeGreaterThanOrEqual(0);
        expect(d.seed).toBeLessThanOrEqual(MAX_SEED);
        const again = drawTie({ players: d.players, spots: 2, position: 1 }, d.seed!);
        expect(again.ok && again.draw.chosen).toEqual(d.chosen); // the stored result is what the rules give for the stored seed
        expect([...d.chosen].sort()).toEqual([p.g0p1, p.g1p1].sort());
        expect(first.body).toEqual({ drawn: 1 }); // the reply carries no names; the client reads the GET
        expect(first.text).not.toContain('Horváth');
        const after = (await get('d1/qualifiers')).body;
        expect(after).toMatchObject({ status: 'settled', seedsFinal: true });
        expect(after.qualifiers.map((q: { playerId: string; seed: number; seedFinal: boolean }) => [q.playerId, q.seed, q.seedFinal]))
          .toEqual([[d.chosen[0], 1, true], [d.chosen[1], 2, true]]);
        const audit = await db.select().from(auditEntries).where(eq(auditEntries.what, 'playoffs.seed_draw'));
        expect(audit.map((a) => a.playerId).sort()).toEqual([p.g0p1, p.g1p1].sort());
        expect(JSON.stringify(audit)).not.toContain('Horváth');
        await vi.waitFor(() => expect(events.some((e) => e.includes('"what":"bracket"'))).toBe(true));
      } finally {
        client.release();
      }
    });
  });

  it('RUL-010 Default: a second call returns the stored order and draws nothing again', async () => {
    await withApp(async ({ db, get, send }) => {
      await levelWinners(db);
      const first = await send('POST', 'd1/seed-draw');
      const [before] = await db.select().from(divisions).where(eq(divisions.id, 'd1'));
      const second = await send('POST', 'd1/seed-draw');
      expect(second.body).toEqual({ drawn: 0 });
      const settledOrder = (await get('d1/qualifiers')).body.qualifiers;
      const [after] = await db.select().from(divisions).where(eq(divisions.id, 'd1'));
      expect(after!.tieDraw).toEqual(before!.tieDraw);
      expect((await get('d1/qualifiers')).body.qualifiers).toEqual(settledOrder);
      expect(first.body.drawn).toBe(1);
      const audit = await db.select().from(auditEntries).where(eq(auditEntries.what, 'playoffs.seed_draw'));
      expect(audit).toHaveLength(2); // one draw, two players; nothing for the second call
    });
  });

  it('RUL-010 Default: simultaneous calls make exactly one draw', async () => {
    await withApp(async ({ db, send }) => {
      await levelWinners(db, 3);
      const answers = await Promise.all(Array.from({ length: 6 }, () => send('POST', 'd1/seed-draw')));
      expect(answers.every((a) => a.res.status === 200)).toBe(true);
      expect(answers.reduce((n, a) => n + a.body.drawn, 0)).toBe(1);
      const stored = await storedDraws(db);
      expect(stored).toHaveLength(1);
      expect(stored[0]!.chosen).toHaveLength(3);
    });
  });

  it('RUL-010 Default: the draw waits for the division lock held by another connection, then makes the one draw', async () => {
    await withApp(async ({ db, t, send }) => {
      await levelWinners(db);
      const holder = await t.pool.connect();
      try {
        await holder.query('BEGIN');
        await holder.query("SELECT pg_advisory_xact_lock(hashtext('division-groups:d1'))");
        let done = false;
        const request = send('POST', 'd1/seed-draw').then((r) => { done = true; return r; });
        await vi.waitFor(async () => {
          const waiting = await t.pool.query("SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND NOT granted");
          expect(waiting.rowCount).toBeGreaterThan(0);
        });
        expect(done).toBe(false);
        expect((await db.select().from(divisions).where(eq(divisions.id, 'd1')))[0]!.tieDraw).toBeNull();
        await holder.query('COMMIT');
        const answer = await request;
        expect(answer.res.status).toBe(200);
        expect(answer.body.drawn).toBe(1);
      } finally {
        holder.release();
      }
    });
  });

  it('RUL-010 Default: every tie gets its own draw (winners and runners-up have different keys)', async () => {
    await withApp(async ({ db, send, get }) => {
      await seedBase(db, { mode: 'per_group', count: 2 });
      const a = await addPlayers(db, ['a1', 'a2', 'a3']);
      const b = await addPlayers(db, ['b1', 'b2', 'b3']);
      await symmetricGroup(db, 'ga', [a.a1!, a.a2!, a.a3!]);
      await symmetricGroup(db, 'gb', [b.b1!, b.b2!, b.b3!]);
      const answer = await send('POST', 'd1/seed-draw');
      expect(answer.body.drawn).toBe(2);
      const stored = await storedDraws(db);
      expect(new Set(stored.map((d) => d.key)).size).toBe(2);
      expect(stored.map((d) => d.position).sort()).toEqual([1, 2]);
      expect(seeds((await get('d1/qualifiers')).body).sort()).toEqual([1, 2, 3, 4]);
    });
  });

  it('RUL-010 Default: after a correction an old draw is not used for a tie with other players; the same tie again uses it again', async () => {
    await withApp(async ({ db, send, get }) => {
      await seedBase(db, { mode: 'per_group', count: 1 });
      const p: Record<string, string> = {};
      let firstMatch = '';
      for (const g of ['ga', 'gb', 'gc']) {
        const m = await addPlayers(db, [`${g}1`, `${g}2`, `${g}3`]);
        Object.assign(p, m);
        await addGroup(db, g, [m[`${g}1`]!, m[`${g}2`]!, m[`${g}3`]!]);
        const id = await beat(db, g, m[`${g}1`]!, m[`${g}2`]!);
        if (g === 'ga') firstMatch = id;
        await beat(db, g, m[`${g}1`]!, m[`${g}3`]!);
        await beat(db, g, m[`${g}2`]!, m[`${g}3`]!);
      }
      const first = await send('POST', 'd1/seed-draw');
      expect(first.body.drawn).toBe(1);
      const order = ids((await get('d1/qualifiers')).body.qualifiers);
      expect(order).toHaveLength(3);

      // correction: group A's winner won his first match 11-0, 11-0, so he is clear first
      const original = await db.select().from(games).where(eq(games.matchId, firstMatch));
      await db.update(games).set({ pointsB: 0 }).where(eq(games.matchId, firstMatch));
      const corrected = await get('d1/qualifiers');
      expect(corrected.body.status).toBe('seed_draw_pending'); // B1 and C1 are level, another tie than the drawn one
      expect(corrected.body.qualifiers[0].playerId).toBe(p.ga1);
      expect(corrected.body.qualifiers.slice(1).every((q: { seedFinal: boolean }) => !q.seedFinal)).toBe(true);
      const second = await send('POST', 'd1/seed-draw');
      expect(second.body.drawn).toBe(1);
      expect(await storedDraws(db)).toHaveLength(2);

      // correction undone: the first tie is back and its recorded draw applies, without a new draw
      for (const g of original) await db.update(games).set({ pointsB: g.pointsB }).where(eq(games.id, g.id));
      const back = await send('POST', 'd1/seed-draw');
      expect(back.body.drawn).toBe(0);
      expect(ids((await get('d1/qualifiers')).body.qualifiers)).toEqual(order);
    });
  });

  it('RUL-010 Default: one unreadable entry does not void the others, and a column that cannot be read is never overwritten', async () => {
    await withApp(async ({ db, get, send }) => {
      const p = await levelWinners(db);
      // a column of another shape: the draw is refused and the value stays as it was
      const odd = { seed: 'abc', playerIds: [p.g0p1] };
      await db.update(divisions).set({ tieDraw: odd }).where(eq(divisions.id, 'd1'));
      expect((await send('POST', 'd1/seed-draw')).body).toEqual({ code: 'INVALID_STATE', field: 'tieDraw' });
      expect((await db.select().from(divisions).where(eq(divisions.id, 'd1')))[0]!.tieDraw).toEqual(odd);
      // one entry of a kind or shape this version cannot read, next to nothing else: it is kept
      const keep = { kind: 'something_new', whatever: [1, 2, 3] };
      await db.update(divisions).set({ tieDraw: { version: 1, draws: [keep] } }).where(eq(divisions.id, 'd1'));
      expect((await send('POST', 'd1/seed-draw')).body).toEqual({ drawn: 1 });
      const [row] = await db.select().from(divisions).where(eq(divisions.id, 'd1'));
      const draws = (row!.tieDraw as { draws: unknown[] }).draws;
      expect(draws).toHaveLength(2);
      expect(draws).toContainEqual(keep);
      // a readable draw is still used next to the unreadable one
      expect((await get('d1/qualifiers')).body.status).toBe('settled');
      // a draw that does not reproduce from its seed is ignored (the stored order was tampered with)
      const good = (await storedDraws(db))[0]!;
      const tampered = { version: 1, draws: [keep, { ...good, chosen: [...good.chosen].reverse() }] };
      await db.update(divisions).set({ tieDraw: tampered }).where(eq(divisions.id, 'd1'));
      expect((await get('d1/qualifiers')).body.status).toBe('seed_draw_pending');
    });
  });

  it('RUL-010 Default: a decider match for the last spot does not stop the seed draw, a playoff match does', async () => {
    await withApp(async ({ db, get, send }) => {
      await levelWinners(db);
      await db.insert(matches).values({ id: 'm-dec', divisionId: 'd1', stage: 'decider', round: 1 });
      expect((await send('POST', 'd1/seed-draw')).body).toEqual({ drawn: 1 });
      expect((await get('d1/qualifiers')).body.status).toBe('settled');
    });
    await withApp(async ({ db, send }) => {
      await levelWinners(db);
      await db.insert(matches).values({ id: 'm-po', divisionId: 'd1', stage: 'playoff', round: 1 });
      expect((await send('POST', 'd1/seed-draw')).res.status).toBe(409);
    });
  });
});

describe('BRK-002 AC1 / PLT-001: setting how many advance', () => {
  it('BRK-002 AC1 / PLT-001 AC1-4: a valid rule is stored and used, audited, replays by request id and sends a standings event', async () => {
    await withApp(async ({ db, t, send, get }) => {
      await seedBase(db);
      const p = await addPlayers(db, ['a1', 'a2', 'a3', 'b1', 'b2', 'b3']);
      await symmetricGroup(db, 'ga', [p.a1!, p.a2!, p.a3!]);
      await symmetricGroup(db, 'gb', [p.b1!, p.b2!, p.b3!]);
      const client = await t.pool.connect();
      const events: string[] = [];
      client.on('notification', (n) => events.push(n.payload ?? ''));
      await client.query('LISTEN "table_tbl-1"');
      try {
        const rid = randomUUID();
        const a = await send('PUT', 'd1/qualifiers-rule', { mode: 'total', count: 3 }, rid);
        expect(a.res.status).toBe(200);
        expect(a.body).toEqual({ divisionId: 'd1', mode: 'total', count: 3 });
        const [row] = await db.select().from(divisions).where(eq(divisions.id, 'd1'));
        expect(row).toMatchObject({ qualifiersMode: 'total', qualifiersCount: 3 });
        expect((await get('d1/qualifiers')).body.rule).toEqual({ mode: 'total', count: 3 });
        const replay = await send('PUT', 'd1/qualifiers-rule', { mode: 'per_group', count: 1 }, rid);
        expect(replay.body).toEqual(a.body);
        const [still] = await db.select().from(divisions).where(eq(divisions.id, 'd1'));
        expect(still).toMatchObject({ qualifiersMode: 'total', qualifiersCount: 3 });
        const audit = await db.select().from(auditEntries).where(eq(auditEntries.what, 'division.qualifiers'));
        expect(audit).toHaveLength(1);
        expect(audit[0]).toMatchObject({ before: { mode: 'per_group', count: 2 }, after: { mode: 'total', count: 3 } });
        await vi.waitFor(() => expect(events.some((e) => e.includes('"what":"standings"'))).toBe(true));
      } finally {
        client.release();
      }
    });
  });

  it('BRK-002 AC1 / PLT-001 AC1: values that cannot work, bad shapes, a missing request id and an unknown division are refused with a code', async () => {
    await withApp(async ({ db, send }) => {
      await seedBase(db);
      const p = await addPlayers(db, ['a1', 'a2', 'a3', 'b1', 'b2']);
      const w = await addPlayers(db, ['b3'], 'withdrawn');
      await addGroup(db, 'ga', [p.a1!, p.a2!, p.a3!]);
      await addGroup(db, 'gb', [p.b1!, p.b2!, w.b3!]);
      const put = (body: unknown, div = 'd1') => send('PUT', `${div}/qualifiers-rule`, body);
      for (const bad of [{ mode: 'per_group', count: 0 }, { mode: 'per_group', count: -1 }, { mode: 'total', count: 1.5 }, { mode: 'other', count: 2 }, { mode: 'total' }, { mode: 'total', count: 2, extra: 1 }, { mode: 'total', count: '2' }]) {
        const r = await put(bad);
        expect(r.res.status, JSON.stringify(bad)).toBe(400);
        expect(r.body.code).toBe('VALIDATION_ERROR');
        expect(r.text).not.toContain('other');
      }
      expect((await put({ mode: 'per_group', count: 4 })).body).toEqual({ code: 'VALIDATION_ERROR', field: 'count' }); // the largest group has 3 active players... after the withdrawal 2
      expect((await put({ mode: 'total', count: 6 })).body).toEqual({ code: 'VALIDATION_ERROR', field: 'count' }); // 5 active players
      expect((await put({ mode: 'total', count: 5 })).res.status).toBe(200);
      expect((await put({ mode: 'per_group', count: 3 })).res.status).toBe(200);
      expect((await put({ mode: 'per_group', count: 1 }, 'nope')).res.status).toBe(404);
      expect((await send('PUT', 'd1/qualifiers-rule', { mode: 'total', count: 2 }, '')).res.status).toBe(400);
      const [row] = await db.select().from(divisions).where(eq(divisions.id, 'd1'));
      expect(row).toMatchObject({ qualifiersMode: 'per_group', qualifiersCount: 3 });
    });
  });

  it('BRK-002 AC1: once the playoff has begun the rule and the draw cannot change', async () => {
    await withApp(async ({ db, send }) => {
      await seedBase(db, { stage: 'playoffs' });
      await addPlayers(db, ['a1', 'a2', 'a3']);
      expect((await send('PUT', 'd1/qualifiers-rule', { mode: 'per_group', count: 1 })).body).toEqual({ code: 'INVALID_STATE', field: 'stage' });
      expect((await send('POST', 'd1/seed-draw')).res.status).toBe(409);
    });
    await withApp(async ({ db, send }) => {
      await seedBase(db); // stage still group_stage, but a decider match exists
      await addPlayers(db, ['a1', 'a2', 'a3']);
      await db.insert(matches).values({ id: 'm-dec', divisionId: 'd1', stage: 'decider', round: 1 });
      expect((await send('PUT', 'd1/qualifiers-rule', { mode: 'per_group', count: 1 })).res.status).toBe(409);
    });
  });
});

describe('BRK-002 AC1 / PLT-001: admin only, no private data', () => {
  it('BRK-002 AC1: every playoffs endpoint answers 401 to a visitor and a referee, and changes nothing', async () => {
    const t = await createTestDatabase();
    try {
      await seedBase(t.db);
      const app = createApp({ db: t.db });
      const refereeCookie = await signIn(t.db, 'referee@example.test', 'organiser');
      const calls = [
        { method: 'GET', path: '/api/admin/playoffs/d1/qualifiers' },
        { method: 'PUT', path: '/api/admin/playoffs/d1/qualifiers-rule', body: { mode: 'total', count: 2 } },
        { method: 'POST', path: '/api/admin/playoffs/d1/seed-draw' },
      ];
      for (const [i, c] of calls.entries()) {
        for (const cookie of [undefined, refereeCookie]) {
          const res = await app.request(c.path, {
            method: c.method,
            headers: { 'Content-Type': 'application/json', 'x-request-id': `rid-${i}-${cookie ? 'ref' : 'anon'}`, ...(cookie ? { Cookie: cookie } : {}) },
            body: c.body ? JSON.stringify(c.body) : undefined,
          });
          expect(res.status).toBe(401);
        }
      }
      const [row] = await t.db.select().from(divisions).where(eq(divisions.id, 'd1'));
      expect(row).toMatchObject({ qualifiersMode: 'per_group', qualifiersCount: 2, tieDraw: null });
    } finally {
      await t.cleanup();
    }
  });

  it('BRK-002 AC1: the answer names players but never age, sex or contact details; an unknown division is a 404', async () => {
    await withApp(async ({ db, get }) => {
      await seedBase(db);
      const p = await addPlayers(db, ['a1', 'a2', 'a3']);
      await symmetricGroup(db, 'ga', [p.a1!, p.a2!, p.a3!]);
      const { text, body } = await get('d1/qualifiers');
      expect(body.qualifiers[0].name).toContain('a1');
      for (const secret of ['+421', 'example.test', 'test-token-not-real', '"age"', '"sex"', 'phone', 'email']) expect(text).not.toContain(secret);
      expect((await get('nope/qualifiers')).res.status).toBe(404);
    });
  });
});
