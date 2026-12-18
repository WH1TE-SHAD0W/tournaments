import { describe, it, expect } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { createAuth } from '../../auth/auth.js';
import { user } from '../../auth/schema.js';
import { getOrCreateTournament } from '../../tournament/service.js';
import { auditEntries } from '../../audit/schema.js';
import { idempotencyRequests } from '../../idempotency/schema.js';
import { players } from '../schema.js';
import { addPlayerByHand, previewBulkImport, executeBulkImport, mapImportSex, MAX_IMPORT_ROWS } from '../service.js';

type Row = {
  rowNumber: number;
  name: string;
  age: number | null;
  sex: string | null;
  status: string;
  reason?: string;
  matchesPlayerId?: string;
  matchesRowNumber?: number;
};

describe('REG-007 AC2: bulk import preview', () => {
  it('REG-007 AC2: parses BOM, CRLF, blanks, quotes, separators and header; reports codes per row', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const content =
        '\uFEFFMeno;Vek;Pohlavie\r\n' + // line 1: BOM + header row (second cell "Vek")
        '\r\n' + // line 2 blank
        '"Novák, Ján";30;M\r\n' + // 3 valid, quoted comma
        'Peter Malý,31,m\n' + // 4 valid, lower-case sex
        'Eva Kráľová\t28\tF\n' + // 5 valid, tab
        'Bez Veku,,M\n' + // 6 age invalid
        'Len Meno\n' + // 7 missing fields
        ',20,M\n' + // 8 name invalid
        `${'x'.repeat(81)},20,M\n` + // 9 name too long
        'Zlý Pohlavie,20,X\n' + // 10 sex invalid
        'Starý,101,M\n' + // 11 age invalid
        'Malý,3,M\n'; // 12 age invalid
      const rows = await previewBulkImport(db, content);
      expect(rows.map((r) => [r.rowNumber, r.status, r.reason])).toEqual([
        [3, 'valid', undefined],
        [4, 'valid', undefined],
        [5, 'valid', undefined],
        [6, 'invalid', 'AGE_INVALID'],
        [7, 'invalid', 'MISSING_FIELDS'],
        [8, 'invalid', 'NAME_INVALID'],
        [9, 'invalid', 'NAME_INVALID'],
        [10, 'invalid', 'SEX_INVALID'],
        [11, 'invalid', 'AGE_INVALID'],
        [12, 'invalid', 'AGE_INVALID'],
      ]);
      expect(rows[0].name).toBe('Novák, Ján');
      expect(rows[1].sex).toBe('M');
      expect(await previewBulkImport(db, '\n  \r\n')).toEqual([]);
      expect(await previewBulkImport(db, 'name,age,sex\n')).toEqual([]);
    } finally {
      await cleanup();
    }
  });

  it('REG-007 AC2: more rows than the cap is refused with VALIDATION_ERROR', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const big = Array.from({ length: MAX_IMPORT_ROWS + 1 }, (_v, i) => `Hráč ${i},20,M`).join('\n');
      await expect(previewBulkImport(db, big)).rejects.toMatchObject({ code: 'VALIDATION_ERROR', field: 'content' });
    } finally {
      await cleanup();
    }
  });

  it('REG-004 AC1: duplicates of an existing player (any status) and inside the same file use the one rule', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const existing = await addPlayerByHand(db, { name: 'Ján Novák', age: 30, sex: 'M', email: 'jan@example.test', phone: '+421900000000' });
      const gone = await addPlayerByHand(db, { name: 'Zuzana Horváthová', age: 25, sex: 'F' });
      await db.update(players).set({ status: 'withdrawn' }).where(eq(players.id, gone.player.id));

      const rows = await previewBulkImport(
        db,
        [
          'JAN  NOVAK,30,M', // 1: existing (case, diacritics, spaces)
          'Ján Novák,31,M', // 2: other age -> valid
          'zuzana horvathova,25,F', // 3: withdrawn existing -> duplicate
          'Mária Kováčová,40,F', // 4: valid
          'maria  kovacova,40,F', // 5: duplicate of row 4
          'Mária Kováčová,40,F', // 6: duplicate of row 4 (earliest)
        ].join('\n'),
      );
      expect(rows.map((r) => r.status)).toEqual([
        'possible_duplicate', 'valid', 'possible_duplicate', 'valid', 'possible_duplicate', 'possible_duplicate',
      ]);
      expect(rows[0]).toMatchObject({ reason: 'SAME_NAME_AGE_AS_EXISTING_PLAYER', matchesPlayerId: existing.player.id });
      expect(rows[2].matchesPlayerId).toBe(gone.player.id);
      expect(rows[4]).toMatchObject({ reason: 'SAME_NAME_AGE_AS_EARLIER_ROW', matchesRowNumber: 4 });
      expect(rows[5]).toMatchObject({ matchesRowNumber: 4 });
      expect(JSON.stringify(rows)).not.toMatch(/example\.test|\+421/);
    } finally {
      await cleanup();
    }
  });

  it('REG-007 AC2: the preview over HTTP needs an admin (401), saves nothing and caches nothing', async () => {
    const oldDbUrl = process.env.DATABASE_URL;
    const { db, connectionString, cleanup } = await createTestDatabase();
    try {
      process.env.DATABASE_URL = connectionString;
      await getOrCreateTournament(db);
      const auth = createAuth(db);
      await auth.api.signUpEmail({
        body: { email: 'admin@example.test', password: 'Password123!', name: 'Admin User' },
        asResponse: false,
      });
      await db.update(user).set({ role: 'platform_admin', emailVerified: true }).where(eq(user.email, 'admin@example.test'));
      const signIn = await auth.api.signInEmail({
        body: { email: 'admin@example.test', password: 'Password123!' },
        asResponse: true,
      });
      const cookie = signIn.headers.get('set-cookie') || '';
      expect(cookie).not.toBe('');
      const app = createApp({ db });
      const url = '/api/admin/players/import/preview';
      const body = JSON.stringify({ content: 'Ján Novák,30,M\nján novak,30,M\nzle,x,M' });

      const auditBefore = (await db.select().from(auditEntries)).length;
      const unauth = await app.request(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
      expect(unauth.status).toBe(401);

      const res = await app.request(url, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body });
      expect(res.status).toBe(200);
      const { rows } = (await res.json()) as { rows: Row[] };
      expect(rows.map((r) => r.status)).toEqual(['valid', 'possible_duplicate', 'invalid']);

      const tooBig = await app.request(url, {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: 'a'.repeat(100_001) }),
      });
      expect(tooBig.status).toBe(400);

      expect(await db.select().from(players)).toHaveLength(0);
      expect(await db.select().from(auditEntries)).toHaveLength(auditBefore);
      expect(await db.select().from(idempotencyRequests)).toHaveLength(0);
    } finally {
      if (oldDbUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = oldDbUrl;
      await cleanup();
    }
  });

  it('REG-007 AC2: Slovak and English sex values map to the stored codes ignoring case and diacritics; others stay SEX_INVALID', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const accepted: Array<[string, string]> = [
        ['M', 'M'], ['muž', 'M'], ['MUŽ', 'M'], ['muz', 'M'], ['Male', 'M'],
        ['F', 'F'], ['Ž', 'F'], ['žena', 'F'], ['ZENA', 'F'], ['Female', 'F'],
        ['other', 'other'], ['iné', 'other'], ['INE', 'other'], ['Neuvádzať', 'other'],
      ];
      for (const [input, code] of accepted) expect(mapImportSex(input)).toBe(code);
      for (const bad of ['', 'X', 'mužský', 'žen', 'm f']) expect(mapImportSex(bad)).toBeNull();

      const rows = await previewBulkImport(
        db,
        ['Meno;Vek;Pohlavie', 'Ján Novák;30;muž', 'Eva Kráľová;28;Žena', 'Alex Hudák;20;iné', 'Zlý Hráč;20;chlap'].join('\r\n'),
      );
      expect(rows.map((r) => [r.rowNumber, r.sex, r.status, r.reason])).toEqual([
        [2, 'M', 'valid', undefined],
        [3, 'F', 'valid', undefined],
        [4, 'other', 'valid', undefined],
        [5, 'chlap', 'invalid', 'SEX_INVALID'],
      ]);
    } finally {
      await cleanup();
    }
  });

  it('REG-007 AC2: a semicolon or tab outside quotes wins over commas; quotes count only at the start of a cell; an unclosed quote is invalid', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const rows = await previewBulkImport(
        db,
        [
          'Novák, Ján;30;M', // 1 semicolon, comma kept in name
          'Kováč, Peter\t31\tM', // 2 tab (Excel paste)
          'Jozef "Joži" Malý,32,M', // 3 mid-cell quote kept as typed
          '"Hudák ""Ben"" Ľubomír",33,M', // 4 quoted cell with escaped quotes
          '"Nezatvorený,34,M', // 5 unclosed quote swallows the rest of the line
          'Priezvisko, Meno,35,M', // 6 unquoted "Priezvisko, Meno" in a comma file
          'Meno Vekoslav,36,M', // 7 name that looks like a header, as first row below
        ].join('\n'),
      );
      expect(rows.map((r) => [r.rowNumber, r.status, r.reason])).toEqual([
        [1, 'valid', undefined],
        [2, 'valid', undefined],
        [3, 'valid', undefined],
        [4, 'valid', undefined],
        [5, 'invalid', 'MISSING_FIELDS'],
        [6, 'invalid', 'AGE_INVALID'],
        [7, 'valid', undefined],
      ]);
      expect(rows[0].name).toBe('Novák, Ján');
      expect(rows[1].name).toBe('Kováč, Peter');
      expect(rows[2].name).toBe('Jozef "Joži" Malý');
      expect(rows[3].name).toBe('Hudák "Ben" Ľubomír');
    } finally {
      await cleanup();
    }
  });

  it('REG-007 AC2: a first player whose name looks like a header is not swallowed as one', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const rows = await previewBulkImport(db, 'Meno Vek,30,M\nAge Novák,31,M');
      expect(rows.map((r) => [r.rowNumber, r.status])).toEqual([[1, 'valid'], [2, 'valid']]);
    } finally {
      await cleanup();
    }
  });

  it('REG-007 AC2: a NUL character in a name marks the row NAME_INVALID instead of failing the preview', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const rows = await previewBulkImport(db, 'Ján\u0000 Novák,30,M\nPeter Malý,30,M');
      expect(rows.map((r) => [r.rowNumber, r.status, r.reason])).toEqual([
        [1, 'invalid', 'NAME_INVALID'],
        [2, 'valid', undefined],
      ]);
    } finally {
      await cleanup();
    }
  });

  it('REG-007 AC2 & AC3: execute stores Slovak sex as its code, flags an in-file duplicate, and skips invalid rows', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const result = await executeBulkImport(
        db,
        ['Meno;Vek;Pohlavie', 'Eva Kráľová;28;žena', 'eva kralova;28;Ž', 'Ján Novák;30;muž', 'Zlý;30;chlap'].join('\n'),
      );
      expect(result.importedCount).toBe(3);
      expect(result.errors).toEqual([{ rowNumber: 5, reason: 'SEX_INVALID' }]);
      const rows = await db.select().from(players);
      const byName = (n: string) => rows.find((p) => p.name === n)!;
      expect(byName('Eva Kráľová')).toMatchObject({ sex: 'F', isDuplicate: false, source: 'admin' });
      expect(byName('eva kralova')).toMatchObject({ sex: 'F', isDuplicate: true });
      expect(byName('Ján Novák')).toMatchObject({ sex: 'M', isDuplicate: false });
    } finally {
      await cleanup();
    }
  });
});
