import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { describe, it, expect } from 'vitest';
import { createApp } from '../../../app.js';
import { createTestDatabase } from '../../../lib/test-db.js';
import { divisions } from '../../divisions/schema.js';
import { games, matches } from '../../scoring/schema.js';
import { tournaments } from '../../tournament/schema.js';
import { addPlayers, seedBase, symmetricGroup, withApp, type Ctx, type Db } from '../../playoffs/helpers.test-util.js';
import { publicBracketSchema } from '../schemas.js';
import { bracketOrder } from '../bracket.js';
import { expectPublicResponse } from './public-fields.js';

/** Values seeded on every player that must never reach a public answer (PRV-001). */
const PRIVATE = ['+421900111222', 'example.test', 'test-token-not-real', 'device-secret', '"age"', '"sex"', 'phone', 'email', 'Hash'];

/** Three alike groups of three, top 2 advance: six qualifiers, bracket of 8 with byes for seeds 1 and 2 (rounds 1-3). */
async function confirmed(ctx: Ctx) {
  await seedBase(ctx.db, { mode: 'per_group', count: 2 });
  const p = await addPlayers(ctx.db, ['a1', 'a2', 'a3', 'b1', 'b2', 'b3', 'c1', 'c2', 'c3']);
  await symmetricGroup(ctx.db, 'ga', [p.a1!, p.a2!, p.a3!]);
  await symmetricGroup(ctx.db, 'gb', [p.b1!, p.b2!, p.b3!]);
  await symmetricGroup(ctx.db, 'gc', [p.c1!, p.c2!, p.c3!]);
  expect((await ctx.send('POST', 'd1/seed-draw')).res.status).toBe(200);
  const preview = await ctx.get('d1/bracket-preview');
  expect((await ctx.send('POST', 'd1/bracket', { mode: 'byes', version: preview.body.version })).res.status).toBe(201);
  return p;
}

/** A public GET with no cookie and no session. */
async function publicGet(db: Db, path: string) {
  const res = await createApp({ db }).request(path);
  const text = await res.text();
  return { res, text, body: text ? JSON.parse(text) : null };
}

type M = { id: string; round: number; status: string; nextMatchId: string | null; nextSlot: 'A' | 'B' | null; loserNextMatchId: string | null; loserNextSlot: 'A' | 'B' | null; playerA: { id: string; name: string } | null; playerB: { id: string; name: string } | null; winnerId: string | null; sets: unknown[]; setsWonA: number | null; setsWonB: number | null };

describe('DSH-005 / PLT-002 AC1: the public bracket per division (server part, #423)', () => {
  it('DSH-005 AC1, PLT-002 AC1: one bracket per division, rounds in order as columns, each match linked to the match and slot its winner goes to; no sign-in', async () => {
    await withApp(async (ctx) => {
      await confirmed(ctx);
      const { res, body } = await publicGet(ctx.db, '/api/public/bracket');
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(body.divisions).toHaveLength(1);
      const d = body.divisions[0];
      expect(d).toMatchObject({ id: 'd1', name: 'Muži', stage: 'playoffs' });
      expect(d.rounds.map((r: { round: number }) => r.round)).toEqual([1, 2, 3]);
      expect(d.rounds.map((r: { matches: unknown[] }) => r.matches.length)).toEqual([2, 2, 1]);

      const all: M[] = d.rounds.flatMap((r: { matches: M[] }) => r.matches);
      const byId = new Map(all.map((m) => [m.id, m]));
      const final = d.rounds[2].matches[0] as M;
      expect(final.nextMatchId).toBeNull();
      for (const m of all.filter((x) => x.id !== final.id)) {
        // Every match before the final leads into the next round, slot A or B.
        expect(byId.get(m.nextMatchId!)!.round).toBe(m.round + 1);
        expect(['A', 'B']).toContain(m.nextSlot);
      }
      // Drawing order: the matches of a round are listed in the order of the slots they feed (no crossing lines).
      for (const [r, round] of d.rounds.slice(0, -1).entries()) {
        const next: M[] = d.rounds[r + 1].matches;
        const keys = (round.matches as M[]).map((m) => next.findIndex((n) => n.id === m.nextMatchId) * 2 + (m.nextSlot === 'B' ? 1 : 0));
        expect(keys).toEqual([...keys].sort((a, b) => a - b));
      }
      // Seeds 1 and 2 have byes: they are already in their semi-final; round 1 holds the two known pairings.
      expect(d.rounds[0].matches.every((m: M) => m.playerA && m.playerB)).toBe(true);
      expect(d.rounds[1].matches.every((m: M) => (m.playerA === null) !== (m.playerB === null))).toBe(true);
      expect(final.playerA).toBeNull();
      expect(final.playerB).toBeNull();
    });
  });

  it('DSH-005 AC2: live results: a match in play shows its status, a finished one its sets, sets won and winner, and the winner already stands in the next match', async () => {
    await withApp(async (ctx) => {
      await confirmed(ctx);
      const rows = await ctx.db.select().from(matches).where(and(eq(matches.divisionId, 'd1'), eq(matches.stage, 'playoff'), eq(matches.round, 1)));
      const [done, playing] = rows as [typeof rows[number], typeof rows[number]];
      // The first quarter-final is decided as the finish writes it, and its winner advances (BRK-005) before the refresh.
      await ctx.db.transaction(async (tx) => {
        await tx.update(matches).set({ status: 'completed', winnerId: done.playerBId }).where(eq(matches.id, done.id));
        await tx.insert(games).values([[5, 11], [9, 11]].map(([a, b], i) => ({ id: randomUUID(), matchId: done.id, index: i + 1, pointsA: a!, pointsB: b!, endedAt: new Date() })));
        const { emitBracketChanged } = await import('../../live/service.js');
        const { advanceDecidedMatches } = await import('../../playoffs/service.js');
        await advanceDecidedMatches(tx, 'current'); // as the finish paths do before the bracket refresh (#903)
        await emitBracketChanged(tx, { tournamentId: 'current' });
      });
      await ctx.db.update(matches).set({ status: 'in_play', refereeName: 'Martin Tóth', lockDeviceId: 'device-secret' }).where(eq(matches.id, playing.id));

      const { body, text } = await publicGet(ctx.db, '/api/public/bracket?divisionId=d1');
      const all: M[] = body.divisions[0].rounds.flatMap((r: { matches: M[] }) => r.matches);
      const shownDone = all.find((m) => m.id === done.id)!;
      expect(shownDone).toMatchObject({ status: 'completed', winnerId: done.playerBId, setsWonA: 0, setsWonB: 2 });
      expect(shownDone.sets).toEqual([{ pointsA: 5, pointsB: 11 }, { pointsA: 9, pointsB: 11 }]);
      expect(all.find((m) => m.id === playing.id)!.status).toBe('in_play');
      const next = all.find((m) => m.id === done.nextMatchId)!;
      const advanced = done.nextMatchSlot === 'A' ? next.playerA : next.playerB;
      expect(advanced?.id).toBe(done.playerBId);
      expect(advanced?.name).toMatch(/\S+ \S+/); // the full name
      expect(text).not.toContain('device-secret');
    });
  });

  it('DSH-005 AC3: the third-place match is shown with the bracket, apart from the rounds, linked from both semi-finals', async () => {
    await withApp(async (ctx) => {
      await confirmed(ctx);
      const { body } = await publicGet(ctx.db, '/api/public/bracket');
      const d = body.divisions[0];
      const third = d.thirdPlace as M;
      expect(third).not.toBeNull();
      expect(third.round).toBe(3);
      expect(third.nextMatchId).toBeNull();
      const all: M[] = d.rounds.flatMap((r: { matches: M[] }) => r.matches);
      expect(all.some((m) => m.id === third.id)).toBe(false);
      const semis = all.filter((m) => m.loserNextMatchId === third.id);
      expect(semis).toHaveLength(2);
      expect(semis.map((s) => s.loserNextSlot).sort()).toEqual(['A', 'B']);
    });
  });

  it('PLT-002 AC2, PRV-001 AC2: public fields only: strict schema, no private key, and no age, sex, contact detail, token or device in the body', async () => {
    await withApp(async (ctx) => {
      await confirmed(ctx);
      const rows = await ctx.db.select().from(matches).where(and(eq(matches.divisionId, 'd1'), eq(matches.round, 1), eq(matches.stage, 'playoff')));
      await ctx.db.update(matches).set({ status: 'in_play', refereeName: 'Martin Tóth', lockDeviceId: 'device-secret' }).where(eq(matches.id, rows[0]!.id));
      const { res, text, body } = await publicGet(ctx.db, '/api/public/bracket');
      expect(res.status).toBe(200);
      expectPublicResponse(body, publicBracketSchema);
      for (const p of PRIVATE) expect(text).not.toContain(p);
      const keys = new Set<string>();
      const walk = (v: unknown) => {
        if (Array.isArray(v)) v.forEach(walk);
        else if (v && typeof v === 'object') for (const [k, c] of Object.entries(v)) { keys.add(k); walk(c); }
      };
      walk(body);
      for (const k of ['age', 'sex', 'phone', 'email', 'personalTokenHash', 'lockDeviceId', 'refereeName', 'status_reason']) expect(keys.has(k)).toBe(false);
    });
  });

  it('PLT-002 AC1: a division without a confirmed bracket has no rounds; the filter by division works; an unknown division is an empty list; a bad id is a 400', async () => {
    await withApp(async (ctx) => {
      await confirmed(ctx);
      await ctx.db.insert(divisions).values({ id: 'd2', tournamentId: 'current', name: 'Ženy', stage: 'group_stage' });
      const both = await publicGet(ctx.db, '/api/public/bracket');
      expect(both.body.divisions.map((d: { id: string }) => d.id)).toEqual(['d1', 'd2']); // Muži before Ženy (equal ages and sex rule, so by name)
      expect(both.body.divisions[1]).toEqual({ id: 'd2', name: 'Ženy', stage: 'group_stage', rounds: [], thirdPlace: null });
      const one = await publicGet(ctx.db, '/api/public/bracket?divisionId=d2');
      expect(one.body.divisions.map((d: { id: string }) => d.id)).toEqual(['d2']);
      expect((await publicGet(ctx.db, '/api/public/bracket?divisionId=nope')).body).toEqual({ divisions: [] });
      const bad = await publicGet(ctx.db, `/api/public/bracket?divisionId=${encodeURIComponent('a\u0000b')}`);
      expect(bad.res.status).toBe(400);
    });
  });

  it('PLT-002 AC1: with no tournament the bracket is a 404', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      expect((await db.select().from(tournaments)).length).toBe(0);
      expect((await publicGet(db, '/api/public/bracket')).res.status).toBe(404);
    } finally {
      await cleanup();
    }
  });
});

describe('DSH-005 AC1: drawing order of a bracket', () => {
  it('DSH-005 AC1: feeders are ordered by the position and slot they feed, the third-place match is left out, and an unlinked match is kept last', () => {
    const rows = [
      { id: 'f', round: 2, nextMatchId: null, nextMatchSlot: null, loserNextMatchId: null },
      { id: 't', round: 2, nextMatchId: null, nextMatchSlot: null, loserNextMatchId: null },
      { id: 's2', round: 1, nextMatchId: 'f', nextMatchSlot: 'A' as const, loserNextMatchId: 't' },
      { id: 's1', round: 1, nextMatchId: 'f', nextMatchSlot: 'B' as const, loserNextMatchId: 't' },
      { id: 'x', round: 1, nextMatchId: 'gone', nextMatchSlot: 'A' as const, loserNextMatchId: null },
    ];
    expect(bracketOrder(rows).map((m) => m.id)).toEqual(['f', 's2', 's1', 'x']);
  });
});
