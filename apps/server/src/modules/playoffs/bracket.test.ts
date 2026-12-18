import { randomUUID } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import { describe, it, expect } from 'vitest';
import { auditEntries } from '../audit/schema.js';
import { divisions } from '../divisions/schema.js';
import { groups, groupMemberships } from '../divisions/group-schema.js';
import { matches } from '../scoring/schema.js';
import { addPlayers, pendingMatch, seedBase, symmetricGroup, withApp, type Ctx, type Db } from './helpers.test-util.js';

/** Three alike groups of three (1st beats 2nd and 3rd), top 2 advance: 6 qualifiers once the seed draw is made. */
async function settledDivision(ctx: Ctx, settings?: string) {
  await seedBase(ctx.db, { mode: 'per_group', count: 2, settings });
  const p = await addPlayers(ctx.db, ['a1', 'a2', 'a3', 'b1', 'b2', 'b3', 'c1', 'c2', 'c3']);
  await symmetricGroup(ctx.db, 'ga', [p.a1!, p.a2!, p.a3!]);
  await symmetricGroup(ctx.db, 'gb', [p.b1!, p.b2!, p.b3!]);
  await symmetricGroup(ctx.db, 'gc', [p.c1!, p.c2!, p.c3!]);
  const drawn = await ctx.send('POST', 'd1/seed-draw');
  expect(drawn.res.status).toBe(200);
  return p;
}

const playoffMatches = (db: Db) =>
  db.select().from(matches).where(and(eq(matches.divisionId, 'd1'), eq(matches.stage, 'playoff')));
const division = async (db: Db) => (await db.select().from(divisions).where(eq(divisions.id, 'd1')))[0]!;

describe('BRK-004 AC1: the preview shows the bracket in both modes with the matches each player would play', () => {
  it('BRK-004 AC1: both modes, byes by default, with fewest and most matches per player under each; the counts are shown once', async () => {
    await withApp(async (ctx) => {
      const p = await settledDivision(ctx);
      const { res, body } = await ctx.get('d1/bracket-preview');
      expect(res.status).toBe(200);
      expect(body.status).toBe('settled');
      expect(body.canConfirm).toBe(true);
      expect(body.blocker).toBeNull();
      expect(body.defaultMode).toBe('byes');
      expect(body.version).toMatch(/^[0-9a-f]{32}$/);
      expect(body.qualifiers.map((q: { seed: number }) => q.seed)).toEqual([1, 2, 3, 4, 5, 6]);
      const qualified = new Set(body.qualifiers.map((q: { playerId: string }) => q.playerId));
      expect(qualified).toEqual(new Set([p.a1, p.a2, p.b1, p.b2, p.c1, p.c2]));
      expect(body.brackets.byes.mode).toBe('byes');
      expect(body.brackets.byes.size).toBe(8);
      expect(body.brackets.byes.byes).toEqual([1, 2]);
      expect(body.brackets.play_in.mode).toBe('play_in');
      expect(body.brackets.play_in.size).toBe(4);
      // 6 qualifiers: seeds 1-2 play at most 2 matches, seeds 3-6 at most 3, in both modes (RUL-011 AC4).
      for (const mode of ['byes', 'play_in']) {
        expect(body.players.map((x: { counts: Record<string, { most: number }> }) => x.counts[mode]!.most)).toEqual([2, 2, 3, 3, 3, 3]);
      }
      expect(body.countsSameInBothModes).toBe(true);
    });
  });

  it('BRK-004 AC1: nothing is saved by the preview (no match, same stage and mode), and no age, sex or contact detail is sent', async () => {
    await withApp(async (ctx) => {
      await settledDivision(ctx);
      const before = await division(ctx.db);
      const { body, text } = await ctx.get('d1/bracket-preview');
      expect(body.canConfirm).toBe(true);
      expect(await playoffMatches(ctx.db)).toHaveLength(0);
      const after = await division(ctx.db);
      expect(after.stage).toBe(before.stage);
      expect(after.bracketMode).toBe(before.bracketMode);
      for (const field of ['age', 'sex', 'phone', 'email', 'personalTokenHash']) expect(text).not.toContain(`"${field}"`);
      expect(text).not.toContain('+421900111222');
    });
  });

  it('BRK-004 AC1: while a group match is unfinished there is no bracket to compare and nothing to confirm', async () => {
    await withApp(async (ctx) => {
      const p = await settledDivision(ctx);
      await pendingMatch(ctx.db, 'ga', p.a1!, p.a3!);
      // BRK-001 item 1 (#406): the preview no longer opens before every group match is finished; it is refused
      // with a code, so there is still no bracket to compare, no version to confirm with and nothing created.
      const { res, body } = await ctx.get('d1/bracket-preview');
      expect(res.status).toBe(409);
      expect(body).toEqual({ code: 'INVALID_STATE', field: 'group_stage_incomplete' });
      expect(body.brackets).toBeUndefined();
      expect(body.version).toBeUndefined();
      expect((await ctx.get('d1/qualifiers')).body.status).toBe('provisional');
    });
  });

  it('BRK-004 AC1: an unknown division is a 404', async () => {
    await withApp(async (ctx) => {
      await seedBase(ctx.db);
      expect((await ctx.get('nope/bracket-preview')).res.status).toBe(404);
    });
  });
});

describe('BRK-004 AC3: confirming creates the bracket matches with their links and each round\'s best-of', () => {
  it('BRK-004 AC3: every match is created with its links (winner to match X, slot A or B; semi-final losers to the third-place match)', async () => {
    await withApp(async (ctx) => {
      await settledDivision(ctx);
      const { body: preview } = await ctx.get('d1/bracket-preview');
      const { res, body } = await ctx.send('POST', 'd1/bracket', { mode: 'byes', version: preview.version });
      expect(res.status).toBe(201);
      const rows = await playoffMatches(ctx.db);
      // 6 qualifiers in a bracket of 8: 2 round 1 matches, 2 semi-finals, the third-place match and the final.
      expect(rows).toHaveLength(6);
      expect(new Set(body.matchIds)).toEqual(new Set(rows.map((r) => r.id)));
      const byId = new Map(rows.map((r) => [r.id, r]));
      const finals = rows.filter((r) => r.nextMatchId === null);
      expect(finals).toHaveLength(2); // the final and the third-place match lead nowhere
      const semis = rows.filter((r) => r.loserNextMatchId !== null);
      expect(semis).toHaveLength(2);
      const third = byId.get(semis[0]!.loserNextMatchId!)!;
      expect(semis.map((s) => s.loserNextMatchId)).toEqual([third.id, third.id]);
      expect(semis.map((s) => s.loserNextMatchSlot).sort()).toEqual(['A', 'B']);
      for (const r of rows) {
        expect(r.groupId).toBeNull();
        // Created `scheduled`; the head of a table queue is then called by the deal (TAB-005), as for group matches.
        expect(r.status).toBe(r.tableId !== null && r.queuePosition === 1 ? 'called' : 'scheduled');
        if (r.nextMatchId !== null) {
          expect(byId.has(r.nextMatchId)).toBe(true);
          expect(['A', 'B']).toContain(r.nextMatchSlot);
        }
        // Each slot is held by a known player or fed by exactly one link.
        for (const slot of ['A', 'B'] as const) {
          const known = slot === 'A' ? r.playerAId : r.playerBId;
          const feeders = rows.filter((f) => (f.nextMatchId === r.id && f.nextMatchSlot === slot) || (f.loserNextMatchId === r.id && f.loserNextMatchSlot === slot));
          expect(feeders.length + (known === null ? 0 : 1)).toBe(1);
        }
      }
    });
  });

  it('BRK-004 AC3: each match stores its round\'s best-of from the setup and the division (DIV-010)', async () => {
    await withApp(async (ctx) => {
      await settledDivision(ctx, JSON.stringify({ matchFormats: { group: 3, playoffRounds: { '1': 5, '3': 7 } } }));
      await ctx.db.update(divisions).set({ bestOfOverrides: JSON.stringify({ playoffRounds: { '2': 5 } }) }).where(eq(divisions.id, 'd1'));
      const { body: preview } = await ctx.get('d1/bracket-preview');
      expect((await ctx.send('POST', 'd1/bracket', { mode: 'byes', version: preview.version })).res.status).toBe(201);
      const rows = await playoffMatches(ctx.db);
      const bestOfByRound = Object.fromEntries([...new Set(rows.map((r) => r.round))].map((round) => [round, [...new Set(rows.filter((r) => r.round === round).map((r) => r.bestOf))]]));
      expect(bestOfByRound).toEqual({ 1: [5], 2: [5], 3: [7] }); // the final and the third-place match share round 3
    });
  });

  it('BRK-004 AC3: the known pairings are scheduled and dealt into the table queues; the others wait with an empty slot', async () => {
    await withApp(async (ctx) => {
      await settledDivision(ctx);
      const { body: preview } = await ctx.get('d1/bracket-preview');
      const { body } = await ctx.send('POST', 'd1/bracket', { mode: 'byes', version: preview.version });
      const rows = await playoffMatches(ctx.db);
      const ready = rows.filter((r) => r.playerAId !== null && r.playerBId !== null);
      expect(ready.map((r) => r.round)).toEqual([1, 1]); // seeds 3-6 play round 1; seeds 1 and 2 have byes
      expect(new Set(body.readyMatchIds)).toEqual(new Set(ready.map((r) => r.id)));
      expect(new Set(body.dealtMatchIds)).toEqual(new Set(ready.map((r) => r.id)));
      for (const r of ready) expect(r.tableId).toBe('tbl-1');
      for (const r of rows.filter((x) => !ready.includes(x))) {
        expect(r.tableId).toBeNull();
        expect(r.queuePosition).toBeNull();
      }
      const deal = await ctx.db.select().from(auditEntries).where(eq(auditEntries.what, 'table.deal_queues'));
      expect(deal.map((a) => a.matchId).sort()).toEqual(ready.map((r) => r.id).sort());
    });
  });

  it('BRK-004 AC3 Default: bracket matches are dealt ahead of the group matches another division still waits for', async () => {
    await withApp(async (ctx) => {
      await settledDivision(ctx);
      // Division d2 is still in its group stage with three group matches waiting in the pool (none on a table yet).
      await ctx.db.insert(divisions).values({ id: 'd2', tournamentId: 'current', name: 'Ženy', stage: 'group_stage' });
      const q = await addPlayers(ctx.db, ['x1', 'x2', 'x3']);
      await ctx.db.insert(groups).values({ id: 'gx', divisionId: 'd2', name: 'Skupina X', locked: true });
      await ctx.db.insert(groupMemberships).values([q.x1!, q.x2!, q.x3!].map((playerId, i) => ({ id: `gx-m${i}`, groupId: 'gx', playerId, position: i + 1 })));
      await ctx.db.insert(matches).values([
        { id: randomUUID(), divisionId: 'd2', groupId: 'gx', round: 1, playerAId: q.x1!, playerBId: q.x3!, status: 'scheduled' as const },
        { id: randomUUID(), divisionId: 'd2', groupId: 'gx', round: 2, playerAId: q.x2!, playerBId: q.x3!, status: 'scheduled' as const },
        { id: randomUUID(), divisionId: 'd2', groupId: 'gx', round: 3, playerAId: q.x1!, playerBId: q.x2!, status: 'scheduled' as const },
      ]);
      const { body: preview } = await ctx.get('d1/bracket-preview');
      const confirmed = await ctx.send('POST', 'd1/bracket', { mode: 'byes', version: preview.version });
      expect(confirmed.res.status).toBe(201);
      const queued = await ctx.db.select().from(matches).where(eq(matches.tableId, 'tbl-1'));
      const order = queued.sort((a, b) => a.queuePosition! - b.queuePosition!).map((m) => m.stage);
      // One table, queue depth 3: both known bracket matches first, then one group match of d2.
      expect(order).toEqual(['playoff', 'playoff', 'group']);
    });
  });

  it('BRK-004 AC3: play-in mode stores the mode and puts the lowest seeds in round 0, dealt first', async () => {
    await withApp(async (ctx) => {
      await settledDivision(ctx);
      const { body: preview } = await ctx.get('d1/bracket-preview');
      const { res, body } = await ctx.send('POST', 'd1/bracket', { mode: 'play_in', version: preview.version });
      expect(res.status).toBe(201);
      expect(body.mode).toBe('play_in');
      expect((await division(ctx.db)).bracketMode).toBe('play_in');
      const rows = await playoffMatches(ctx.db);
      const playIn = rows.filter((r) => r.round === 0);
      expect(playIn).toHaveLength(2);
      const seeds = new Map(preview.qualifiers.map((q: { playerId: string; seed: number }) => [q.playerId, q.seed]));
      expect(playIn.flatMap((r) => [seeds.get(r.playerAId!), seeds.get(r.playerBId!)]).sort()).toEqual([3, 4, 5, 6]);
      expect(rows.filter((r) => r.tableId !== null).map((r) => r.round)).toEqual([0, 0]);
    });
  });

  it('BRK-004 AC3, PLT-001: a confirmation on a stale preview is refused (409) and creates nothing', async () => {
    await withApp(async (ctx) => {
      await settledDivision(ctx);
      const { res, body } = await ctx.send('POST', 'd1/bracket', { mode: 'byes', version: '0'.repeat(32) });
      expect(res.status).toBe(409);
      expect(body.code).toBe('STALE_VERSION');
      expect(await playoffMatches(ctx.db)).toHaveLength(0);
      expect((await division(ctx.db)).stage).toBe('group_stage');
    });
  });

  it('BRK-004 AC3, PLT-001: refused (409) while the qualifiers are not final, and an invalid body is a 400', async () => {
    await withApp(async (ctx) => {
      const p = await settledDivision(ctx);
      const { body: preview } = await ctx.get('d1/bracket-preview');
      await pendingMatch(ctx.db, 'ga', p.a1!, p.a3!);
      const refused = await ctx.send('POST', 'd1/bracket', { mode: 'byes', version: preview.version });
      expect(refused.res.status).toBe(409);
      expect(refused.body.code).toBe('INVALID_STATE');
      expect((await ctx.send('POST', 'd1/bracket', { mode: 'double', version: preview.version })).res.status).toBe(400);
      expect((await ctx.send('POST', 'd1/bracket', { mode: 'byes' })).res.status).toBe(400);
      expect((await ctx.send('POST', 'd1/bracket', { mode: 'byes', version: preview.version, extra: 1 })).res.status).toBe(400);
      expect(await playoffMatches(ctx.db)).toHaveLength(0);
    });
  });

  it('BRK-004 AC3, PLT-001: a repeat with the same request id returns the first result; a second confirmation is refused', async () => {
    await withApp(async (ctx) => {
      await settledDivision(ctx);
      const { body: preview } = await ctx.get('d1/bracket-preview');
      const first = await ctx.send('POST', 'd1/bracket', { mode: 'byes', version: preview.version }, 'req-bracket-1');
      const repeat = await ctx.send('POST', 'd1/bracket', { mode: 'byes', version: preview.version }, 'req-bracket-1');
      expect(repeat.res.status).toBe(first.res.status);
      expect(repeat.body).toEqual(first.body);
      const again = await ctx.send('POST', 'd1/bracket', { mode: 'byes', version: preview.version });
      expect(again.res.status).toBe(409);
      expect(await playoffMatches(ctx.db)).toHaveLength(6);
      const { body: after } = await ctx.get('d1/bracket-preview');
      expect(after.status).toBe('confirmed');
      expect(after.blocker).toBe('confirmed');
      expect(after.canConfirm).toBe(false);
    });
  });
});

describe('BRK-001 AC3: confirming the bracket moves the division to playoffs', () => {
  it('BRK-001 AC3: the stage becomes playoffs through the divisions service, and the confirmation is audited with ids only', async () => {
    await withApp(async (ctx) => {
      await settledDivision(ctx);
      const { body: preview } = await ctx.get('d1/bracket-preview');
      const { body } = await ctx.send('POST', 'd1/bracket', { mode: 'byes', version: preview.version });
      expect(body.stage).toBe('playoffs');
      expect((await division(ctx.db)).stage).toBe('playoffs');
      const audit = await ctx.db.select().from(auditEntries).where(inArray(auditEntries.what, ['playoffs.confirm_bracket', 'division.update_stage']));
      expect(audit.map((a) => a.what).sort()).toEqual(['division.update_stage', 'playoffs.confirm_bracket']);
      const confirm = audit.find((a) => a.what === 'playoffs.confirm_bracket')!;
      expect(confirm.who).toBe('admin@example.test');
      expect(confirm.before).toMatchObject({ divisionId: 'd1', stage: 'group_stage', bracketMode: 'byes' });
      expect(confirm.after).toMatchObject({ divisionId: 'd1', stage: 'playoffs', bracketMode: 'byes' });
      expect((confirm.after as { matchIds: string[] }).matchIds.sort()).toEqual([...body.matchIds].sort());
      expect(JSON.stringify(confirm)).not.toContain('Horváth');
    });
  });
});
