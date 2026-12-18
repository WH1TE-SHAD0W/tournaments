import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { events } from '../../lib/events.js';
import { auditEntries } from '../audit/schema.js';
import { emitBracketChanged } from '../live/service.js';
import { matches, games } from '../scoring/schema.js';
import { liveMatchStates } from '../scoring/live-schema.js';
import { tables } from '../tables/schema.js';
import { hashPin, updateTournamentDetails } from '../tournament/service.js';
import { createApp } from '../../app.js';
import { advanceDecidedMatches } from './service.js';
import { addPlayers, seedBase, symmetricGroup, withApp, type Ctx, type Db } from './helpers.test-util.js';

const PIN = '4321';

afterEach(() => {
  vi.restoreAllMocks();
});

type Row = typeof matches.$inferSelect;

/**
 * Two alike groups of three, top 2 advance: four qualifiers, so the confirmed bracket (mode byes, size 4) has two
 * semi-finals in round 1 and, in round 2, the final and the third-place match. Returns the four matches.
 */
async function confirmedBracket(ctx: Ctx) {
  await seedBase(ctx.db, { mode: 'per_group', count: 2 });
  const p = await addPlayers(ctx.db, ['a1', 'a2', 'a3', 'b1', 'b2', 'b3']);
  await symmetricGroup(ctx.db, 'ga', [p.a1!, p.a2!, p.a3!]);
  await symmetricGroup(ctx.db, 'gb', [p.b1!, p.b2!, p.b3!]);
  expect((await ctx.send('POST', 'd1/seed-draw')).res.status).toBe(200);
  const preview = await ctx.get('d1/bracket-preview');
  const confirmed = await ctx.send('POST', 'd1/bracket', { mode: 'byes', version: preview.body.version });
  expect(confirmed.res.status).toBe(201);
  return bracket(ctx.db);
}

async function bracket(db: Db) {
  const rows = await db.select().from(matches).where(and(eq(matches.divisionId, 'd1'), eq(matches.stage, 'playoff')));
  const semis = rows.filter((m) => m.round === 1).sort((a, b) => (a.nextMatchSlot ?? '').localeCompare(b.nextMatchSlot ?? ''));
  const final = rows.find((m) => m.round === 2 && rows.some((s) => s.nextMatchId === m.id))!;
  const third = rows.find((m) => m.round === 2 && rows.some((s) => s.loserNextMatchId === m.id))!;
  expect(semis).toHaveLength(2);
  return { semis: semis as [Row, Row], final, third };
}

const row = async (db: Db, id: string) => (await db.select().from(matches).where(eq(matches.id, id)))[0]!;
const advanceAudits = (db: Db) => db.select().from(auditEntries).where(eq(auditEntries.what, 'playoffs.advance'));

/** A referee session with the shared PIN (SCO-001), for the real finish and walkover routes. */
async function referee(db: Db) {
  await updateTournamentDetails(db, { refereePinHash: await hashPin(PIN), pinVersion: 1 }, 'admin@example.test');
  const app = createApp({ db });
  const signin = await app.request('/api/referee/signin', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: PIN }),
  });
  const cookie = signin.headers.get('set-cookie')!.split(';')[0]!;
  return (id: string, path: string, body: unknown) =>
    Promise.resolve(app.request(`/api/referee/matches/${id}/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie, 'x-request-id': randomUUID() },
      body: JSON.stringify(body),
    }));
}

/**
 * Puts a bracket match in play at table tbl-1 with two confirmed sets won by side A (or B), as the referee's taps
 * would leave it, and returns its version: the next call is the real `finish`.
 */
async function wonInPlay(db: Db, id: string, winner: 'A' | 'B'): Promise<number> {
  const when = new Date('2026-12-29T10:00:00.000Z');
  await db.update(matches).set({
    status: 'in_play', tableId: 'tbl-1', refereeName: 'Martin Tóth', lockDeviceId: 'device-1', lockExpiry: new Date(Date.now() + 600_000),
  }).where(eq(matches.id, id));
  await db.update(tables).set({ status: 'in_play' }).where(eq(tables.id, 'tbl-1'));
  const sets: Array<[number, number]> = winner === 'A' ? [[11, 7], [11, 5]] : [[7, 11], [5, 11]];
  for (const [i, [a, b]] of sets.entries()) {
    await db.insert(games).values({ id: randomUUID(), matchId: id, index: i + 1, pointsA: a, pointsB: b, startedAt: when, endedAt: when });
  }
  await db.insert(liveMatchStates).values({ matchId: id, currentSet: 2, pointsA: sets[1]![0], pointsB: sets[1]![1], firstServer: 'A', lastTapSeq: 30 });
  return (await row(db, id)).version;
}

/** Frees the other matches that the confirmation called at tbl-1, so the match under test can be played there. */
async function onlyThisAtTable(db: Db, id: string) {
  const at = await db.select().from(matches).where(eq(matches.tableId, 'tbl-1'));
  for (const m of at) if (m.id !== id && m.status !== 'completed') await db.update(matches).set({ status: 'scheduled' }).where(eq(matches.id, m.id));
}

describe('BRK-005 AC1: a finished bracket match sends its winner to the next match', () => {
  it('BRK-005 AC1, PLT-001: finishing a semi-final through the referee route fills the final\'s linked slot in the same request, raises its version and audits it with ids only; the final waits for its other player', async () => {
    await withApp(async (ctx) => {
      const { semis, final } = await confirmedBracket(ctx);
      expect(final.playerAId).toBeNull();
      expect(final.playerBId).toBeNull();
      const send = await referee(ctx.db);
      const [semi] = semis;
      await onlyThisAtTable(ctx.db, semi.id);
      const version = await wonInPlay(ctx.db, semi.id, 'A');
      const res = await send(semi.id, 'finish', { version, seq: 31, deviceId: 'device-1' });
      expect(res.status).toBe(200);

      const after = await row(ctx.db, final.id);
      const slot = semi.nextMatchSlot === 'A' ? after.playerAId : after.playerBId;
      expect(slot).toBe(semi.playerAId);
      expect(semi.nextMatchSlot === 'A' ? after.playerBId : after.playerAId).toBeNull();
      expect(after.status).toBe('scheduled');
      expect(after.version).toBe(final.version + 1);
      // Not dealt yet: only one player is known.
      expect(after.tableId).toBeNull();

      const audits = await advanceAudits(ctx.db);
      expect(audits.filter((a) => a.matchId === final.id)).toHaveLength(1);
      expect(audits.find((a) => a.matchId === final.id)!.after).toMatchObject({ slot: semi.nextMatchSlot, playerId: semi.playerAId, as: 'winner', fromMatchId: semi.id });
      expect(JSON.stringify(audits)).not.toContain('Horváth');
    });
  });

  it('BRK-005 AC1: once both semi-finals are decided the final has its two players, stays scheduled and is dealt into a table queue', async () => {
    await withApp(async (ctx) => {
      const { semis, final } = await confirmedBracket(ctx);
      const send = await referee(ctx.db);
      await onlyThisAtTable(ctx.db, semis[0].id);
      const v1 = await wonInPlay(ctx.db, semis[0].id, 'A');
      expect((await send(semis[0].id, 'finish', { version: v1, seq: 31, deviceId: 'device-1' })).status).toBe(200);
      await onlyThisAtTable(ctx.db, semis[1].id);
      const v2 = await wonInPlay(ctx.db, semis[1].id, 'B');
      expect((await send(semis[1].id, 'finish', { version: v2, seq: 31, deviceId: 'device-1' })).status).toBe(200);

      const after = await row(ctx.db, final.id);
      const expected = { A: '', B: '' };
      expected[semis[0].nextMatchSlot!] = semis[0].playerAId!;
      expected[semis[1].nextMatchSlot!] = semis[1].playerBId!;
      expect([after.playerAId, after.playerBId]).toEqual([expected.A, expected.B]);
      expect(['scheduled', 'called']).toContain(after.status);
      expect(after.tableId).toBe('tbl-1');
    });
  });

  it('BRK-005 AC1: a walkover in a semi-final advances its winner too (the same bracket refresh)', async () => {
    await withApp(async (ctx) => {
      const { semis, final } = await confirmedBracket(ctx);
      const send = await referee(ctx.db);
      const semi = await row(ctx.db, semis[1].id);
      const res = await send(semi.id, 'walkover', { version: semi.version, refereeName: 'Martin Tóth', deviceId: 'device-1', winner: 'B' });
      expect(res.status).toBe(200);
      const after = await row(ctx.db, final.id);
      expect(semi.nextMatchSlot === 'A' ? after.playerAId : after.playerBId).toBe(semi.playerBId);
    });
  });

  it('BRK-005 AC1: the slot is filled in the finishing transaction: a rollback leaves it empty, and the bracket event goes out after it is filled', async () => {
    await withApp(async (ctx) => {
      const { semis, final } = await confirmedBracket(ctx);
      const [semi] = semis;
      await expect(ctx.db.transaction(async (tx) => {
        await tx.update(matches).set({ status: 'completed', winnerId: semi.playerAId }).where(eq(matches.id, semi.id));
        await advanceDecidedMatches(tx, 'current'); // as the finish paths do before the bracket refresh (#903)
        await emitBracketChanged(tx, { tournamentId: 'current' });
        const inside = (await tx.select().from(matches).where(eq(matches.id, final.id)))[0]!;
        expect([inside.playerAId, inside.playerBId]).toContain(semi.playerAId);
        throw new Error('roll back');
      })).rejects.toThrow('roll back');
      const after = await row(ctx.db, final.id);
      expect([after.playerAId, after.playerBId]).toEqual([null, null]);
      expect(await advanceAudits(ctx.db)).toHaveLength(0);

      const seen: string[] = [];
      const emit = events.emit;
      vi.spyOn(events, 'emit').mockImplementation(async (tx, table, event) => {
        if (event.kind === 'refresh' && event.what === 'bracket') {
          const m = (await tx.select().from(matches).where(eq(matches.id, final.id)))[0]!;
          seen.push(m.playerAId ?? m.playerBId ?? 'empty');
        }
        return emit(tx, table, event);
      });
      await ctx.db.transaction(async (tx) => {
        await tx.update(matches).set({ status: 'completed', winnerId: semi.playerAId }).where(eq(matches.id, semi.id));
        await advanceDecidedMatches(tx, 'current'); // as the finish paths do before the bracket refresh (#903)
        await emitBracketChanged(tx, { tournamentId: 'current' });
      });
      expect(seen.length).toBeGreaterThan(0);
      expect(seen.every((s) => s === semi.playerAId)).toBe(true);
    });
  });

  it('BRK-005 AC1: advancing again changes nothing, and a slot that holds another player (a corrected winner, item 3) is left alone', async () => {
    await withApp(async (ctx) => {
      const { semis, final } = await confirmedBracket(ctx);
      const [semi] = semis;
      await ctx.db.update(matches).set({ status: 'completed', winnerId: semi.playerAId }).where(eq(matches.id, semi.id));
      const first = await ctx.db.transaction((tx) => advanceDecidedMatches(tx, 'current'));
      expect(first.filled.map((f) => f.matchId).sort()).toEqual([final.id, (await bracket(ctx.db)).third.id].sort());
      const version = (await row(ctx.db, final.id)).version;

      const again = await ctx.db.transaction((tx) => advanceDecidedMatches(tx, 'current'));
      expect(again).toEqual({ filled: [], ready: [] });
      expect((await row(ctx.db, final.id)).version).toBe(version);

      // The winner changes afterwards (a correction): the rule refuses (`slot_taken`) and nothing is written here.
      await ctx.db.update(matches).set({ winnerId: semi.playerBId }).where(eq(matches.id, semi.id));
      const corrected = await ctx.db.transaction((tx) => advanceDecidedMatches(tx, 'current'));
      expect(corrected.filled).toEqual([]);
      const after = await row(ctx.db, final.id);
      expect([after.playerAId, after.playerBId]).toContain(semi.playerAId);
      expect((await advanceAudits(ctx.db))).toHaveLength(2);
    });
  });
});

describe('BRK-005 AC2: the semi-final losers fill the third-place match', () => {
  it('BRK-005 AC2: each semi-final\'s loser goes to its slot of the third-place match; with both, it is dealt like any match', async () => {
    await withApp(async (ctx) => {
      const { semis, third } = await confirmedBracket(ctx);
      const send = await referee(ctx.db);
      await onlyThisAtTable(ctx.db, semis[0].id);
      const v1 = await wonInPlay(ctx.db, semis[0].id, 'A');
      expect((await send(semis[0].id, 'finish', { version: v1, seq: 31, deviceId: 'device-1' })).status).toBe(200);

      let after = await row(ctx.db, third.id);
      expect(semis[0].loserNextMatchSlot === 'A' ? after.playerAId : after.playerBId).toBe(semis[0].playerBId);
      expect(after.tableId).toBeNull();
      const audit = (await advanceAudits(ctx.db)).find((a) => a.matchId === third.id)!;
      expect(audit.after).toMatchObject({ as: 'loser', playerId: semis[0].playerBId, fromMatchId: semis[0].id });

      const semi2 = await row(ctx.db, semis[1].id);
      expect((await send(semi2.id, 'walkover', { version: semi2.version, refereeName: 'Martin Tóth', deviceId: 'device-1', winner: 'A' })).status).toBe(200);
      after = await row(ctx.db, third.id);
      expect(semis[1].loserNextMatchSlot === 'A' ? after.playerAId : after.playerBId).toBe(semis[1].playerBId);
      expect(after.playerAId).not.toBeNull();
      expect(after.playerBId).not.toBeNull();
      expect(['scheduled', 'called']).toContain(after.status);
      expect(after.tableId).toBe('tbl-1');
      // The final's players are the two semi-final winners, never a loser.
      const final = await row(ctx.db, semis[0].nextMatchId!);
      expect([final.playerAId, final.playerBId].sort()).toEqual([semis[0].playerAId, semis[1].playerAId].sort());
    });
  });
});
