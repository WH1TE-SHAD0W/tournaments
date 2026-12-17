import { sql } from 'drizzle-orm';
import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../lib/test-db.js';
import { tournaments } from '../../modules/tournament/schema.js';
import { players } from '../../modules/registration/schema.js';
import { divisionsService } from '../../modules/divisions/service.js';
import { addPlayerSchema } from '../../modules/registration/validation.js';
import { findPossibleDuplicates, getAdminPlayers, listDuplicatePairs, previewBulkImport } from '../../modules/registration/service.js';

type Db = Awaited<ReturnType<typeof createTestDatabase>>['db'];

async function seedTournament(db: Db) {
  await db.insert(tournaments).values({
    name: 'Rally', date: '2026-12-29', venue: 'Bratislava', status: 'Draft', settings: '{}',
    registrationKeyHash: 'h', refereePinHash: 'h', pinVersion: 1,
  });
}

const base = { personalTokenHash: 'x' };

describe('PRV-003 AC1 (schema part): players.age and players.sex are nullable (migration 0014, #725)', () => {
  it('PRV-003 AC1: both columns accept NULL in the database', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const cols = await db.execute(sql`SELECT column_name, is_nullable FROM information_schema.columns WHERE table_name = 'players' AND column_name IN ('age', 'sex') ORDER BY column_name`);
      expect(cols.rows).toEqual([{ column_name: 'age', is_nullable: 'YES' }, { column_name: 'sex', is_nullable: 'YES' }]);
      const [p] = await db.insert(players).values({ name: 'Ján Mrkvička', age: null, sex: null, ...base }).returning();
      expect(p).toMatchObject({ age: null, sex: null });
    } finally {
      await cleanup();
    }
  });

  it('PRV-003 AC1: readers cope with an empty age and sex: admin list, duplicate checks and pairs', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await db.insert(players).values([
        { name: 'Ján Mrkvička', age: null, sex: null, ...base },
        { name: 'Ján Mrkvička', age: null, sex: null, ...base },
        { name: 'Žofia Kováčová', age: 30, sex: 'F', ...base },
        { name: 'Žofia Kováčová', age: 30, sex: null, ...base },
      ]);
      const list = await getAdminPlayers(db);
      const jan = list.filter((p) => p.name === 'Ján Mrkvička');
      expect(jan.map((p) => [p.age, p.sex])).toEqual([[null, null], [null, null]]);

      // an empty age is never "the same age": no pair, no match
      const pairs = await listDuplicatePairs(db);
      expect(pairs).toHaveLength(1);
      expect(pairs[0]!.a.name).toBe('Žofia Kováčová');
      expect([pairs[0]!.a.sex, pairs[0]!.b.sex].sort()).toEqual(['F', null]);
      expect(pairs[0]!.a.age).toBe(30);
      expect(await findPossibleDuplicates(db, { name: 'Ján Mrkvička', age: 30 })).toEqual([]);
    } finally {
      await cleanup();
    }
  });

  it('PRV-003 AC1: a player without an age or sex is never placed in a division by a guess, and is listed as unplaced', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedTournament(db);
      await divisionsService.createDefaultDivisions(db, 'current');
      const [kid, noAge, noSex] = await db.insert(players).values([
        { name: 'Eva Hudáková', age: 10, sex: 'F', ...base },
        { name: 'Peter Novák', age: null, sex: 'M', ...base },
        { name: 'Zuzana Kráľová', age: 30, sex: null, ...base },
      ]).returning();
      const suggestion = await divisionsService.getDivisionSuggestion(db, 'current');
      const assigned = suggestion.assignments.map((a) => a.playerId);
      expect(assigned).toContain(kid!.id);
      expect(assigned).not.toContain(noAge!.id);
      expect(assigned).not.toContain(noSex!.id);
      expect(suggestion.unplaced).toEqual(expect.arrayContaining([noAge!.id, noSex!.id]));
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
