import { describe, it, expect } from 'vitest';
import pkg from 'pg';
import { eq } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { getOrCreateTournament, updateTournamentDetails } from '../../tournament/service.js';
import { auditEntries } from '../../audit/schema.js';
import { idempotencyRequests } from '../../idempotency/schema.js';
import { players } from '../schema.js';
import { addPlayerByHand, executeBulkImport, previewBulkImport } from '../service.js';

type TestDb = Awaited<ReturnType<typeof createTestDatabase>>;

async function setCap(db: TestDb['db'], settings: Record<string, unknown>) {
  await getOrCreateTournament(db);
  await updateTournamentDetails(db, { settings: JSON.stringify(settings) });
}

async function holdRegistrationLock(connectionString: string) {
  const client = new pkg.Client({ connectionString });
  await client.connect();
  await client.query('BEGIN');
  await client.query("select pg_advisory_xact_lock(hashtext('players.duplicate-check'))");
  return client;
}

async function waitForBlockedLock(db: TestDb['db']) {
  for (let i = 0; i < 100; i++) {
    const res = await db.execute(`select 1 from pg_locks where locktype = 'advisory' and not granted` as never);
    if ((res as unknown as { rows: unknown[] }).rows.length > 0) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('no session waiting for the registration lock');
}

describe('REG-007 AC2-3: saving an import', () => {
  it('REG-007 AC3: one transaction, one audit entry with counts only and no personal data', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      await addPlayerByHand(db, { name: 'Ján Novák', age: 30, sex: 'M' });
      const before = (await db.select().from(auditEntries)).length;
      const result = await executeBulkImport(
        db,
        ['Meno;Vek;Pohlavie', 'jan novak;30;muž', 'Eva Kráľová;28;žena', 'Eva Kráľová;28;Ž', 'Zlý;x;M'].join('\n'),
      );
      expect(result).toEqual({ importedCount: 3, duplicateCount: 2, waitlistedCount: 0, errors: [{ rowNumber: 5, reason: 'AGE_INVALID' }] });
      const audits = (await db.select().from(auditEntries)).slice(before);
      expect(audits).toHaveLength(1);
      expect(audits[0].what).toBe('player.import');
      expect(JSON.stringify(audits[0])).not.toMatch(/Nov|Eva|jan|Zl/i);
      expect(audits[0].after).toEqual({ importedCount: 3, duplicateCount: 2, waitlistedCount: 0, skippedCount: 1 });
      const rows = await db.select().from(players);
      expect(rows.filter((p) => p.isDuplicate)).toHaveLength(2);
    } finally {
      await cleanup();
    }
  });

  it('REG-007 AC2: the import waits for the registration lock before reading anything (held from a second connection)', async () => {
    const { db, connectionString, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const holder = await holdRegistrationLock(connectionString);
      let done = false;
      const pending = executeBulkImport(db, 'Peter Malý,30,M').then((r) => {
        done = true;
        return r;
      });
      await waitForBlockedLock(db);
      expect(done).toBe(false);
      expect(await db.select().from(players)).toHaveLength(0);
      await holder.query('COMMIT');
      await holder.end();
      expect((await pending).importedCount).toBe(1);
    } finally {
      await cleanup();
    }
  });

  it('REG-007 AC2 & REG-005 AC1: the cap applies to an import: waitlist when enabled, otherwise REGISTRATION_FULL rows are skipped', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await setCap(db, { playerCap: 2, waitlistEnabled: true });
      await addPlayerByHand(db, { name: 'Ján Novák', age: 30, sex: 'M' });
      const withList = await executeBulkImport(db, ['Peter Malý,31,M', 'Eva Kráľová,28,F', 'Lucia Szabová,29,F'].join('\n'));
      expect(withList).toMatchObject({ importedCount: 3, waitlistedCount: 2, errors: [] });
      expect((await db.select().from(players)).filter((p) => p.status === 'active')).toHaveLength(2);
    } finally {
      await cleanup();
    }
    const second = await createTestDatabase();
    try {
      await setCap(second.db, { playerCap: 2, waitlistEnabled: false });
      const res = await executeBulkImport(second.db, ['Peter Malý,31,M', 'Eva Kráľová,28,F', 'Lucia Szabová,29,F'].join('\n'));
      expect(res.importedCount).toBe(2);
      expect(res.errors).toEqual([{ rowNumber: 3, reason: 'REGISTRATION_FULL' }]);
      expect(await second.db.select().from(players)).toHaveLength(2);
    } finally {
      await second.cleanup();
    }
  });

  it('REG-007 AC2 & REG-002 AC6: under-16 rows need the admin parent confirmation, in preview and save', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const rows = await previewBulkImport(db, 'Mário Tóth,12,M\nPeter Malý,30,M');
      expect(rows.map((r) => [r.status, r.reason])).toEqual([['invalid', 'PARENT_CONFIRMATION_REQUIRED'], ['valid', undefined]]);
      const refused = await executeBulkImport(db, 'Mário Tóth,12,M');
      expect(refused).toMatchObject({ importedCount: 0, errors: [{ rowNumber: 1, reason: 'PARENT_CONFIRMATION_REQUIRED' }] });
      const ok = await executeBulkImport(db, 'Mário Tóth,12,M', 'admin@tournaments.sk', { parentConfirmed: true });
      expect(ok.importedCount).toBe(1);
    } finally {
      await cleanup();
    }
  });

  it('REG-007 AC2: separators need at least 3 cells, an opening quote may follow spaces, a lone surrogate is NAME_INVALID, an unreadable age is shown', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const rows = await previewBulkImport(
        db,
        [
          'Novák; Ján,30,M', // semicolon gives 2 cells only -> comma wins
          '  "Kováč, Peter";31;M', // spaces before the opening quote
          'Lone \uD800 Name,32,M', // unpaired surrogate
          'Eva Kráľová,dvadsať,F', // unreadable age
        ].join('\n'),
      );
      expect(rows[0]).toMatchObject({ status: 'valid', name: 'Novák; Ján' });
      expect(rows[1]).toMatchObject({ status: 'valid', name: 'Kováč, Peter' });
      expect(rows[2]).toMatchObject({ status: 'invalid', reason: 'NAME_INVALID' });
      expect(rows[3]).toMatchObject({ status: 'invalid', reason: 'AGE_INVALID', age: null, ageText: 'dvadsať' });
    } finally {
      await cleanup();
    }
  });

  it('REG-007 AC3 & PLT-001 AC2: a repeated request id (also two at once) imports once; the stored answer holds counts only', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const content = 'Peter Malý,31,M\nEva Kráľová,28,F';
      const [a, b] = await Promise.all([
        executeBulkImport(db, content, 'admin@tournaments.sk', { requestId: 'req-import-same' }),
        executeBulkImport(db, content, 'admin@tournaments.sk', { requestId: 'req-import-same' }),
      ]);
      expect(a).toEqual(b);
      expect(a.importedCount).toBe(2);
      const again = await executeBulkImport(db, content, 'admin@tournaments.sk', { requestId: 'req-import-same' });
      expect(again).toEqual(a);
      expect(await db.select().from(players)).toHaveLength(2);
      expect((await db.select().from(auditEntries)).filter((e) => e.what === 'player.import')).toHaveLength(1);
      const [stored] = await db.select().from(idempotencyRequests).where(eq(idempotencyRequests.requestId, 'req-import-same'));
      expect(stored.responseBody).not.toMatch(/Peter|Eva|Mal|Kr/);
    } finally {
      await cleanup();
    }
  });
});
