import { describe, it, expect } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { divisions } from '../schema.js';
import { createDivisionsService } from '../service.js';
import { getOrCreateTournament } from '../../tournament/service.js';
import { addPlayerByHand } from '../../registration/service.js';
import { players } from '../../registration/schema.js';
import { auditEntries } from '../../audit/schema.js';

describe('DIV-001 AC2, DIV-003 AC1: a division edit holds the division lock', () => {
  it('DIV-001 AC2: two partial edits of one division at once cannot store a lowest age above the highest', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const tourn = await getOrCreateTournament(db);
      const id = `${tourn.id}-men-18-35`;
      const service = createDivisionsService();

      // Edit A raises the lowest age to 30; edit B lowers the highest age to 25. Each one alone is valid.
      // With the lock, the second edit reads the first one's result and is refused; without it, both could pass.
      const results = await Promise.allSettled([
        service.updateDivision(db, id, { minAge: 30 }),
        service.updateDivision(db, id, { maxAge: 25 }),
      ]);

      const [row] = await db.select().from(divisions).where(eq(divisions.id, id));
      expect(row.minAge).toBeLessThanOrEqual(row.maxAge);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const refused = results.find((r) => r.status === 'rejected') as PromiseRejectedResult | undefined;
      expect(refused).toBeDefined();
      expect((refused!.reason as { status?: number }).status).toBe(400);
    } finally {
      await cleanup();
    }
  });

  it('DIV-001 AC3: an age is stored as typed, with no birth date and no cut-off', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      await addPlayerByHand(db, {
        name: 'Ľubomír Hudák',
        age: 17,
        sex: 'male',
        email: 'lubomir.hudak@example.test',
      } as unknown as Parameters<typeof addPlayerByHand>[1]);

      const [stored] = await db.select().from(players);
      expect(stored.age).toBe(17);
    } finally {
      await cleanup();
    }
  });
});

describe('DIV-003 AC1: rename works in stage started until the groups lock; split and merge do not (#794)', () => {
  it('DIV-003 AC1: a rename in stage started is stored and writes an audit entry', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const tourn = await getOrCreateTournament(db);
      const id = `${tourn.id}-men-18-35`;
      await db.update(divisions).set({ stage: 'started' }).where(eq(divisions.id, id));
      const service = createDivisionsService();

      const updated = await service.updateDivision(db, id, { name: 'Muži 18–35 (opravené)' });

      expect(updated.name).toBe('Muži 18–35 (opravené)');
      expect(updated.stage).toBe('started');
      const audit = await db.select().from(auditEntries).where(eq(auditEntries.what, 'division.update'));
      expect(audit.some((e) => (e.after as { name?: string } | null)?.name === 'Muži 18–35 (opravené)')).toBe(true);
    } finally {
      await cleanup();
    }
  });

  it('DIV-003 AC1: a rename after the groups lock (stage group_stage) is refused with 409 and stores nothing', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const tourn = await getOrCreateTournament(db);
      const id = `${tourn.id}-men-18-35`;
      await db.update(divisions).set({ stage: 'group_stage' }).where(eq(divisions.id, id));
      const before = await db.select().from(divisions).where(eq(divisions.id, id));
      const service = createDivisionsService();

      const result = await service.updateDivision(db, id, { name: 'Po zamknutí' }).then(
        () => null,
        (err: unknown) => err as { status?: number },
      );

      expect(result?.status).toBe(409);
      const [row] = await db.select().from(divisions).where(eq(divisions.id, id));
      expect(row.name).toBe(before[0].name);
    } finally {
      await cleanup();
    }
  });

  it('DIV-003 AC1: a split of a division in stage started is refused with 409', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const tourn = await getOrCreateTournament(db);
      const id = `${tourn.id}-men-18-35`;
      await db.update(divisions).set({ stage: 'started' }).where(eq(divisions.id, id));
      const service = createDivisionsService();

      const result = await service
        .splitDivision(db, {
          sourceDivisionId: id,
          newDivision: { id: `${tourn.id}-split-test`, tournamentId: tourn.id, name: 'Rozdelená', minAge: 0, maxAge: 120, sexRule: 'any', groupSize: 4, qualifiersCount: 2, bracketMode: 'byes', tieDecider: 'head_to_head', bestOfOverrides: '{}' },
          playerIds: [],
        })
        .then(
          () => null,
          (err: unknown) => err as { status?: number },
        );

      expect(result?.status).toBe(409);
    } finally {
      await cleanup();
    }
  });

  it('DIV-003 AC1: a merge into a division in stage started is refused with 409', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const tourn = await getOrCreateTournament(db);
      const id = `${tourn.id}-men-18-35`;
      await db.update(divisions).set({ stage: 'started' }).where(eq(divisions.id, id));
      const service = createDivisionsService();

      const result = await service
        .mergeDivisions(db, { targetDivisionId: id, sourceDivisionIds: [`${tourn.id}-women`] })
        .then(
          () => null,
          (err: unknown) => err as { status?: number },
        );

      expect(result?.status).toBe(409);
    } finally {
      await cleanup();
    }
  });
});
