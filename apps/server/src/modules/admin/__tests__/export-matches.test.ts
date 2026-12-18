import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { createAuth } from '../../auth/auth.js';
import { user } from '../../auth/schema.js';
import { tournaments } from '../../tournament/schema.js';
import { divisions } from '../../divisions/schema.js';
import { groups } from '../../divisions/group-schema.js';
import { players } from '../../registration/schema.js';
import { tables } from '../../tables/schema.js';
import { matches, games } from '../../scoring/schema.js';
import { auditEntries } from '../../audit/schema.js';
import { csvCell } from '../csv.js';
import { exportLabelsFileSchema, loadMatchesExportLabels } from '../labels.js';

type Db = Awaited<ReturnType<typeof createTestDatabase>>['db'];
const URL = '/api/admin/export/matches.csv';
const HEADER =
  '"Kategória";"Fáza";"Skupina";"Kolo";"Hráč A";"Hráč B";"Sety A";"Sety B";"Body v setoch";"Stav";"Víťaz";"Stôl"';

async function signIn(db: Db, email: string, role: 'platform_admin' | 'organiser'): Promise<string> {
  const auth = createAuth(db);
  await auth.api.signUpEmail({ body: { email, password: 'Password123!', name: 'Test User' }, asResponse: false });
  await db.update(user).set({ role, emailVerified: true }).where(eq(user.email, email));
  const res = await auth.api.signInEmail({ body: { email, password: 'Password123!' }, asResponse: true });
  return res.headers.get('set-cookie') || '';
}

async function seedBase(db: Db) {
  await db.insert(tournaments).values({ id: 'current',
    name: 'Rally', date: '2026-12-29', venue: 'Bratislava', status: 'Running', settings: '{}',
    registrationKeyHash: 'h', refereePinHash: 'h', pinVersion: 1,
  });
  await db.insert(divisions).values({ id: 'div-m', tournamentId: 'current', name: 'Muži 18–35' });
  await db.insert(groups).values({ id: 'grp-a', divisionId: 'div-m', name: 'Skupina A' });
  await db.insert(tables).values({ id: 'tbl-1', tournamentId: 'current', label: 'Stôl 1', status: 'free' });
  const [jan, zofia] = await db.insert(players).values([
    { tournamentId: 'current', name: 'Ján Mrkvička', age: 31, sex: 'M', phone: '+421900111222', email: 'jan.mrkvicka@example.test', personalTokenHash: 'a' },
    { tournamentId: 'current', name: 'Žofia Kováčová', age: 29, sex: 'F', phone: '+421900333444', email: 'zofia@example.test', personalTokenHash: 'b' },
  ]).returning();
  return { jan: jan!, zofia: zofia! };
}

async function fetchLines(db: Db, cookie: string): Promise<string[]> {
  const res = await createApp({ db }).request(URL, { headers: { Cookie: cookie } });
  expect(res.status).toBe(200);
  const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await res.arrayBuffer());
  expect(text.startsWith('\uFEFF')).toBe(true);
  return text.slice(1).trimEnd().split('\r\n');
}

const t = new Date('2026-12-29T10:00:00Z');
const set = (matchId: string, index: number, pointsA: number, pointsB: number, endedAt: Date | null = t) => ({
  id: randomUUID(), matchId, index, pointsA, pointsB, endedAt,
});

describe('ADM-007 AC1/AC3: matches CSV export', () => {
  it('ADM-007 AC1: refuses a missing or non-admin session with 401', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const app = createApp({ db });
      expect((await app.request(URL)).status).toBe(401);
      const cookie = await signIn(db, 'referee@example.test', 'organiser');
      expect(cookie).not.toBe('');
      expect((await app.request(URL, { headers: { Cookie: cookie } })).status).toBe(401);
    } finally {
      await cleanup();
    }
  });

  it('ADM-007 AC1: every status, null players, playoff, Slovak text, BOM, exact filename and no-store, deterministic, no audit entry', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const cookie = await signIn(db, 'admin@example.test', 'platform_admin');
      const { jan, zofia } = await seedBase(db);
      const statuses = ['scheduled', 'called', 'in_play', 'completed', 'walkover', 'retired', 'cancelled'] as const;
      const ids = statuses.map(() => randomUUID());
      await db.insert(matches).values(statuses.map((status, i) => ({
        id: ids[i]!, divisionId: 'div-m', groupId: 'grp-a', stage: 'group' as const, round: i + 1,
        playerAId: jan.id, playerBId: i === 0 ? null : zofia.id, tableId: i === 2 ? 'tbl-1' : null, status,
        winnerId: status === 'completed' ? jan.id : status === 'walkover' ? zofia.id : null,
      })));
      const [eva] = await db.insert(players).values({ tournamentId: 'current', name: 'Eva Hudáková', age: 40, sex: 'F', personalTokenHash: 'c' }).returning();
      await db.insert(matches).values({
        id: randomUUID(), divisionId: 'div-m', stage: 'playoff', round: 1, playerAId: eva!.id, playerBId: null, status: 'scheduled',
      });
      await db.insert(games).values([
        set(ids[3]!, 1, 11, 7), set(ids[3]!, 2, 9, 11), set(ids[3]!, 3, 11, 5),
        set(ids[2]!, 1, 11, 8), set(ids[2]!, 2, 3, 2, null),
      ]);

      const app = createApp({ db });
      const res = await app.request(URL, { headers: { Cookie: cookie } });
      expect(res.headers.get('content-type')).toBe('text/csv; charset=utf-8');
      expect(res.headers.get('content-disposition')).toBe('attachment; filename="zapasy.csv"');
      expect(res.headers.get('cache-control')).toBe('no-store');
      const raw = await res.text();
      const lines = raw.replace(/^\uFEFF/, '').trimEnd().split('\r\n');

      expect(lines[0]).toBe(HEADER);
      expect(lines).toHaveLength(9);
      expect(lines[1]).toBe('"Muži 18–35";"Skupina";"Skupina A";1;"Ján Mrkvička";;;;;"Naplánovaný";;');
      expect(lines[3]).toBe('"Muži 18–35";"Skupina";"Skupina A";3;"Ján Mrkvička";"Žofia Kováčová";1;0;"(11:8, 3:2 prebieha)";"Prebieha";;"Stôl 1"');
      expect(lines[4]).toBe('"Muži 18–35";"Skupina";"Skupina A";4;"Ján Mrkvička";"Žofia Kováčová";2;1;"(11:7, 9:11, 11:5)";"Odohraný";"Ján Mrkvička";');
      expect(lines[5]).toContain(';"Kontumácia";"Žofia Kováčová";');
      expect(lines[6]).toContain(';"Vzdanie";');
      expect(lines[7]).toContain(';"Zrušený";');
      expect(lines[8]).toBe('"Muži 18–35";"Play-off";;1;"Eva Hudáková";;;;;"Naplánovaný";;');

      // ADM-007 AC3: names and results only
      for (const pii of ['+421', 'jan.mrkvicka', 'zofia@', '@', ';31;', ';29;', ';40;', ';"M"', ';"F"']) {
        expect(raw).not.toContain(pii);
      }
      expect(await (await app.request(URL, { headers: { Cookie: cookie } })).text()).toBe(raw);
      expect(await db.select().from(auditEntries)).toHaveLength(0);
    } finally {
      await cleanup();
    }
  });

  it('ADM-007 AC3: referee name and lock device id never appear in the export', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const cookie = await signIn(db, 'admin@example.test', 'platform_admin');
      const { jan, zofia } = await seedBase(db);
      await db.insert(matches).values({
        id: randomUUID(), divisionId: 'div-m', groupId: 'grp-a', round: 1, playerAId: jan.id, playerBId: zofia.id,
        status: 'in_play', refereeName: 'Rozhodca Tajný', lockDeviceId: 'device-secret-77', lockExpiry: t,
      });
      const res = await createApp({ db }).request(URL, { headers: { Cookie: cookie } });
      const text = await res.text();
      expect(text).not.toContain('Tajný');
      expect(text).not.toContain('device-secret-77');
    } finally {
      await cleanup();
    }
  });

  it('ADM-007 AC1 / RUL-014 AC3: a walkover counts the sets needed (best of 3 and 5, either winner) and no points, with or without stored 0:0 sets', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const cookie = await signIn(db, 'admin@example.test', 'platform_admin');
      const { jan, zofia } = await seedBase(db);
      const base = { divisionId: 'div-m', groupId: 'grp-a', status: 'walkover' as const, playerAId: jan.id, playerBId: zofia.id };
      const m = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
      await db.insert(matches).values([
        { ...base, id: m[0]!, round: 1, bestOf: 3, winnerId: jan.id },
        { ...base, id: m[1]!, round: 2, bestOf: 5, winnerId: zofia.id },
        { ...base, id: m[2]!, round: 3, bestOf: 3, winnerId: zofia.id },
        { ...base, id: m[3]!, round: 4, bestOf: 5, winnerId: jan.id },
      ]);
      await db.insert(games).values([
        set(m[2]!, 1, 0, 0), set(m[2]!, 2, 0, 0),
        set(m[3]!, 1, 0, 0), set(m[3]!, 2, 0, 0), set(m[3]!, 3, 0, 0),
      ]);
      const lines = await fetchLines(db, cookie);
      expect(lines[1]).toContain(';2;0;;"Kontumácia";"Ján Mrkvička";');
      expect(lines[2]).toContain(';0;3;;"Kontumácia";"Žofia Kováčová";');
      expect(lines[3]).toContain(';0;2;;"Kontumácia";"Žofia Kováčová";');
      expect(lines[4]).toContain(';3;0;;"Kontumácia";"Ján Mrkvička";');
    } finally {
      await cleanup();
    }
  });

  it('ADM-007 AC1 / RUL-014 AC2: a retirement keeps the unfinished set in the points and counts it for the player who led, as the standings do, whatever its endedAt', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const cookie = await signIn(db, 'admin@example.test', 'platform_admin');
      const { jan, zofia } = await seedBase(db);
      const base = { divisionId: 'div-m', groupId: 'grp-a', status: 'retired' as const, playerAId: jan.id, playerBId: zofia.id, winnerId: jan.id };
      const m = [randomUUID(), randomUUID()];
      await db.insert(matches).values([{ ...base, id: m[0]!, round: 1 }, { ...base, id: m[1]!, round: 2 }]);
      await db.insert(games).values([
        set(m[0]!, 1, 11, 6), set(m[0]!, 2, 4, 7, t),
        set(m[1]!, 1, 11, 6), set(m[1]!, 2, 4, 7, null),
      ]);
      const lines = await fetchLines(db, cookie);
      expect(lines[1]).toContain(';1;1;"(11:6, 4:7)";"Vzdanie";"Ján Mrkvička";');
      expect(lines[2]).toContain(';1;1;"(11:6, 4:7)";"Vzdanie";"Ján Mrkvička";');
      expect(lines[1]).not.toContain('prebieha');
    } finally {
      await cleanup();
    }
  });

  it('ADM-007 AC1 / RUL-014 AC1 AC2: the sets come from the rules: a retirement set led by the winner counts for them, a stored 11-0 walkover counts the sets needed', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const cookie = await signIn(db, 'admin@example.test', 'platform_admin');
      const { jan, zofia } = await seedBase(db);
      const base = { divisionId: 'div-m', groupId: 'grp-a', playerAId: jan.id, playerBId: zofia.id };
      const m = [randomUUID(), randomUUID()];
      await db.insert(matches).values([
        { ...base, id: m[0]!, round: 1, status: 'retired' as const, winnerId: jan.id },
        { ...base, id: m[1]!, round: 2, status: 'walkover' as const, bestOf: 5, winnerId: zofia.id },
      ]);
      await db.insert(games).values([
        set(m[0]!, 1, 11, 6), set(m[0]!, 2, 9, 3),
        set(m[1]!, 1, 0, 11), set(m[1]!, 2, 0, 11), set(m[1]!, 3, 0, 11),
      ]);
      const lines = await fetchLines(db, cookie);
      expect(lines[1]).toContain(';2;0;"(11:6, 9:3)";"Vzdanie";"Ján Mrkvička";');
      expect(lines[2]).toContain(';0;3;"(0:11, 0:11, 0:11)";"Kontumácia";"Žofia Kováčová";');
    } finally {
      await cleanup();
    }
  });

  it('ADM-007 AC1: only an in-play match marks its running set; a cancelled match with an unfinished set does not', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const cookie = await signIn(db, 'admin@example.test', 'platform_admin');
      const { jan, zofia } = await seedBase(db);
      const base = { divisionId: 'div-m', groupId: 'grp-a', playerAId: jan.id, playerBId: zofia.id };
      const m = [randomUUID(), randomUUID()];
      await db.insert(matches).values([
        { ...base, id: m[0]!, round: 1, status: 'in_play' },
        { ...base, id: m[1]!, round: 2, status: 'cancelled' },
      ]);
      await db.insert(games).values([set(m[0]!, 1, 5, 3, null), set(m[1]!, 1, 5, 3, null)]);
      const lines = await fetchLines(db, cookie);
      expect(lines[1]).toContain('"(5:3 prebieha)"');
      expect(lines[2]).toContain('"(5:3)"');
      expect(lines[2]).not.toContain('prebieha');
    } finally {
      await cleanup();
    }
  });

  it('ADM-007 AC1: a finished match whose player and winner are gone still exports with empty names', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const cookie = await signIn(db, 'admin@example.test', 'platform_admin');
      const { jan, zofia } = await seedBase(db);
      const id = randomUUID();
      await db.insert(matches).values({
        id, divisionId: 'div-m', groupId: 'grp-a', round: 1, status: 'completed',
        playerAId: jan.id, playerBId: zofia.id, winnerId: jan.id,
      });
      await db.insert(games).values([set(id, 1, 11, 4), set(id, 2, 11, 9)]);
      await db.delete(players).where(eq(players.id, jan.id));
      const lines = await fetchLines(db, cookie);
      expect(lines).toHaveLength(2);
      expect(lines[1]).toBe('"Muži 18–35";"Skupina";"Skupina A";1;;"Žofia Kováčová";2;0;"(11:4, 11:9)";"Odohraný";;');
    } finally {
      await cleanup();
    }
  });

  it('ADM-007 AC1 / I18N-005 AC1: divisions and groups sort with the Slovak ICU collation', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const cookie = await signIn(db, 'admin@example.test', 'platform_admin');
      const { jan, zofia } = await seedBase(db);
      // Slovak: Hudáci < Chlapci (ch after h); C collation says the opposite. Č sorts before D in Slovak, after it in C.
      await db.insert(divisions).values([
        { id: 'div-ch', tournamentId: 'current', name: 'Chlapci' },
        { id: 'div-h', tournamentId: 'current', name: 'Hudáci' },
      ]);
      await db.insert(groups).values([
        { id: 'grp-d', divisionId: 'div-ch', name: 'Dunaj' },
        { id: 'grp-c', divisionId: 'div-ch', name: 'Čierna' },
      ]);
      const mk = (id: string, divisionId: string, groupId: string | null) => ({
        id, divisionId, groupId, round: 1, playerAId: jan.id, playerBId: zofia.id, status: 'scheduled' as const,
      });
      await db.insert(matches).values([
        mk('m-1', 'div-ch', 'grp-d'), mk('m-2', 'div-ch', 'grp-c'), mk('m-3', 'div-h', null),
      ]);
      const lines = await fetchLines(db, cookie);
      expect(lines.slice(1).map((l) => l.split(';').slice(0, 3).join(';'))).toEqual([
        '"Hudáci";"Skupina";',
        '"Chlapci";"Skupina";"Čierna"',
        '"Chlapci";"Skupina";"Dunaj"',
      ]);
    } finally {
      await cleanup();
    }
  });

  it('ADM-007 AC1: a player name that looks like a formula is neutralised, also after a leading space', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const cookie = await signIn(db, 'admin@example.test', 'platform_admin');
      const { zofia } = await seedBase(db);
      const [evil, spaced] = await db.insert(players).values([
        { tournamentId: 'current', name: '=HYPERLINK("http://evil.example.test")', age: 44, sex: 'M', personalTokenHash: 'e1' },
        { tournamentId: 'current', name: '  @SUM(1;1)', age: 44, sex: 'M', personalTokenHash: 'e2' },
      ]).returning();
      await db.insert(matches).values([
        { id: randomUUID(), divisionId: 'div-m', groupId: 'grp-a', round: 1, playerAId: evil!.id, playerBId: zofia.id },
        { id: randomUUID(), divisionId: 'div-m', groupId: 'grp-a', round: 2, playerAId: spaced!.id, playerBId: zofia.id },
      ]);
      const lines = await fetchLines(db, cookie);
      expect(lines[1]).toContain(`"'=HYPERLINK(""http://evil.example.test"")"`);
      expect(lines[2]).toContain(`"'  @SUM(1;1)"`);
    } finally {
      await cleanup();
    }
  });

  it('ADM-007 AC1: csvCell quotes every text cell and neutralises = + - @ tab CR LF, also after whitespace', () => {
    expect(csvCell('a;b')).toBe('"a;b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('l1\nl2')).toBe('"l1\nl2"');
    expect(csvCell('plain')).toBe('"plain"');
    for (const start of ['=', '+', '-', '@', '\t', '\r', '\n', ' =', '  +', ' \t-']) {
      expect(csvCell(`${start}1+1`)).toBe(`"'${start}1+1"`);
    }
    expect(csvCell(null)).toBe('');
    expect(csvCell(3)).toBe('3');
  });

  it('I18N-001 AC4: labels come from locales/sk/exports.json, validated with zod, with a clear error when missing', () => {
    const labels = loadMatchesExportLabels('sk');
    expect(labels.filename).toBe('zapasy.csv');
    expect(exportLabelsFileSchema.safeParse({ exports: { matches: { filename: 'x.csv' } } }).success).toBe(false);
    expect(() => loadMatchesExportLabels('xx')).toThrow('Export labels file not found: locales/xx/exports.json');
    expect(() => loadMatchesExportLabels('../sk')).toThrow('Invalid export language code');
  });
});
