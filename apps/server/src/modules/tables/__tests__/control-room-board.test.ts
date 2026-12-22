import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { createAuth } from '../../auth/auth.js';
import { user } from '../../auth/schema.js';
import { tournaments } from '../../tournament/schema.js';
import { divisions } from '../../divisions/schema.js';
import { tables } from '../schema.js';
import { players } from '../../registration/schema.js';
import { matches, games } from '../../scoring/schema.js';
import { liveMatchStates } from '../../scoring/live-schema.js';
import { expectPublicResponse } from '../../public/__tests__/public-fields.js';
import { publicTablesSchema } from '../../public/schemas.js';
import type { PublicTableSnapshot } from '../../live/snapshot-schema.js';
import { adminBoardSchema, type AdminTableSnapshot } from '../../live/admin-board-schema.js';
import { publicTableSnapshotSchema } from '../../live/snapshot-schema.js';
import { changeQueue } from '../queue-service.js';

type Db = Awaited<ReturnType<typeof createTestDatabase>>['db'];

async function signIn(db: Db, email: string, role: 'platform_admin' | 'organiser'): Promise<string> {
  const auth = createAuth(db);
  await auth.api.signUpEmail({ body: { email, password: 'Password123!', name: 'Test User' }, asResponse: false });
  await db.update(user).set({ role, emailVerified: true }).where(eq(user.email, email));
  const res = await auth.api.signInEmail({ body: { email, password: 'Password123!' }, asResponse: true });
  return res.headers.get('set-cookie') || '';
}

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const C = '00000000-0000-4000-8000-00000000000c';

/** Two tables: t01 plays a live set with a called match behind it, t02 is free and empty. Synthetic data only. */
async function seed(db: Db) {
  await db.insert(tournaments).values({ id: 'current', name: 'Rally', date: '2026-12-29', venue: 'Bratislava', refereePinHash: 'pin-hash-secret' });
  await db.insert(divisions).values({ id: 'd1', tournamentId: 'current', name: 'Muži' });
  await db.insert(tables).values([
    { id: 't01', tournamentId: 'current', label: 'Stôl 1', status: 'in_play', eventSeq: 5 },
    { id: 't02', tournamentId: 'current', label: 'Stôl 2' },
  ]);
  const person = (id: string, name: string) => ({ tournamentId: 'current',
    id, name, age: 37, sex: 'M', phone: '+421900111222', email: 'private@example.test', personalTokenHash: 'token-hash-secret',
  });
  await db.insert(players).values([person(A, 'Jozef Horváth'), person(B, 'Mária Nováková'), person(C, 'Ján Kováč')]);
  await db.insert(matches).values([
    { id: 'm-live', divisionId: 'd1', round: 1, playerAId: A, playerBId: B, tableId: 't01', queuePosition: 1, status: 'in_play', bestOf: 3, refereeName: 'Referee Secret', lockDeviceId: 'device-secret', lockExpiry: new Date(Date.now() + 60_000) },
    { id: 'm-called', divisionId: 'd1', round: 2, playerAId: B, playerBId: C, tableId: 't01', queuePosition: 2, status: 'called' },
  ]);
  await db.insert(games).values([{ id: 'g1', matchId: 'm-live', index: 1, pointsA: 11, pointsB: 7, endedAt: new Date() }]);
  await db.insert(liveMatchStates).values({ matchId: 'm-live', currentSet: 2, pointsA: 3, pointsB: 4, firstServer: 'A' });
}

describe('TAB-006 AC1: the control room board', () => {
  it('TAB-006 AC1: refuses a missing or non-admin session through the real app', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const app = createApp({ db });
      expect((await app.request('/api/admin/tables/board')).status).toBe(401);
      const cookie = await signIn(db, 'referee@example.test', 'organiser');
      expect(cookie).not.toBe('');
      expect((await app.request('/api/admin/tables/board', { headers: { Cookie: cookie } })).status).toBe(401);
    } finally {
      await cleanup();
    }
  });

  it('TAB-006 AC1: an admin sees every table with its status, live match, queue and sequence number', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const app = createApp({ db });
      const cookie = await signIn(db, 'admin@example.test', 'platform_admin');
      const res = await app.request('/api/admin/tables/board', { headers: { Cookie: cookie } });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { tables: PublicTableSnapshot[] };
      expect(body.tables.map((t) => t.label)).toEqual(['Stôl 1', 'Stôl 2']);
      const t1 = body.tables[0]!;
      expect(t1).toMatchObject({
        id: 't01', status: 'in_play', seq: 5,
        current: { matchId: 'm-live', playerA: 'Jozef Horváth', playerB: 'Mária Nováková', sets: [1, 0], points: [3, 4], setIndex: 1 },
      });
      expect(t1.queue).toEqual([{ matchId: 'm-called', position: 2, called: true, playerA: 'Mária Nováková', playerB: 'Ján Kováč', nicknameA: null, nicknameB: null, version: 1 }]);
      expect(body.tables[1]).toEqual({ id: 't02', label: 'Stôl 2', groups: [], status: 'free', seq: 0, current: null, queue: [] });
    } finally {
      await cleanup();
    }
  });

  it('TAB-006 AC1: the board updates live: after a tap the sequence number and the score move on together', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const app = createApp({ db });
      const cookie = await signIn(db, 'admin@example.test', 'platform_admin');
      const read = async () => (await (await app.request('/api/admin/tables/board', { headers: { Cookie: cookie } })).json()) as { tables: PublicTableSnapshot[] };
      const before = (await read()).tables[0]!;
      await db.update(liveMatchStates).set({ pointsA: 4, pointsB: 4 }).where(eq(liveMatchStates.matchId, 'm-live'));
      await db.update(tables).set({ eventSeq: 6 }).where(eq(tables.id, 't01'));
      const after = (await read()).tables[0]!;
      expect(before.seq).toBe(5);
      expect(after.seq).toBe(6);
      expect(after.current?.points).toEqual([4, 4]);
    } finally {
      await cleanup();
    }
  });

  it('TAB-006 AC1: the live match carries each player\'s cards and used timeout (#1239)', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const app = createApp({ db });
      const cookie = await signIn(db, 'admin@example.test', 'platform_admin');
      const read = async () => (await (await app.request('/api/admin/tables/board', { headers: { Cookie: cookie } })).json()) as { tables: AdminTableSnapshot[] };
      expect((await read()).tables[0]!.current).toMatchObject({
        cards: { A: { yellow: false, red: false }, B: { yellow: false, red: false } },
        timeoutUsed: { A: false, B: false },
      });
      await db.update(matches).set({ yellowCardB: true, timeoutUsedA: true }).where(eq(matches.id, 'm-live'));
      const body = await read();
      expectPublicResponse(body, adminBoardSchema);
      expect(body.tables[0]!.current).toMatchObject({
        cards: { A: { yellow: false, red: false }, B: { yellow: true, red: false } },
        timeoutUsed: { A: true, B: false },
      });
    } finally {
      await cleanup();
    }
  });

  it('TAB-006 AC1 / PRV-001 AC2: the board shows names only, never sex, age, contact details, tokens, referee or lock data', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const app = createApp({ db });
      const cookie = await signIn(db, 'admin@example.test', 'platform_admin');
      const body = (await (await app.request('/api/admin/tables/board', { headers: { Cookie: cookie } })).json()) as { tables: PublicTableSnapshot[] };
      // The admin shape is the public one plus each match's version (#902): strict, and no private-data key.
      expectPublicResponse(body, adminBoardSchema);
      const text = JSON.stringify(body);
      for (const secret of ['Referee Secret', 'device-secret', 'token-hash-secret', 'private@example.test', '+421900111222', 'pin-hash-secret']) {
        expect(text).not.toContain(secret);
      }
      expect(text).not.toMatch(/"(age|sex|phone|email|refereeName|lockDeviceId)"/);
    } finally {
      await cleanup();
    }
  });

  it('TAB-004 / TAB-006 AC3: the board carries the version of each queued and live match, as the database holds it (#902)', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      await db.update(matches).set({ version: 4 }).where(eq(matches.id, 'm-live'));
      await db.update(matches).set({ version: 7 }).where(eq(matches.id, 'm-called'));
      const app = createApp({ db });
      const cookie = await signIn(db, 'admin@example.test', 'platform_admin');
      const body = (await (await app.request('/api/admin/tables/board', { headers: { Cookie: cookie } })).json()) as { tables: AdminTableSnapshot[] };
      expect(adminBoardSchema.safeParse(body).success).toBe(true);
      expect(body.tables[0]!.current?.version).toBe(4);
      expect(body.tables[0]!.queue[0]!.version).toBe(7);
    } finally {
      await cleanup();
    }
  });

  it('TAB-004 AC1: the versions on the board are the ones a queue change accepts, and the board shows the raised one after it (#902)', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const D = '00000000-0000-4000-8000-00000000000d';
      const E = '00000000-0000-4000-8000-00000000000e';
      await db.insert(players).values([
        { tournamentId: 'current', id: D, name: 'Peter Szabó', age: 30, sex: 'M', personalTokenHash: 'hash-d' },
        { tournamentId: 'current', id: E, name: 'Tomáš Baláž', age: 31, sex: 'M', personalTokenHash: 'hash-e' },
      ]);
      await db.insert(matches).values({ id: '00000000-0000-4000-8000-0000000000f1', divisionId: 'd1', round: 3, playerAId: D, playerBId: E, tableId: 't02', queuePosition: 1, status: 'scheduled' });
      const app = createApp({ db });
      const cookie = await signIn(db, 'admin@example.test', 'platform_admin');
      const read = async () => (await (await app.request('/api/admin/tables/board', { headers: { Cookie: cookie } })).json()) as { tables: AdminTableSnapshot[] };
      const before = await read();
      const called = before.tables[0]!.queue[0]!;
      const next = before.tables[1]!.queue[0]!;
      expect(called.matchId).toBe('m-called');
      // A stale version is refused; the one the board showed is accepted.
      const stale = await changeQueue(db, { kind: 'move', matchId: next.matchId, version: next.version + 1, toTableId: 't01', toIndex: 1 });
      expect(stale.ok).toBe(false);
      const res = await changeQueue(db, { kind: 'move', matchId: next.matchId, version: next.version, toTableId: 't01', toIndex: 1 });
      expect(res.ok).toBe(true);
      const after = await read();
      expect(after.tables[0]!.queue.map((q) => q.matchId)).toEqual(['m-called', '00000000-0000-4000-8000-0000000000f1']);
      expect(after.tables[0]!.queue[1]!.version).toBeGreaterThan(next.version);
    } finally {
      await cleanup();
    }
  });

  it('TAB-006 AC1 / PRV-001 AC2: the public table reads still carry no version (#902)', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const app = createApp({ db });
      const all = await (await app.request('/api/public/tables')).json();
      const one = await (await app.request('/api/public/tables/t01')).json();
      expectPublicResponse(all, publicTablesSchema);
      expectPublicResponse(one, publicTableSnapshotSchema);
      expect(JSON.stringify([all, one])).not.toContain('"version"');
      // The public schema itself refuses a version, so a public route can never answer one.
      const withVersion = { ...(one as PublicTableSnapshot), queue: [{ ...(one as PublicTableSnapshot).queue[0]!, version: 1 }] };
      expect(publicTableSnapshotSchema.safeParse(withVersion).success).toBe(false);
    } finally {
      await cleanup();
    }
  });
});
