import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import type { Db } from '../../../lib/db.js';
import { tournaments } from '../../tournament/schema.js';
import { auditEntries } from '../../audit/schema.js';
import { divisions } from '../../divisions/schema.js';
import { groups, groupMemberships } from '../../divisions/group-schema.js';
import { createDivisionsService } from '../../divisions/service.js';
import { players } from '../schema.js';
import { editPlayer, lockRegistrations, withdrawPlayer } from '../service.js';

// REG-007 item 1 and DIV-012 item 1: a withdrawn player made active again starts afresh, in the latest phase and in no
// division, like an accepted one. Synthetic Slovak names (docs/05-slovak.md).

const T = 'reactivate-t';
const service = createDivisionsService();

async function withDb(run: (db: Db) => Promise<void>) {
  const { db, cleanup } = await createTestDatabase();
  try {
    await db.insert(tournaments).values({ id: T, name: 'Vianočný turnaj', date: '2026-12-29', venue: 'Trnava', status: 'Running', refereePinHash: 'dummyhash' });
    await run(db);
  } finally {
    await cleanup();
  }
}

async function division(db: Db, id: string, extra: Partial<typeof divisions.$inferInsert> = {}) {
  await db.insert(divisions).values({ id, tournamentId: T, name: id, minAge: 0, maxAge: 120, sexRule: 'any', groupSize: 4, ...extra });
}

async function player(db: Db, name: string, extra: Partial<typeof players.$inferInsert> = {}) {
  const id = randomUUID();
  await db.insert(players).values({ id, tournamentId: T, name, age: 30, sex: 'M', status: 'active', source: 'admin', personalTokenHash: `h-${id}`, arrivedAt: new Date(), ...extra });
  return id;
}

const row = async (db: Db, id: string) => (await db.select().from(players).where(eq(players.id, id)))[0]!;

describe('REG-007 AC1, DIV-012 AC1: a withdrawn player made active again joins as a new one', () => {
  it('REG-007 AC1, DIV-012 AC1: he takes the latest phase, not the one he was withdrawn in', async () => {
    await withDb(async (db) => {
      await division(db, 'kids');
      const back = await player(db, 'Peter Novák', { divisionId: 'kids', divisionManual: true });
      const stays = await player(db, 'Ján Vlček', { divisionId: 'kids' });
      await withdrawPlayer(db, back, 'admin@example.test', T);
      await service.createNextPhase(db, T);
      expect(await row(db, stays)).toMatchObject({ phase: 2, divisionId: 'kids' });
      expect(await row(db, back)).toMatchObject({ status: 'withdrawn', phase: 1 });

      const arrivedAt = (await row(db, back)).arrivedAt;
      expect(await editPlayer(db, back, { status: 'active' }, 'admin@example.test', T)).toMatchObject({ status: 'active' });
      // ADM-021 Default: a withdrawn player keeps the arrival time.
      expect(await row(db, back)).toMatchObject({ status: 'active', phase: 2, divisionId: null, divisionManual: false, arrivedAt });

      // The point of the phase: the next start counts him and takes him.
      expect((await service.getDivisionGroupSizes(db, 'kids')).playerCount).toBe(2);
    });
  });

  it('REG-007 AC1, DIV-009 AC2: he leaves the division he kept after its lock when he has no group place in it', async () => {
    await withDb(async (db) => {
      await division(db, 'men', { stage: 'group_stage' });
      const back = await player(db, 'Peter Novák', { divisionId: 'men', divisionManual: true });
      await withdrawPlayer(db, back, 'admin@example.test', T);
      expect(await row(db, back)).toMatchObject({ status: 'withdrawn', divisionId: 'men' });
      await editPlayer(db, back, { status: 'active' }, 'admin@example.test', T);
      expect(await row(db, back)).toMatchObject({ status: 'active', divisionId: null, divisionManual: false });
      const [entry] = await db.select().from(auditEntries).where(eq(auditEntries.what, 'player.edit'));
      expect(entry).toMatchObject({ playerId: back, before: { status: 'withdrawn', divisionId: 'men' }, after: { status: 'active', divisionId: null } });
    });
  });

  it('REG-007 AC1: with a group place he stays withdrawn, and an edit of an active player moves nothing', async () => {
    await withDb(async (db) => {
      await division(db, 'men', { stage: 'group_stage' });
      await division(db, 'kids', { phase: 2 });
      await db.insert(groups).values({ id: 'men-a', divisionId: 'men', name: 'A', locked: true });
      const placed = await player(db, 'Peter Novák', { divisionId: 'men' });
      const plays = await player(db, 'Ján Vlček', { divisionId: 'men', divisionManual: true });
      await db.insert(groupMemberships).values([placed, plays].map((playerId, i) => ({ id: `m-${i}`, groupId: 'men-a', playerId, position: i + 1 })));
      await withdrawPlayer(db, placed, 'admin@example.test', T);
      await expect(editPlayer(db, placed, { status: 'active' }, 'admin@example.test', T)).rejects.toMatchObject({ status: 409, code: 'INVALID_STATE', field: 'status' });
      expect(await row(db, placed)).toMatchObject({ status: 'withdrawn', divisionId: 'men', phase: 1 });
      await editPlayer(db, plays, { status: 'active', name: 'Ján Vlček st.' }, 'admin@example.test', T);
      expect(await row(db, plays)).toMatchObject({ status: 'active', divisionId: 'men', divisionManual: true, phase: 1 });
    });
  });

  it('DIV-012 AC1: a reactivation during "next phase" waits for it and takes the new phase', async () => {
    await withDb(async (db) => {
      await division(db, 'kids');
      const back = await player(db, 'Peter Novák', { status: 'withdrawn' });
      let edit: Promise<unknown> = Promise.resolve();
      await db.transaction(async (tx) => {
        await lockRegistrations(tx as unknown as Db); // the first lock createNextPhase takes
        edit = editPlayer(db, back, { status: 'active' }, 'admin@example.test', T);
        await expect(Promise.race([edit.then(() => 'done'), new Promise((r) => setTimeout(() => r('waiting'), 500))])).resolves.toBe('waiting');
        await tx.update(divisions).set({ phase: 2 }).where(eq(divisions.id, 'kids'));
      });
      await edit;
      expect(await row(db, back)).toMatchObject({ status: 'active', phase: 2 });
    });
  });
});

describe('REG-005 AC1: a reactivation keeps to the player cap', () => {
  const cap = (db: Db, playerCap: number, waitlistEnabled = false) => db.update(tournaments).set({ settings: JSON.stringify({ playerCap, waitlistEnabled }) }).where(eq(tournaments.id, T));

  it('REG-005 AC1: with a full cap he stays withdrawn (REGISTRATION_FULL); after the admin raises it he comes back', async () => {
    await withDb(async (db) => {
      await cap(db, 1);
      await player(db, 'Ján Vlček');
      const back = await player(db, 'Peter Novák', { status: 'withdrawn' });
      await expect(editPlayer(db, back, { status: 'active', name: 'Peter Novák st.' }, 'admin@example.test', T)).rejects.toMatchObject({ status: 409, code: 'REGISTRATION_FULL' });
      expect(await row(db, back)).toMatchObject({ status: 'withdrawn', name: 'Peter Novák' });
      expect(await db.select().from(auditEntries).where(eq(auditEntries.playerId, back))).toHaveLength(0);
      await cap(db, 2);
      expect(await editPlayer(db, back, { status: 'active' }, 'admin@example.test', T)).toMatchObject({ status: 'active' });
    });
  });

  it('REG-005 AC1: with a full cap and the waitlist on he is refused too, not put on the waitlist', async () => {
    await withDb(async (db) => {
      await cap(db, 1, true);
      await player(db, 'Ján Vlček');
      const back = await player(db, 'Peter Novák', { status: 'withdrawn' });
      await expect(editPlayer(db, back, { status: 'active' }, 'admin@example.test', T)).rejects.toMatchObject({ status: 409, code: 'REGISTRATION_FULL' });
      expect(await row(db, back)).toMatchObject({ status: 'withdrawn' });
    });
  });

  it('REG-005 AC1: two reactivations at once for the last place: one comes back, the other is refused', async () => {
    await withDb(async (db) => {
      await cap(db, 1);
      const both = [await player(db, 'Peter Novák', { status: 'withdrawn' }), await player(db, 'Martin Horváth', { status: 'withdrawn' })];
      const results = await Promise.allSettled(both.map((id) => editPlayer(db, id, { status: 'active' }, 'admin@example.test', T)));
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(results.find((r) => r.status === 'rejected')).toMatchObject({ reason: { status: 409, code: 'REGISTRATION_FULL' } });
      expect((await db.select().from(players).where(eq(players.status, 'active')))).toHaveLength(1);
    });
  });

  it('REG-005 AC1: an edit of an active player is not refused when the cap is full', async () => {
    await withDb(async (db) => {
      await cap(db, 1);
      const plays = await player(db, 'Ján Vlček');
      expect(await editPlayer(db, plays, { status: 'active', name: 'Ján Vlček st.' }, 'admin@example.test', T)).toMatchObject({ name: 'Ján Vlček st.' });
    });
  });
});
