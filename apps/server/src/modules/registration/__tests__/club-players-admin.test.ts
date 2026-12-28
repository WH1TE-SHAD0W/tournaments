import { randomUUID } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { createAuth } from '../../auth/auth.js';
import { user } from '../../auth/schema.js';
import { getOrCreateTournament } from '../../tournament/service.js';
import { auditEntries } from '../../audit/schema.js';
import { divisions } from '../../divisions/schema.js';
import { players } from '../schema.js';
import { executeBulkImport, previewBulkImport } from '../service.js';

/**
 * ADM-019 items 1 and 2 (#1326): the admin players list's "Klub" filter and the import's optional fourth cell.
 * Synthetic Slovak names only (docs/05-slovak.md).
 */

type Db = Awaited<ReturnType<typeof createTestDatabase>>['db'];
type ListRow = { id: string; name: string; clubPlayer: boolean };

async function signIn(db: Db): Promise<string> {
  const auth = createAuth(db);
  await auth.api.signUpEmail({ body: { email: 'admin@example.test', password: 'Password123!', name: 'Test User' }, asResponse: false });
  await db.update(user).set({ role: 'platform_admin', emailVerified: true }).where(eq(user.email, 'admin@example.test'));
  const res = await auth.api.signInEmail({ body: { email: 'admin@example.test', password: 'Password123!' }, asResponse: true });
  return res.headers.get('set-cookie') || '';
}

async function withAdmin(fn: (ctx: { db: Db; tournamentId: string; list: (query: string) => Promise<{ status: number; rows: ListRow[] }> }) => Promise<void>) {
  const { db, cleanup } = await createTestDatabase();
  try {
    const tournament = await getOrCreateTournament(db);
    const cookie = await signIn(db);
    const app = createApp({ db });
    const list = async (query: string) => {
      const res = await app.request(`/api/admin/players${query}`, { headers: { Cookie: cookie } });
      const text = await res.text();
      return { status: res.status, rows: text ? (JSON.parse(text).players as ListRow[]) : [] };
    };
    await fn({ db, tournamentId: tournament.id, list });
  } finally {
    await cleanup();
  }
}

const NAMES = ['Jozef Hruška', 'Mária Kováčová', 'Peter Novák', 'Lucia Sokolová'] as const;

/** Four active players; the ones whose index is in `club` carry the mark (ADM-018 item 2). */
async function seedPlayers(db: Db, tournamentId: string, club: readonly number[]) {
  const rows = await db.insert(players).values(NAMES.map((name, i) => ({
    tournamentId, name, age: 31, sex: 'M', personalTokenHash: `test-token-not-real-${i}`,
    clubPlayer: club.includes(i),
  }))).returning();
  return rows;
}

describe('ADM-019 item 1: the admin players list filters on the club mark', () => {
  it('ADM-019 AC1: clubPlayer=true returns only the marked players, and their number is the count of marked players', async () => {
    await withAdmin(async ({ db, tournamentId, list }) => {
      await seedPlayers(db, tournamentId, [1, 2]);
      const marked = await db.select().from(players).where(eq(players.clubPlayer, true));
      const filtered = await list('?clubPlayer=true');
      expect(filtered.status).toBe(200);
      expect(filtered.rows.every((r) => r.clubPlayer)).toBe(true);
      expect(filtered.rows).toHaveLength(marked.length);
      expect(filtered.rows.map((r) => r.name).sort()).toEqual(['Mária Kováčová', 'Peter Novák']);
    });
  });

  it('ADM-019 AC1: clubPlayer=false returns only the unmarked players; no value and an empty value filter nothing', async () => {
    await withAdmin(async ({ db, tournamentId, list }) => {
      await seedPlayers(db, tournamentId, [1, 2]);
      const unmarked = await list('?clubPlayer=false');
      expect(unmarked.rows.map((r) => r.name).sort()).toEqual(['Jozef Hruška', 'Lucia Sokolová']);
      expect((await list('')).rows).toHaveLength(4);
      expect((await list('?clubPlayer=')).rows).toHaveLength(4);
    });
  });

  it('ADM-019 AC1: a value that is not true or false is invalid input (400), and the filter combines with the others', async () => {
    await withAdmin(async ({ db, tournamentId, list }) => {
      await seedPlayers(db, tournamentId, [1, 2]);
      expect((await list('?clubPlayer=yes')).status).toBe(400);
      expect((await list('?clubPlayer=1')).status).toBe(400);
      // Diacritic-insensitive search and the mark together (I18N-006).
      const both = await list('?clubPlayer=true&q=Kovacova');
      expect(both.rows.map((r) => r.name)).toEqual(['Mária Kováčová']);
    });
  });
});

describe('ADM-022 item 6: the admin players list filters by state', () => {
  it('ADM-022 AC6: state=off|club|sstz returns the players of that state; an empty value filters nothing and another is refused', async () => {
    await withAdmin(async ({ db, tournamentId, list }) => {
      const rows = await seedPlayers(db, tournamentId, [1]);
      await db.update(players).set({ memberState: 'sstz' }).where(eq(players.id, rows[2]!.id));
      const names = async (query: string) => (await list(query)).rows.map((r) => r.name).sort();
      expect(await names('?state=club')).toEqual([NAMES[1]]);
      expect(await names('?state=sstz')).toEqual([NAMES[2]]);
      expect(await names('?state=off')).toEqual([NAMES[0], NAMES[3]].sort());
      expect(await names('?state=')).toHaveLength(4);
      expect((await list('?state=ine')).status).toBe(400);
    });
  });
});

describe('ADM-019 item 2 / REG-007 item 4: the import reads an optional fourth cell "Klub"', () => {
  it('ADM-019 AC2 / REG-007 AC4: áno, ano and Áno mark the row, nie and an empty or missing cell do not', async () => {
    await withAdmin(async ({ db }) => {
      const content = [
        'Meno;Vek;Pohlavie;Klub', // header: recognised by its second cell, its fourth may read "Klub"
        'Jozef Hruška;31;M;áno',
        'Mária Kováčová;29;F;ano',
        'Peter Novák;44;M;Áno',
        'Lucia Sokolová;26;F;nie',
        'Martin Tomčík;35;M;',
        'Zuzana Bieliková;33;F',
      ].join('\n');
      const rows = await previewBulkImport(db, content);
      expect(rows.map((r) => [r.name, r.status, r.clubPlayer])).toEqual([
        ['Jozef Hruška', 'valid', true],
        ['Mária Kováčová', 'valid', true],
        ['Peter Novák', 'valid', true],
        ['Lucia Sokolová', 'valid', false],
        ['Martin Tomčík', 'valid', false],
        ['Zuzana Bieliková', 'valid', false],
      ]);
    });
  });

  it('ADM-022 AC7, REG-007 AC16: sstz in any case puts the player in the SSTZ pool, in its latest phase', async () => {
    await withAdmin(async ({ db, tournamentId }) => {
      await db.insert(divisions).values([
        { id: 'bezna', tournamentId, name: 'Muži', phase: 2 },
        { id: 'sstz', tournamentId, name: 'Muži', pool: 'sstz', phase: 4 },
      ]);
      const content = ['Jozef Hruška;31;M;sstz', 'Mária Kováčová;29;F;SSTZ', 'Peter Novák;44;M;áno', 'Lucia Sokolová;26;F'].join('\n');
      expect((await previewBulkImport(db, content)).map((r) => [r.status, r.memberState, r.clubPlayer])).toEqual([
        ['valid', 'sstz', false], ['valid', 'sstz', false], ['valid', 'club', true], ['valid', 'off', false],
      ]);
      await executeBulkImport(db, content, 'admin@example.test', { requestId: randomUUID() });
      const saved = await db.select().from(players);
      expect(Object.fromEntries(saved.map((p) => [p.name, [p.memberState, p.clubPlayer, p.phase]]))).toEqual({
        'Jozef Hruška': ['sstz', false, 4], 'Mária Kováčová': ['sstz', false, 4], 'Peter Novák': ['club', true, 2], 'Lucia Sokolová': ['off', false, 2],
      });
    });
  });

  it('ADM-019 AC2 / REG-007 AC4: an unknown fourth cell makes only that row invalid with CLUB_INVALID', async () => {
    await withAdmin(async ({ db }) => {
      const content = [
        'Jozef Hruška;31;M;možno',
        'Mária Kováčová;29;F;áno',
        'Peter Novák;44;X;áno', // the sex is checked first
        'Lucia Sokolová;2;F;možno', // the age is checked before the club cell
      ].join('\n');
      const rows = await previewBulkImport(db, content);
      expect(rows.map((r) => [r.rowNumber, r.status, r.reason])).toEqual([
        [1, 'invalid', 'CLUB_INVALID'],
        [2, 'valid', undefined],
        [3, 'invalid', 'SEX_INVALID'],
        [4, 'invalid', 'AGE_INVALID'],
      ]);
    });
  });

  it('ADM-019 AC2 / REG-007 AC4: saving sets players.club_player; the invalid row is skipped and the audit entry stays counts only', async () => {
    await withAdmin(async ({ db }) => {
      const content = [
        'Meno;Vek;Pohlavie;Klub',
        'Jozef Hruška;31;M;áno',
        'Mária Kováčová;29;F;nie',
        'Peter Novák;44;M',
        'Lucia Sokolová;26;F;hádam',
      ].join('\n');
      const result = await executeBulkImport(db, content, 'admin@example.test', { requestId: randomUUID() });
      expect(result.importedCount).toBe(3);
      expect(result.errors).toEqual([{ rowNumber: 5, reason: 'CLUB_INVALID' }]);
      const saved = await db.select({ name: players.name, clubPlayer: players.clubPlayer }).from(players);
      expect(saved.sort((a, b) => a.name.localeCompare(b.name, 'sk'))).toEqual([
        { name: 'Jozef Hruška', clubPlayer: true },
        { name: 'Mária Kováčová', clubPlayer: false },
        { name: 'Peter Novák', clubPlayer: false },
      ]);
      const [entry] = await db.select().from(auditEntries).where(eq(auditEntries.what, 'player.import'));
      expect(entry.after).toEqual({
        importedCount: 3, duplicateCount: 0, waitlistedCount: 0, skippedCount: 1, parentConfirmed: false, underSixteenImported: 0,
      });
      expect(JSON.stringify(entry.after)).not.toContain('Hruška');
      expect(JSON.stringify(entry.after)).not.toMatch(/club/i);
    });
  });

  it('ADM-019 AC2 / REG-007 AC4: a header-free file whose fourth cell is something else fails on those rows (intended)', async () => {
    await withAdmin(async ({ db }) => {
      const rows = await previewBulkImport(db, 'Jozef Hruška;31;M;Bratislava\nMária Kováčová;29;F;Žilina');
      expect(rows.map((r) => r.reason)).toEqual(['CLUB_INVALID', 'CLUB_INVALID']);
    });
  });
});
