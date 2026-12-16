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

type Db = Awaited<ReturnType<typeof createTestDatabase>>['db'];

async function signIn(db: Db, email: string, role: 'admin' | 'referee'): Promise<string> {
  const auth = createAuth(db);
  await auth.api.signUpEmail({ body: { email, password: 'Password123!', name: 'Test User' }, asResponse: false });
  await db.update(user).set({ role, emailVerified: true }).where(eq(user.email, email));
  const res = await auth.api.signInEmail({ body: { email, password: 'Password123!' }, asResponse: true });
  return res.headers.get('set-cookie') || '';
}

describe('ADM-007 AC1/AC3: matches CSV export', () => {
  it('ADM-007 AC1: refuses a missing or non-admin session with 401', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const app = createApp({ db });
      expect((await app.request('/api/admin/export/matches.csv')).status).toBe(401);
      const cookie = await signIn(db, 'referee@example.test', 'referee');
      expect(cookie).not.toBe('');
      const res = await app.request('/api/admin/export/matches.csv', { headers: { Cookie: cookie } });
      expect(res.status).toBe(401);
    } finally {
      await cleanup();
    }
  });

  it('ADM-007 AC1: exports every status, sets, walkover, retirement, missing players and playoff, in Slovak, UTF-8 with BOM, deterministically; AC3: no age, sex, phone, email; no audit entry', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const app = createApp({ db });
      const cookie = await signIn(db, 'admin@example.test', 'admin');
      await db.insert(tournaments).values({
        name: 'Rally', date: '2026-12-29', venue: 'Bratislava', status: 'Running', settings: '{}',
        registrationKeyHash: 'h', refereePinHash: 'h', pinVersion: 1,
      });
      await db.insert(divisions).values({ id: 'div-m', tournamentId: 'current', name: 'Muži 18–35' });
      await db.insert(groups).values({ id: 'grp-a', divisionId: 'div-m', name: 'Skupina A' });
      await db.insert(tables).values({ id: 'tbl-1', tournamentId: 'current', label: 'Stôl 1', status: 'free' });
      const [jan, zuzana, eva] = await db.insert(players).values([
        { name: 'Ján Mrkvička', age: 31, sex: 'M', phone: '+421900111222', email: 'jan.mrkvicka@example.test', personalTokenHash: 'a' },
        { name: 'Žofia Kováčová', age: 29, sex: 'F', phone: '+421900333444', email: 'zofia@example.test', personalTokenHash: 'b' },
        { name: '=HYPERLINK("http://evil.example.test")', age: 44, sex: 'M', personalTokenHash: 'c' },
      ]).returning();

      const statuses = ['scheduled', 'called', 'in_play', 'completed', 'walkover', 'retired', 'cancelled'] as const;
      const ids = statuses.map(() => randomUUID());
      await db.insert(matches).values(statuses.map((status, i) => ({
        id: ids[i]!, divisionId: 'div-m', groupId: 'grp-a', stage: 'group' as const, round: i + 1,
        playerAId: jan!.id, playerBId: i === 0 ? null : zuzana!.id,
        tableId: i === 2 ? 'tbl-1' : null, status,
        winnerId: status === 'completed' ? jan!.id : status === 'walkover' ? zuzana!.id : null,
      })));
      const finalId = randomUUID();
      await db.insert(matches).values({
        id: finalId, divisionId: 'div-m', stage: 'playoff', round: 1, playerAId: eva!.id, playerBId: null, status: 'scheduled',
      });
      const t = new Date('2026-12-29T10:00:00Z');
      await db.insert(games).values([
        { id: randomUUID(), matchId: ids[3]!, index: 1, pointsA: 11, pointsB: 7, endedAt: t },
        { id: randomUUID(), matchId: ids[3]!, index: 2, pointsA: 9, pointsB: 11, endedAt: t },
        { id: randomUUID(), matchId: ids[3]!, index: 3, pointsA: 11, pointsB: 5, endedAt: t },
        { id: randomUUID(), matchId: ids[2]!, index: 1, pointsA: 11, pointsB: 8, endedAt: t },
        { id: randomUUID(), matchId: ids[2]!, index: 2, pointsA: 3, pointsB: 2, endedAt: null },
      ]);

      const res = await app.request('/api/admin/export/matches.csv', { headers: { Cookie: cookie } });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('text/csv; charset=utf-8');
      expect(res.headers.get('content-disposition')).toContain('attachment');
      const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await res.arrayBuffer());
      expect(text.startsWith('\uFEFF')).toBe(true);

      const lines = text.slice(1).trimEnd().split('\r\n');
      expect(lines[0]).toBe('Kategória;Fáza;Skupina;Kolo;Hráč A;Hráč B;Sety;Výsledok v setoch;Stav;Víťaz;Stôl');
      expect(lines).toHaveLength(1 + 8);
      expect(lines[1]).toBe('Muži 18–35;Skupina;Skupina A;1;Ján Mrkvička;;;;Naplánovaný;;');
      expect(lines[3]).toBe('Muži 18–35;Skupina;Skupina A;3;Ján Mrkvička;Žofia Kováčová;11:8, 3:2 (prebieha);1:0;Prebieha;;Stôl 1');
      expect(lines[4]).toBe('Muži 18–35;Skupina;Skupina A;4;Ján Mrkvička;Žofia Kováčová;11:7, 9:11, 11:5;2:1;Odohraný;Ján Mrkvička;');
      expect(lines[5]).toContain(';Kontumácia;Žofia Kováčová;');
      expect(lines[6]).toContain(';Vzdanie;');
      expect(lines[7]).toContain(';Zrušený;');
      // playoff after group, missing player B empty, formula neutralised
      expect(lines[8]).toBe(`Muži 18–35;Play-off;;1;"'=HYPERLINK(""http://evil.example.test"")";;;;Naplánovaný;;`);

      for (const secret of ['31', '+421', 'example.test', 'jan.mrkvicka', ';M;', ';F;']) {
        if (secret === 'example.test') continue; // the formula-injection name itself contains it
        expect(text).not.toContain(secret.startsWith(';') ? secret : secret === '31' ? ';31;' : secret);
      }
      expect(text).not.toContain('@');

      const again = await app.request('/api/admin/export/matches.csv', { headers: { Cookie: cookie } });
      expect(await again.text()).toBe(await (await app.request('/api/admin/export/matches.csv', { headers: { Cookie: cookie } })).text());
      expect(await db.select().from(auditEntries)).toHaveLength(0);
    } finally {
      await cleanup();
    }
  });

  it('ADM-007 AC1: quotes delimiters, quotes and line breaks, and neutralises = + - @ tab and CR', () => {
    expect(csvCell('a;b', ';')).toBe('"a;b"');
    expect(csvCell('say "hi"', ';')).toBe('"say ""hi"""');
    expect(csvCell('l1\nl2', ';')).toBe('"l1\nl2"');
    for (const start of ['=', '+', '-', '@', '\t']) {
      expect(csvCell(`${start}1+1`, ';').startsWith(`'${start}`)).toBe(true);
    }
    expect(csvCell('\rx', ';')).toBe('"\'\rx"');
    expect(csvCell(null, ';')).toBe('');
    expect(csvCell(3, ';')).toBe('3');
  });
});
