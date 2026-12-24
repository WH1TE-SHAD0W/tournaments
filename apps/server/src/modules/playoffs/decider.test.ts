import { randomInt, randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { describe, it, expect } from 'vitest';
import { drawTie } from '@tournaments/rules';
import { auditEntries } from '../audit/schema.js';
import { divisions } from '../divisions/schema.js';
import { games, matches } from '../scoring/schema.js';
import { createApp } from '../../app.js';
import { bracketCanBeConfirmed } from './compute.js';
import { hashPin, updateTournamentDetails } from '../tournament/service.js';
import { readStoredDraws } from './drawStore.js';
import { previewResultChange } from './service.js';
import { addPlayers, seedBase, symmetricGroup, withApp, type Ctx, type Db } from './helpers.test-util.js';

const T = new Date('2026-12-29T10:00:00Z');
const ids = (qs: Array<{ playerId: string }>) => qs.map((q) => q.playerId);

/** Groups ga and gb are alike (1st beats 2nd and 3rd): a tie for the last of 3 spots between a2 and b2. */
async function lastSpotScenario(db: Db) {
  await seedBase(db, { mode: 'total', count: 3 });
  const p = await addPlayers(db, ['a1', 'a2', 'a3', 'b1', 'b2', 'b3']);
  await symmetricGroup(db, 'ga', [p.a1!, p.a2!, p.a3!]);
  await symmetricGroup(db, 'gb', [p.b1!, p.b2!, p.b3!]);
  return p;
}

/** Three alike groups and 4 spots: the three 2nd places are level for the one spot left (a2, b2, c2). */
async function threeWayScenario(db: Db) {
  await seedBase(db, { mode: 'total', count: 4 });
  const p = await addPlayers(db, ['a1', 'a2', 'a3', 'b1', 'b2', 'b3', 'c1', 'c2', 'c3']);
  await symmetricGroup(db, 'ga', [p.a1!, p.a2!, p.a3!]);
  await symmetricGroup(db, 'gb', [p.b1!, p.b2!, p.b3!]);
  await symmetricGroup(db, 'gc', [p.c1!, p.c2!, p.c3!]);
  return p;
}

/** Finishes a decider match 2-0 for `winner` (sets 11-5 from the winner's side). */
async function finishMatch(db: Db, matchId: string, winner: string) {
  const [m] = await db.select().from(matches).where(eq(matches.id, matchId));
  await db.update(matches).set({ status: 'completed', winnerId: winner }).where(eq(matches.id, matchId));
  const winnerIsA = m!.playerAId === winner;
  await db.insert(games).values([1, 2].map((index) => ({
    id: randomUUID(), matchId, index, pointsA: winnerIsA ? 11 : 5, pointsB: winnerIsA ? 5 : 11, endedAt: T,
  })));
}

const deciderMatches = (db: Db) =>
  db.select().from(matches).where(and(eq(matches.divisionId, 'd1'), eq(matches.stage, 'decider')));

describe('BRK-003 AC1: the admin chooses the decider for a tie the criterion left level', () => {
  it('BRK-003 AC1: the preview shows the tie with its open spot; a decider is refused when no spot is open', async () => {
    await withApp(async ({ db, get, send }) => {
      await seedBase(db, { mode: 'total', count: 2 }); // two winners fill the two spots: nothing is open
      const p = await addPlayers(db, ['a1', 'a2', 'a3', 'b1', 'b2', 'b3']);
      await symmetricGroup(db, 'ga', [p.a1!, p.a2!, p.a3!]);
      await symmetricGroup(db, 'gb', [p.b1!, p.b2!, p.b3!]);
      const { body: before } = await get('d1/qualifiers');
      expect(before.status).toBe('seed_draw_pending'); // the two winners are level: a seed draw, not a spot
      expect(before.lastSpotTie).toBeNull();
      const { res, body } = await send('POST', 'd1/tie-decider', { decider: 'play_in' });
      expect(res.status).toBe(409);
      expect(body.code).toBe('INVALID_STATE');
      expect(await deciderMatches(db)).toHaveLength(0);
    });
  });

  it('BRK-003 AC1: the preview names the open spot and the tie; choosing a decider creates its matches and the preview reports it', async () => {
    await withApp(async ({ db, get, send }) => {
      const p = await lastSpotScenario(db);
      const { body: shown } = await get('d1/qualifiers');
      expect(shown.status).toBe('ties_to_settle');
      expect(shown.lastSpotTie).toMatchObject({ position: 2, spots: 1, decider: null, criterion: { status: 'still_tied' } });
      expect(ids(shown.lastSpotTie.players).sort()).toEqual([p.a2, p.b2].sort());
      const { res, body } = await send('POST', 'd1/tie-decider', { decider: 'play_in' });
      expect(res.status).toBe(200);
      expect(body.matchIds).toHaveLength(1);
      const { body: after } = await get('d1/qualifiers');
      expect(after.lastSpotTie.decider).toMatchObject({ kind: 'play_in', status: 'waiting', matchIds: body.matchIds });
      expect(after.status).toBe('ties_to_settle');
    });
  });

  it('PLT-001 AC1, AC2, AC4: an unknown decider is a 400, a replay with the same request id changes nothing, and the choice is audited', async () => {
    await withApp(async ({ db, send }) => {
      await lastSpotScenario(db);
      const bad = await send('POST', 'd1/tie-decider', { decider: 'toss' });
      expect(bad.res.status).toBe(400);
      expect(bad.body.code).toBe('VALIDATION_ERROR');
      const first = await send('POST', 'd1/tie-decider', { decider: 'play_in' }, 'rid-decider-1');
      const again = await send('POST', 'd1/tie-decider', { decider: 'play_in' }, 'rid-decider-1');
      expect(again.body).toEqual(first.body);
      expect(await deciderMatches(db)).toHaveLength(1);
      const audit = await db.select().from(auditEntries).where(eq(auditEntries.what, 'playoffs.tie_decider'));
      expect(audit).toHaveLength(2); // one entry per tied player
    });
  });
});

describe('BRK-003 AC2: a play-in or mini round-robin is dealt as matches, and the bracket waits for it', () => {
  it('BRK-003 AC2: a play-in is one decider match between the two tied players, not in a group', async () => {
    await withApp(async ({ db, send }) => {
      const p = await lastSpotScenario(db);
      await send('POST', 'd1/tie-decider', { decider: 'play_in' });
      const [m] = await deciderMatches(db);
      expect(m).toMatchObject({ stage: 'decider', groupId: null, status: 'called' }); // first in its queue (TAB-005 AC1)
      expect([m!.playerAId, m!.playerBId].sort()).toEqual([p.a2, p.b2].sort());
    });
  });

  it('BRK-003 AC2: a mini round-robin of three tied players is three decider matches, one per pair', async () => {
    await withApp(async ({ db, send }) => {
      const p = await threeWayScenario(db);
      const { body } = await send('POST', 'd1/tie-decider', { decider: 'mini_round_robin' });
      expect(body.matchIds).toHaveLength(3);
      const rows = await deciderMatches(db);
      const pairs = rows.map((m) => [m.playerAId, m.playerBId].sort().join('|')).sort();
      expect(pairs).toEqual([[p.a2, p.b2].sort().join('|'), [p.a2, p.c2].sort().join('|'), [p.b2, p.c2].sort().join('|')].sort());
    });
  });

  it('BRK-003 AC2: the bracket cannot be confirmed until the play-in is played; the winner takes the spot', async () => {
    await withApp(async ({ db, get, send }) => {
      const p = await lastSpotScenario(db);
      const { body } = await send('POST', 'd1/tie-decider', { decider: 'play_in' });
      const { body: waiting } = await get('d1/qualifiers');
      expect(bracketCanBeConfirmed(waiting)).toBe(false);
      await finishMatch(db, body.matchIds[0], p.b2!);
      expect(bracketCanBeConfirmed((await get('d1/qualifiers')).body)).toBe(false);
      await send('POST', 'd1/seed-draw'); // the level group winners also need their seed order (RUL-010 item 4)
      const { body: settled } = await get('d1/qualifiers');
      expect(settled.status).toBe('settled');
      expect(bracketCanBeConfirmed(settled)).toBe(true);
      expect((await get('d1/bracket-preview')).body).toMatchObject({ canConfirm: true, blocker: null });
      expect(ids(settled.qualifiers).sort()).toEqual([p.a1, p.b1, p.b2].sort());
      expect(settled.lastSpotTie.decider).toMatchObject({ kind: 'play_in', status: 'settled', chosen: [p.b2] });
    });
  });

  it('BRK-003 AC2: a mini round-robin the ranking cannot separate stays tied, and another decider can be chosen', async () => {
    await withApp(async ({ db, get, send }) => {
      const p = await threeWayScenario(db);
      await send('POST', 'd1/tie-decider', { decider: 'mini_round_robin' });
      // a2 beats b2, b2 beats c2, c2 beats a2: every player has one win and one loss
      const beats: Record<string, string> = { [p.a2!]: p.b2!, [p.b2!]: p.c2!, [p.c2!]: p.a2! };
      for (const m of await deciderMatches(db)) {
        const winner = beats[m.playerAId!] === m.playerBId ? m.playerAId! : m.playerBId!;
        await finishMatch(db, m.id, winner);
      }
      const { body: level } = await get('d1/qualifiers');
      expect(level.lastSpotTie.decider).toMatchObject({ kind: 'mini_round_robin', status: 'still_tied' });
      const refused = await send('POST', 'd1/tie-decider', { decider: 'play_in' });
      expect(refused.res.status).toBe(409); // three players level: a play-in is for two
      const { res } = await send('POST', 'd1/tie-decider', { decider: 'draw' });
      expect(res.status).toBe(200);
      await send('POST', 'd1/seed-draw'); // the level group winners also need their seed order (RUL-010 item 4)
      const { body: drawn } = await get('d1/qualifiers');
      expect(drawn.status).toBe('settled');
      expect(drawn.lastSpotTie.decider).toMatchObject({ kind: 'draw', status: 'settled' });
    });
  });
});

/** Alike groups (four: a to d): their 2nd places a2, b2, c2, … are level for the spots the group winners leave. */
async function levelRunnersUp(db: Db, count: number, names = ['a', 'b', 'c', 'd']) {
  await seedBase(db, { mode: 'total', count });
  const p = await addPlayers(db, names.flatMap((g) => [1, 2, 3].map((n) => `${g}${n}`)));
  for (const g of names) await symmetricGroup(db, `g${g}`, [p[`${g}1`]!, p[`${g}2`]!, p[`${g}3`]!]);
  return p;
}

/** Plays every match of the mini round-robin; `beats` lists for each player the ones they beat, all 2-0 (11-5, 11-5). */
async function playMini(db: Db, beats: Record<string, string[]>) {
  for (const m of await deciderMatches(db)) {
    await finishMatch(db, m.id, beats[m.playerAId!]?.includes(m.playerBId!) ? m.playerAId! : m.playerBId!);
  }
}

describe('RUL-010 AC2, BRK-003 AC2: only the spot matters, so level players all out or all in do not reopen the tie', () => {
  it('RUL-010 AC2, BRK-003 AC2: a clear winner takes the only spot although the losers are level', async () => {
    await withApp(async ({ db, get, send }) => {
      const p = await levelRunnersUp(db, 5);
      await send('POST', 'd1/tie-decider', { decider: 'mini_round_robin' });
      // c2 wins every match; a2, b2 and d2 beat each other in a circle with equal scores
      await playMini(db, { [p.c2!]: [p.a2!, p.b2!, p.d2!], [p.a2!]: [p.b2!], [p.b2!]: [p.d2!], [p.d2!]: [p.a2!] });
      const { body: shown } = await get('d1/qualifiers');
      expect(shown.lastSpotTie.decider).toMatchObject({ kind: 'mini_round_robin', status: 'settled', chosen: [p.c2] });
      expect((await send('POST', 'd1/tie-decider', { decider: 'draw' })).res.status).toBe(409);
      await send('POST', 'd1/seed-draw'); // the level group winners need their seed order (RUL-010 item 4)
      const { body: settled } = await get('d1/qualifiers');
      expect(settled.status).toBe('settled');
      expect(settled.qualifiers[4]).toMatchObject({ playerId: p.c2, seed: 5, seedTo: 5, seedFinal: true });
      expect((await get('d1/bracket-preview')).body).toMatchObject({ canConfirm: true, blocker: null });
    });
  });

  it('RUL-010 AC2, AC4: level winners all take the spots, and only their seeds wait for the recorded draw', async () => {
    await withApp(async ({ db, get, send }) => {
      const p = await levelRunnersUp(db, 7);
      await send('POST', 'd1/seed-draw'); // the level group winners, drawn while the last spots are still open
      await send('POST', 'd1/tie-decider', { decider: 'mini_round_robin' });
      // d2 loses every match; a2, b2 and c2 beat each other in a circle with equal scores
      await playMini(db, { [p.a2!]: [p.b2!, p.d2!], [p.b2!]: [p.c2!, p.d2!], [p.c2!]: [p.a2!, p.d2!] });
      const through = [p.a2, p.b2, p.c2].sort();
      const { body: open } = await get('d1/qualifiers');
      expect(open).toMatchObject({ status: 'seed_draw_pending', drawPending: true, qualifiersFinal: true, seedsFinal: false });
      expect(open.lastSpotTie.decider).toMatchObject({ status: 'settled' });
      expect([...open.lastSpotTie.decider.chosen].sort()).toEqual(through);
      expect(open.qualifiers.slice(4)).toMatchObject([1, 2, 3].map(() => ({ seed: 5, seedTo: 7, seedFinal: false })));
      expect((await get('d1/bracket-preview')).body).toMatchObject({ canConfirm: false, blocker: 'not_settled' });
      expect((await send('POST', 'd1/tie-decider', { decider: 'draw' })).res.status).toBe(409);
      expect((await send('POST', 'd1/seed-draw')).body).toMatchObject({ drawn: 1 });
      const { body: settled } = await get('d1/qualifiers');
      expect(settled.status).toBe('settled');
      expect(settled.qualifiers.slice(4).map((q: { seed: number; seedTo: number }) => [q.seed, q.seedTo])).toEqual([[5, 5], [6, 6], [7, 7]]);
      expect(ids(settled.qualifiers.slice(4)).sort()).toEqual(through);
      const [row] = await db.select().from(divisions).where(eq(divisions.id, 'd1'));
      const stored = readStoredDraws(row!.tieDraw);
      const drawn = stored.ok ? stored.draws.filter((d) => d.kind === 'seed_order' && d.position === 2) : [];
      expect(drawn.map((d) => d.chosen)).toEqual([ids(settled.qualifiers.slice(4))]); // the seeds follow the recorded draw
      expect(settled.lastSpotTie.decider.chosen).toEqual(ids(settled.qualifiers.slice(4)));
      expect((await get('d1/bracket-preview')).body).toMatchObject({ canConfirm: true, blocker: null });
    });
  });

  it('RUL-010 AC2, AC4: a clear first keeps the first open seed and the level winners behind share the next ones', async () => {
    await withApp(async ({ db, get, send }) => {
      const p = await levelRunnersUp(db, 9, ['a', 'b', 'c', 'd', 'e']);
      await send('POST', 'd1/seed-draw');
      await send('POST', 'd1/tie-decider', { decider: 'mini_round_robin' });
      // e2 wins every match, a2 loses every match; b2, c2 and d2 beat each other in a circle with equal scores
      await playMini(db, {
        [p.e2!]: [p.a2!, p.b2!, p.c2!, p.d2!], [p.b2!]: [p.c2!, p.a2!], [p.c2!]: [p.d2!, p.a2!], [p.d2!]: [p.b2!, p.a2!],
      });
      const { body: open } = await get('d1/qualifiers');
      expect(open.status).toBe('seed_draw_pending');
      expect(open.qualifiers[5]).toMatchObject({ playerId: p.e2, seed: 6, seedTo: 6, seedFinal: true });
      expect(open.qualifiers.slice(6)).toMatchObject([1, 2, 3].map(() => ({ seed: 7, seedTo: 9, seedFinal: false })));
      await send('POST', 'd1/seed-draw');
      const { body: settled } = await get('d1/qualifiers');
      expect(settled.status).toBe('settled');
      expect(settled.qualifiers.map((q: { seed: number }) => q.seed)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
      expect(settled.qualifiers[5].playerId).toBe(p.e2);
      expect(ids(settled.qualifiers.slice(6)).sort()).toEqual([p.b2, p.c2, p.d2].sort());
    });
  });
});

describe('RUL-010 AC1, AC2, AC4: players a mini round-robin places clear are decided; only the level ones go on', () => {
  /** Five 2nd places for two spots: e2 wins every match, a2 loses every match, b2, c2 and d2 are level in a circle. */
  async function partlySeparated({ db, send }: Pick<Ctx, 'db' | 'send'>) {
    const p = await levelRunnersUp(db, 7, ['a', 'b', 'c', 'd', 'e']);
    await send('POST', 'd1/seed-draw'); // the level group winners
    await send('POST', 'd1/tie-decider', { decider: 'mini_round_robin' });
    await playMini(db, {
      [p.e2!]: [p.a2!, p.b2!, p.c2!, p.d2!], [p.b2!]: [p.c2!, p.a2!], [p.c2!]: [p.d2!, p.a2!], [p.d2!]: [p.b2!, p.a2!],
    });
    return p;
  }

  it('RUL-010 AC2, AC4, BRK-003 AC1: the clear first has a spot, and the tie is the level players and the spot left', async () => {
    await withApp(async ({ db, get, send }) => {
      const p = await partlySeparated({ db, send });
      const { body } = await get('d1/qualifiers');
      expect(body).toMatchObject({ status: 'ties_to_settle', qualifiersFinal: false, drawPending: false });
      expect(body.qualifiers).toHaveLength(6);
      expect(body.qualifiers[5]).toMatchObject({ playerId: p.e2, seed: 6, seedTo: 6, seedFinal: true });
      expect(body.lastSpotTie).toMatchObject({
        spots: 1, decider: { kind: 'mini_round_robin', status: 'still_tied' }, criterion: { status: 'still_tied', stillTied: { spots: 1 } },
      });
      expect(ids(body.lastSpotTie.players).sort()).toEqual([p.b2, p.c2, p.d2].sort());
      const undecided = Object.fromEntries(body.cutLine.groups.map((g: { groupId: string; undecided: number }) => [g.groupId, g.undecided]));
      expect(undecided).toEqual({ ga: 0, gb: 1, gc: 1, gd: 1, ge: 0 });
      expect((await get('d1/bracket-preview')).body).toMatchObject({ canConfirm: false, blocker: 'not_settled' });
      // BRK-002 AC2: the public cut line marks the clear first as through and only the level players as tied
      const res = await createApp({ db }).request('/api/public/standings');
      const line = ((await res.json()) as { divisions: Array<{ qualifiers: { status: string; qualified: string[]; tied: string[] } }> }).divisions[0]!.qualifiers;
      expect(line.status).toBe('tie');
      expect(line.qualified).toContain(p.e2);
      expect(line.tied).toEqual([p.b2, p.c2, p.d2].sort());
    });
  });

  it('RUL-010 AC2, AC4: level players placed clear have their seeds drawn while the tie behind them is still open', async () => {
    await withApp(async ({ db, get, send }) => {
      const p = await levelRunnersUp(db, 10, ['a', 'b', 'c', 'd', 'e', 'f']); // six level for four spots
      await send('POST', 'd1/seed-draw');
      await send('POST', 'd1/tie-decider', { decider: 'mini_round_robin' });
      // a2, b2 and c2 beat d2, e2 and f2; each three beat each other in a circle
      const low = [p.d2!, p.e2!, p.f2!];
      await playMini(db, {
        [p.a2!]: [p.b2!, ...low], [p.b2!]: [p.c2!, ...low], [p.c2!]: [p.a2!, ...low],
        [p.d2!]: [p.e2!], [p.e2!]: [p.f2!], [p.f2!]: [p.d2!],
      });
      const { body: open } = await get('d1/qualifiers');
      expect(open).toMatchObject({ status: 'ties_to_settle', drawPending: true, lastSpotTie: { spots: 1 } });
      expect(ids(open.lastSpotTie.players).sort()).toEqual([...low].sort());
      expect(open.qualifiers.slice(6)).toMatchObject([1, 2, 3].map(() => ({ seed: 7, seedTo: 9, seedFinal: false })));
      expect((await send('POST', 'd1/seed-draw')).body).toMatchObject({ drawn: 1 });
      const drawn = ids((await get('d1/qualifiers')).body.qualifiers.slice(6));
      expect([...drawn].sort()).toEqual([p.a2, p.b2, p.c2].sort());
      const { body } = await send('POST', 'd1/tie-decider', { decider: 'draw' });
      const { body: settled } = await get('d1/qualifiers');
      expect(settled.status).toBe('settled');
      expect(ids(settled.qualifiers.slice(6))).toEqual([...drawn, body.chosen[0]]);
    });
  });

  /** The first-round match of `x` and `y`, and its result changed to a 2-0 of `winner` with the given points for the loser. */
  async function changed(db: Db, x: string, y: string, winner: string, loserPoints = 5) {
    const m = (await deciderMatches(db)).find((r) => [r.playerAId, r.playerBId].includes(x) && [r.playerAId, r.playerBId].includes(y))!;
    const aWins = m.playerAId === winner;
    const sets = [1, 2].map(() => ({ pointsA: aWins ? 11 : loserPoints, pointsB: aWins ? loserPoints : 11 }));
    return { match: m, sets, change: { matchId: m.id, status: 'completed', winnerId: winner, games: sets.map((g, i) => ({ index: i + 1, ...g })) } };
  }

  /** A correction of the first decider that moves only who is still tied; a second mini round-robin waits (`matchIds`). */
  async function tieOnlyCorrection({ db, send }: Pick<Ctx, 'db' | 'send'>) {
    const p = await levelRunnersUp(db, 8, ['a', 'b', 'c', 'd', 'e']); // five level for three spots
    await send('POST', 'd1/tie-decider', { decider: 'mini_round_robin' });
    // b2 and d2 are clear; a2, c2 and e2 are level for the last spot
    const trio = [p.a2!, p.c2!, p.e2!];
    await playMini(db, {
      [p.b2!]: [p.d2!, ...trio], [p.d2!]: trio, [p.a2!]: [p.c2!], [p.c2!]: [p.e2!], [p.e2!]: [p.a2!],
    });
    const correction = await changed(db, p.b2!, p.a2!, p.b2!, 3); // the same winner; a2 falls behind c2 and e2
    const { body } = await send('POST', 'd1/tie-decider', { decider: 'mini_round_robin' });
    return { ...correction, matchIds: body.matchIds as string[] };
  }

  it('ADM-006 AC5, BRK-003 AC2: a corrected first decider that takes the tie from the next one needs a confirm, and is refused once that one has started', async () => {
    await withApp(async ({ db, get, send }) => {
      const p = await partlySeparated({ db, send });
      const { match, sets } = await changed(db, p.e2!, p.b2!, p.b2!); // b2 and e2 are then first and second
      const edit = (confirm?: boolean) =>
        send('POST', `../t/current/matches/${match.id}/edit`, { version: match.version, status: 'completed', sets, ...(confirm ? { confirm } : {}) });
      const { body } = await send('POST', 'd1/tie-decider', { decider: 'mini_round_robin' });
      const second = async () => (await deciderMatches(db)).filter((m) => body.matchIds.includes(m.id));
      const called = (await second()).find((m) => m.status === 'called')!;
      expect(called.tableId).not.toBeNull();

      await db.update(matches).set({ status: 'in_play' }).where(eq(matches.id, called.id));
      const refused = await edit(true);
      expect([refused.res.status, refused.body.code]).toEqual([409, 'CORRECTION_WINNER_BLOCKED']);

      await db.update(matches).set({ status: 'called' }).where(eq(matches.id, called.id));
      const asked = await edit();
      expect([asked.res.status, asked.body.code]).toEqual([409, 'KNOCK_ON_CONFIRM_REQUIRED']);
      expect((await edit(true)).res.status).toBe(200);
      const { body: after } = await get('d1/qualifiers');
      expect(after.status).toBe('settled');
      expect(ids(after.qualifiers.slice(5))).toEqual([p.b2, p.e2]);
      expect((await second()).map((m) => m.tableId)).toEqual([null, null, null]); // out of the queues
    });
  });

  it('ADM-006 AC5: a correction that swaps the seeds of two clear players under a later decider needs a confirm', async () => {
    await withApp(async ({ db, send }) => {
      const p = await levelRunnersUp(db, 8, ['a', 'b', 'c', 'd', 'e']); // five level for three spots
      await send('POST', 'd1/tie-decider', { decider: 'mini_round_robin' });
      const trio = [p.c2!, p.d2!, p.e2!];
      await playMini(db, {
        [p.a2!]: [p.b2!, ...trio], [p.b2!]: trio, [p.c2!]: [p.d2!], [p.d2!]: [p.e2!], [p.e2!]: [p.c2!],
      });
      await send('POST', 'd1/tie-decider', { decider: 'mini_round_robin' });
      const preview = await previewResultChange(db, (await changed(db, p.a2!, p.b2!, p.b2!)).change);
      expect(preview).toMatchObject({ advancesChange: true, needsReset: false, qualifiers: { added: [], removed: [], seedsChanged: true } });
    });
  });

  it('ADM-006 AC2, AC5: a correction that changes only who is still tied says so and needs a confirm, and is refused once the next decider has started', async () => {
    await withApp(async ({ db, send }) => {
      const { change, matchIds } = await tieOnlyCorrection({ db, send });
      const only = { added: [], removed: [], seedsChanged: false, tieChanged: true };
      expect(await previewResultChange(db, change)).toMatchObject({ advancesChange: true, needsReset: false, qualifiers: only });
      await db.update(matches).set({ status: 'in_play' }).where(eq(matches.id, matchIds[0]!));
      expect(await previewResultChange(db, change)).toMatchObject({ advancesChange: true, needsReset: true, qualifiers: only });
    });
  });

  // #1610: the audit entry of a confirmed correction that moves nobody but the tie, ids only.
  const tieOnlyAudit = { confirmed: true, added: [], removed: [], seedsChanged: false, tieChanged: true, reset: [] };

  it('ADM-006 AC3: the audit entry of a confirmed edit that changes only who is still tied says so', async () => {
    await withApp(async ({ db, send }) => {
      const { match, sets } = await tieOnlyCorrection({ db, send });
      const { res } = await send('POST', `../t/current/matches/${match.id}/edit`, { version: match.version, status: 'completed', sets, confirm: true });
      expect(res.status).toBe(200);
      const [entry] = await db.select().from(auditEntries).where(eq(auditEntries.what, 'match.edit'));
      expect((entry!.after as { knockOn: unknown }).knockOn).toEqual(tieOnlyAudit);
    });
  });

  it("SCO-012 AC2: the audit entry of a referee's confirmed correction that changes only who is still tied says so", async () => {
    await withApp(async ({ db, send }) => {
      const { match, sets } = await tieOnlyCorrection({ db, send });
      const pin = String(randomInt(100000, 999999));
      await updateTournamentDetails(db, { refereePinHash: await hashPin(pin), pinVersion: 1 }, 'admin@example.test');
      const app = createApp({ db });
      const headers = { 'Content-Type': 'application/json' };
      const signin = await app.request('/api/referee/signin', { method: 'POST', headers, body: JSON.stringify({ pin }) });
      const cookie = signin.headers.get('set-cookie')!.split(';')[0]!;
      const res = await app.request(`/api/referee/matches/${match.id}/correct`, {
        method: 'POST', headers: { ...headers, cookie, 'x-request-id': randomUUID() },
        body: JSON.stringify({ version: match.version, refereeName: 'Martin Tóth', sets, confirm: true }),
      });
      expect(res.status).toBe(200);
      const [entry] = await db.select().from(auditEntries).where(eq(auditEntries.what, 'match.correct'));
      expect((entry!.after as { knockOn: unknown }).knockOn).toEqual(tieOnlyAudit);
    });
  });

  it('ADM-006 AC5: a correction of the first decider that moves nobody is applied although the next one was played', async () => {
    await withApp(async ({ db, send }) => {
      const p = await partlySeparated({ db, send });
      const typo = await changed(db, p.c2!, p.d2!, p.c2!, 3); // c2 is now clear second, as the next decider says too
      const { body } = await send('POST', 'd1/tie-decider', { decider: 'mini_round_robin' });
      const beats: Record<string, string[]> = { [p.c2!]: [p.b2!, p.d2!], [p.b2!]: [p.d2!] };
      for (const m of (await deciderMatches(db)).filter((x) => body.matchIds.includes(x.id))) {
        await finishMatch(db, m.id, beats[m.playerAId!]?.includes(m.playerBId!) ? m.playerAId! : m.playerBId!);
      }
      expect(await previewResultChange(db, typo.change)).toMatchObject({ advancesChange: false, needsReset: false });
    });
  });

  it('ADM-006 AC5: a played decider in the middle still refuses the correction when a draw settled the last spot', async () => {
    await withApp(async ({ db, get, send }) => {
      const p = await levelRunnersUp(db, 9, ['a', 'b', 'c', 'd', 'e', 'f']); // six level for three spots
      const five = [p.b2!, p.c2!, p.d2!, p.e2!, p.f2!];
      await send('POST', 'd1/tie-decider', { decider: 'mini_round_robin' });
      // a2 wins every match; the other five each beat the next two in a circle
      await playMini(db, { [p.a2!]: five, ...Object.fromEntries(five.map((id, i) => [id, [five[(i + 1) % 5]!, five[(i + 2) % 5]!]])) });
      const first = await changed(db, p.a2!, p.b2!, p.b2!);
      const { body } = await send('POST', 'd1/tie-decider', { decider: 'mini_round_robin' });
      expect(body.matchIds).toHaveLength(10);
      // b2 wins every match, c2 loses every match; d2, e2 and f2 beat each other in a circle for the last spot. The
      // correction gives that spot to c2, so it moves a qualifier whoever the random draw below chooses.
      const beats: Record<string, string[]> = {
        [p.b2!]: five, [p.d2!]: [p.e2!, p.c2!], [p.e2!]: [p.f2!, p.c2!], [p.f2!]: [p.d2!, p.c2!],
      };
      for (const m of (await deciderMatches(db)).filter((x) => body.matchIds.includes(x.id))) {
        await finishMatch(db, m.id, beats[m.playerAId!]?.includes(m.playerBId!) ? m.playerAId! : m.playerBId!);
      }
      const { body: drawn } = await send('POST', 'd1/tie-decider', { decider: 'draw' });
      const { body: view } = await get('d1/qualifiers');
      expect(ids(view.qualifiers.slice(6))).toEqual([p.a2, p.b2, drawn.chosen[0]]);
      expect(await previewResultChange(db, first.change)).toMatchObject({ needsReset: true });
    });
  });

  it('RUL-010 AC1, AC2, BRK-003 AC2: a draw among the level players settles the spot left and nobody else moves', async () => {
    await withApp(async ({ db, get, send }) => {
      const p = await partlySeparated({ db, send });
      const { res, body } = await send('POST', 'd1/tie-decider', { decider: 'draw' });
      expect(res.status).toBe(200);
      expect(body.chosen).toHaveLength(1);
      expect([p.b2, p.c2, p.d2]).toContain(body.chosen[0]);
      const { body: settled } = await get('d1/qualifiers');
      expect(settled.status).toBe('settled');
      expect(ids(settled.qualifiers.slice(5))).toEqual([p.e2, body.chosen[0]]);
      expect(settled.lastSpotTie.decider).toMatchObject({ kind: 'draw', status: 'settled', chosen: body.chosen });
      expect((await get('d1/bracket-preview')).body).toMatchObject({ canConfirm: true, blocker: null });
      expect((await send('POST', 'd1/tie-decider', { decider: 'draw' })).res.status).toBe(409);
    });
  });

  it('RUL-010 AC2, BRK-003 AC2: a second mini round-robin is played by the level players only; the clear first keeps the better seed', async () => {
    await withApp(async ({ db, get, send }) => {
      const p = await partlySeparated({ db, send });
      const { body } = await send('POST', 'd1/tie-decider', { decider: 'mini_round_robin' });
      expect(body.matchIds).toHaveLength(3);
      const { body: waiting } = await get('d1/qualifiers');
      expect(waiting.lastSpotTie.decider).toMatchObject({ status: 'waiting', matchIds: body.matchIds });
      expect(waiting.qualifiers[5]).toMatchObject({ playerId: p.e2, seed: 6 });
      expect((await send('POST', 'd1/tie-decider', { decider: 'draw' })).res.status).toBe(409); // its matches are not played
      const beats: Record<string, string[]> = { [p.c2!]: [p.b2!, p.d2!], [p.b2!]: [p.d2!] };
      for (const m of (await deciderMatches(db)).filter((x) => body.matchIds.includes(x.id))) {
        await finishMatch(db, m.id, beats[m.playerAId!]?.includes(m.playerBId!) ? m.playerAId! : m.playerBId!);
      }
      const { body: settled } = await get('d1/qualifiers');
      expect(settled.status).toBe('settled');
      expect(ids(settled.qualifiers.slice(5))).toEqual([p.e2, p.c2]);
      expect(settled.qualifiers.map((q: { seed: number }) => q.seed)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    });
  });
});

describe('BRK-003 AC3: a random draw is made with a server seed, shown with its result and audited', () => {
  it('BRK-003 AC3: a draw takes the spot at once, its seed draws the same players again, and every tied player is audited', async () => {
    await withApp(async ({ db, get, send }) => {
      const p = await lastSpotScenario(db);
      const { res, body } = await send('POST', 'd1/tie-decider', { decider: 'draw' });
      expect(res.status).toBe(200);
      expect(body.chosen).toHaveLength(1);
      expect([p.a2, p.b2]).toContain(body.chosen[0]);
      await send('POST', 'd1/seed-draw'); // the level group winners also need their seed order (RUL-010 item 4)
      const { body: shown } = await get('d1/qualifiers');
      expect(shown.status).toBe('settled');
      expect((await get('d1/bracket-preview')).body).toMatchObject({ canConfirm: true, blocker: null });
      expect(shown.lastSpotTie.decider).toMatchObject({ kind: 'draw', status: 'settled', seed: body.seed, chosen: body.chosen });
      const again = drawTie({ players: [{ playerId: p.a2!, groupId: 'ga' }, { playerId: p.b2!, groupId: 'gb' }], spots: 1, position: 2 }, body.seed);
      expect(again.ok && again.draw.chosen).toEqual(body.chosen);
      const [row] = await db.select().from(divisions).where(eq(divisions.id, 'd1'));
      const stored = readStoredDraws(row!.tieDraw);
      expect(stored.ok && stored.draws.filter((d) => d.kind === 'tie_decider').map((d) => d.decider)).toEqual(['draw']);
      const audit = await db.select().from(auditEntries).where(eq(auditEntries.what, 'playoffs.tie_decider'));
      expect(audit.map((a) => a.playerId).sort()).toEqual([p.a2, p.b2].sort());
    });
  });

  it('BRK-003 AC3: once the spot is settled no decider is chosen again', async () => {
    await withApp(async ({ db, send }) => {
      await lastSpotScenario(db);
      await send('POST', 'd1/tie-decider', { decider: 'draw' });
      const again = await send('POST', 'd1/tie-decider', { decider: 'draw' });
      expect(again.res.status).toBe(409);
      expect(await deciderMatches(db)).toHaveLength(0);
    });
  });
});
