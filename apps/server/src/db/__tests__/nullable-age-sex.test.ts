import { eq, sql } from 'drizzle-orm';
import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../lib/test-db.js';
import { tournaments } from '../../modules/tournament/schema.js';
import { players } from '../../modules/registration/schema.js';
import { divisionsService } from '../../modules/divisions/service.js';
import { divisions } from '../../modules/divisions/schema.js';
import { addPlayerSchema } from '../../modules/registration/validation.js';
import { findPossibleDuplicates, getAdminPlayers, listDuplicatePairs, previewBulkImport } from '../../modules/registration/service.js';

type Db = Awaited<ReturnType<typeof createTestDatabase>>['db'];

async function seedTournament(db: Db) {
  await db.insert(tournaments).values({ id: 'current',
    name: 'Rally', date: '2026-12-29', venue: 'Bratislava', status: 'Draft', settings: '{}',
    registrationKeyHash: 'h', refereePinHash: 'h', pinVersion: 1,
  });
}

const base = { personalTokenHash: 'x', arrivedAt: new Date() };

describe('PRV-003 AC1 (schema part): players.age and players.sex are nullable (migration 0014, #725)', () => {
  it('PRV-003 AC1: both columns accept NULL in the database', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const cols = await db.execute(sql`SELECT column_name, is_nullable FROM information_schema.columns WHERE table_name = 'players' AND column_name IN ('age', 'sex') ORDER BY column_name`);
      expect(cols.rows).toEqual([{ column_name: 'age', is_nullable: 'YES' }, { column_name: 'sex', is_nullable: 'YES' }]);
      await seedTournament(db); // a player belongs to a tournament since #1024
      const [p] = await db.insert(players).values({ tournamentId: 'current', name: 'Ján Mrkvička', age: null, sex: null, ...base }).returning();
      expect(p).toMatchObject({ age: null, sex: null });
    } finally {
      await cleanup();
    }
  });

  it('PRV-003 AC1: readers cope with an empty age and sex: admin list, duplicate checks and pairs', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedTournament(db); // a player belongs to a tournament since #1024
      await db.insert(players).values([
        { tournamentId: 'current', name: 'Ján Mrkvička', age: null, sex: null, ...base },
        { tournamentId: 'current', name: 'Ján Mrkvička', age: null, sex: null, ...base },
        { tournamentId: 'current', name: 'Žofia Kováčová', age: 30, sex: 'F', ...base },
        { tournamentId: 'current', name: 'Žofia Kováčová', age: 30, sex: null, ...base },
      ]);
      const list = await getAdminPlayers(db);
      const jan = list.filter((p) => p.name === 'Ján Mrkvička');
      expect(jan.map((p) => [p.age, p.sex])).toEqual([[null, null], [null, null]]);

      // an empty age or an empty sex is never "the same age" or "the same sex": no pair, no match (REG-004 AC1)
      const pairs = await listDuplicatePairs(db);
      expect(pairs).toHaveLength(0);
      expect(await findPossibleDuplicates(db, { name: 'Ján Mrkvička', age: 30, sex: 'M' })).toEqual([]);
      expect(await findPossibleDuplicates(db, { name: 'Žofia Kováčová', age: 30, sex: null })).toEqual([]);
    } finally {
      await cleanup();
    }
  });

  it('PRV-003 AC1: a player without an age or sex is never placed in a division by a guess: a start leaves them in the pool', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedTournament(db);
      await divisionsService.createDefaultDivisions(db, 'current');
      // One division that every age and sex fits, so only a guess could place the two players without a profile.
      await db.update(divisions).set({ minAge: 0, maxAge: 120 }).where(eq(divisions.id, 'current-kids'));
      const [kid, other, noAge, noSex] = await db.insert(players).values([
        { tournamentId: 'current', name: 'Eva Hudáková', age: 10, sex: 'F', ...base },
        { tournamentId: 'current', name: 'Ján Novák', age: 12, sex: 'M', ...base },
        { tournamentId: 'current', name: 'Peter Novák', age: null, sex: 'M', ...base },
        { tournamentId: 'current', name: 'Zuzana Kráľová', age: 30, sex: null, ...base },
      ]).returning();
      await divisionsService.startDivision(db, 'current-kids', { seed: 1 });
      const rows = await db.select({ id: players.id, divisionId: players.divisionId }).from(players);
      const divisionOf = (id: string) => rows.find((r) => r.id === id)?.divisionId;
      expect(divisionOf(kid!.id)).toBe('current-kids');
      expect(divisionOf(other!.id)).toBe('current-kids');
      expect(divisionOf(noAge!.id)).toBeNull();
      expect(divisionOf(noSex!.id)).toBeNull();
    } finally {
      await cleanup();
    }
  });

  it('PRV-003 AC1: registration, the admin form and the import still require age and sex', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const ok = { name: 'Eva Hudáková', age: 20, sex: 'F' as const };
      expect(addPlayerSchema.safeParse(ok).success).toBe(true);
      expect(addPlayerSchema.safeParse({ name: ok.name, sex: ok.sex }).success).toBe(false);
      expect(addPlayerSchema.safeParse({ name: ok.name, age: ok.age }).success).toBe(false);
      expect(addPlayerSchema.safeParse({ ...ok, age: null }).success).toBe(false);
      expect(addPlayerSchema.safeParse({ ...ok, sex: null }).success).toBe(false);

      const preview = await previewBulkImport(db, 'Eva Hudáková;20;F\nPeter Novák;;M\nZuzana Kráľová;30;\n');
      expect(preview.map((r) => [r.name, r.status, r.reason])).toEqual([
        ['Eva Hudáková', 'valid', undefined],
        ['Peter Novák', 'invalid', 'AGE_INVALID'],
        ['Zuzana Kráľová', 'invalid', 'SEX_INVALID'],
      ]);
    } finally {
      await cleanup();
    }
  });
});
