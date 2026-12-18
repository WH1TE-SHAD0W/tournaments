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
import { matches, games } from '../../scoring/schema.js';

type Db = Awaited<ReturnType<typeof createTestDatabase>>['db'];
const URL = '/api/admin/export/matches.csv';
const t = new Date('2026-12-29T10:00:00Z');

async function signIn(db: Db, email: string): Promise<string> {
  const auth = createAuth(db);
  await auth.api.signUpEmail({ body: { email, password: 'Password123!', name: 'Test User' }, asResponse: false });
  await db.update(user).set({ role: 'platform_admin', emailVerified: true }).where(eq(user.email, email));
  const res = await auth.api.signInEmail({ body: { email, password: 'Password123!' }, asResponse: true });
  return res.headers.get('set-cookie') || '';
}

async function seed(db: Db) {
  await db.insert(tournaments).values({ id: 'current',
    name: 'Rally', date: '2026-12-29', venue: 'Bratislava', status: 'Running', settings: '{}',
    registrationKeyHash: 'h', refereePinHash: 'h', pinVersion: 1,
  });
  await db.insert(divisions).values({ id: 'div-m', tournamentId: 'current', name: 'Muži 18–35' });
  await db.insert(groups).values({ id: 'grp-a', divisionId: 'div-m', name: 'Skupina A' });
  const [jan, zofia] = await db.insert(players).values([
    { tournamentId: 'current', name: 'Ján Mrkvička', age: 31, sex: 'M', phone: '+421900111222', email: 'jan@example.test', personalTokenHash: 'tj' },
    { tournamentId: 'current', name: 'Žofia Kováčová', age: 29, sex: 'F', phone: '+421900333444', email: 'zofia@example.test', personalTokenHash: 'tz' },
  ]).returning();
  return { jan: jan!, zofia: zofia! };
}

async function addMatch(db: Db, m: {
  round: number; a: string | null; b: string | null; status: 'walkover' | 'retired' | 'cancelled';
  winner: string | null; sets?: Array<[number, number]>; bestOf?: number; stage?: 'group' | 'decider';
  groupId?: string | null;
}) {
  const id = randomUUID();
  await db.insert(matches).values({
    id, divisionId: 'div-m', groupId: m.groupId === undefined ? 'grp-a' : m.groupId, stage: m.stage ?? 'group',
    round: m.round, playerAId: m.a, playerBId: m.b, status: m.status, winnerId: m.winner, bestOf: m.bestOf ?? 3,
  });
  if (m.sets?.length) {
    await db.insert(games).values(m.sets.map(([pointsA, pointsB], i) => ({
      id: randomUUID(), matchId: id, index: i + 1, pointsA, pointsB, endedAt: t,
    })));
  }
  return id;
}

async function lines(db: Db, cookie: string): Promise<string[]> {
  const res = await createApp({ db }).request(URL, { headers: { Cookie: cookie } });
  expect(res.status).toBe(200);
  const text = (await res.text()).replace(/^\uFEFF/, '').trimEnd();
  return text.split('\r\n');
}

describe('ADM-007 AC1 / RUL-014: export set counts when a player is gone', () => {
  it('RUL-014 AC1 / ADM-007 AC1: a walkover with a deleted loser counts the sets needed for the winner', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const cookie = await signIn(db, 'admin@example.test');
      const { jan } = await seed(db);
      await addMatch(db, { round: 1, a: jan.id, b: null, status: 'walkover', winner: jan.id, bestOf: 3 });
      const line = (await lines(db, cookie))[1]!;
      expect(line).toContain(';2;0;;"Kontumácia";"Ján Mrkvička";');
    } finally {
      await cleanup();
    }
  });

  it('RUL-014 AC2 / ADM-007 AC1: a retirement with a deleted retired player counts the sets for the remaining side', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const cookie = await signIn(db, 'admin@example.test');
      const { jan } = await seed(db);
      await addMatch(db, { round: 1, a: jan.id, b: null, status: 'retired', winner: null, sets: [[11, 6], [4, 7]] });
      const line = (await lines(db, cookie))[1]!;
      expect(line).toContain(';1;1;"(11:6, 4:7)";"Vzdanie";;');
    } finally {
      await cleanup();
    }
  });

  it('RUL-014 AC2 / ADM-007 AC1: a retirement needs no winner to count its sets, the unfinished set for the one who led', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const cookie = await signIn(db, 'admin@example.test');
      const { jan, zofia } = await seed(db);
      await addMatch(db, { round: 1, a: jan.id, b: zofia.id, status: 'retired', winner: null, sets: [[11, 6], [4, 7], [5, 3]] });
      const line = (await lines(db, cookie))[1]!;
      expect(line).toContain(';2;1;"(11:6, 4:7, 5:3)";"Vzdanie";;');
    } finally {
      await cleanup();
    }
  });

  it('ADM-007 AC1: a cancelled match with a finished set shows its points but no set counts', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const cookie = await signIn(db, 'admin@example.test');
      const { jan, zofia } = await seed(db);
      await addMatch(db, { round: 1, a: jan.id, b: zofia.id, status: 'cancelled', winner: null, sets: [[11, 5]] });
      const line = (await lines(db, cookie))[1]!;
      expect(line).toContain(';;;"(11:5)";"Zrušený";;');
    } finally {
      await cleanup();
    }
  });

  it('ADM-007 AC1: the deciding match lists after the group matches, as the public list does', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const cookie = await signIn(db, 'admin@example.test');
      const { jan, zofia } = await seed(db);
      await addMatch(db, { round: 1, a: jan.id, b: zofia.id, status: 'walkover', winner: jan.id, stage: 'decider', groupId: null });
      await addMatch(db, { round: 2, a: jan.id, b: zofia.id, status: 'walkover', winner: zofia.id, stage: 'group' });
      const out = await lines(db, cookie);
      expect(out[1]).toContain(';"Skupina A";2;');
      expect(out[2]).toContain(';;1;"Ján Mrkvička";');
    } finally {
      await cleanup();
    }
  });
});
