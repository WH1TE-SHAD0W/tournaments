import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { createAuth } from '../../auth/auth.js';
import { user } from '../../auth/schema.js';
import { tournaments } from '../../tournament/schema.js';
import { players } from '../../registration/schema.js';
import { divisions } from '../schema.js';
import { groups, groupMemberships } from '../group-schema.js';
import { createDivisionsService } from '../service.js';

type Db = Awaited<ReturnType<typeof createTestDatabase>>['db'];

async function signIn(db: Db, email: string): Promise<string> {
  const auth = createAuth(db);
  await auth.api.signUpEmail({ body: { email, password: 'Password123!', name: 'Test User' }, asResponse: false });
  await db.update(user).set({ role: 'platform_admin', emailVerified: true }).where(eq(user.email, email));
  const res = await auth.api.signInEmail({ body: { email, password: 'Password123!' }, asResponse: true });
  return res.headers.get('set-cookie') || '';
}

/** Seeds division `div-a` with groups "Skupina 2" (locked) and "Skupina 1" (unlocked), and an empty group. */
async function seed(db: Db) {
  await db.insert(tournaments).values({ id: 'current', name: 'Slovenský pohár', date: '2026-12-29', venue: 'Bratislava', refereePinHash: 'dummy-hash' });
  await db.insert(divisions).values([
    { id: 'div-a', tournamentId: 'current', name: 'Muži', groupSize: 4 },
    { id: 'div-empty', tournamentId: 'current', name: 'Prázdna', groupSize: 4 },
  ]);
  await db.insert(groups).values([
    { id: 'g-2', divisionId: 'div-a', name: 'Skupina 2', locked: true, pinned: true },
    { id: 'g-1', divisionId: 'div-a', name: 'Skupina 1', locked: false },
    { id: 'g-3', divisionId: 'div-a', name: 'Skupina 3', locked: false },
  ]);
  const names = ['Peter Novák', 'Jozef Horváth', 'Mária Kováčová', 'Martin Tóth'];
  const ids = names.map(() => randomUUID());
  await db.insert(players).values(
    names.map((name, i) => ({ tournamentId: 'current',
      id: ids[i],
      name,
      age: 30,
      sex: 'male',
      divisionId: 'div-a',
      status: 'active' as const,
      source: 'admin' as const,
      personalTokenHash: `h-${i}`,
    }))
  );
  // Skupina 1 gets Jozef (position 2) and Peter (position 1); Skupina 2 gets Mária, pre-assigned and pinned.
  await db.insert(groupMemberships).values([
    { id: 'm-1', groupId: 'g-1', playerId: ids[1], position: 2, pinned: false, preAssigned: false },
    { id: 'm-2', groupId: 'g-1', playerId: ids[0], position: 1, pinned: true, preAssigned: true },
    { id: 'm-3', groupId: 'g-2', playerId: ids[2], position: 1, pinned: true, preAssigned: true },
  ]);
  return { ids };
}

describe('DIV-007 AC1: the groups board reads every group with its members', () => {
  it('DIV-007 AC1: lists locked and unlocked groups in Slovak order, members by position, empty groups included', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { ids } = await seed(db);
      const service = createDivisionsService();
      const result = await service.listGroupsWithMembers(db, 'div-a');

      expect(result.map((g) => g.name)).toEqual(['Skupina 1', 'Skupina 2', 'Skupina 3']);
      expect(result[0]).toEqual({
        id: 'g-1',
        name: 'Skupina 1',
        locked: false,
        pinned: false,
        members: [
          { playerId: ids[0], name: 'Peter Novák', nickname: null, position: 1, pinned: true, preAssigned: true, clubPlayer: false },
          { playerId: ids[1], name: 'Jozef Horváth', nickname: null, position: 2, pinned: false, preAssigned: false, clubPlayer: false },
        ],
      });
      expect(result[1]).toEqual({
        id: 'g-2',
        name: 'Skupina 2',
        locked: true,
        pinned: true,
        members: [{ playerId: ids[2], name: 'Mária Kováčová', nickname: null, position: 1, pinned: true, preAssigned: true, clubPlayer: false }],
      });
      expect(result[2].members).toEqual([]);
    } finally {
      await cleanup();
    }
  });

  it('ADM-019 AC3: the admin groups read carries each member\'s club-player mark for the board\'s warning', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { ids } = await seed(db);
      await db.update(players).set({ clubPlayer: true }).where(eq(players.id, ids[1]));
      const app = createApp({ db });
      const cookie = await signIn(db, 'admin-groups-club@example.test');
      const res = await app.request('/api/admin/divisions/div-a/groups', { headers: { Cookie: cookie } });
      expect(res.status).toBe(200);
      const body = (await res.json()) as Array<{ id: string; members: Array<Record<string, unknown>> }>;
      const first = body.find((g) => g.id === 'g-1');
      expect(first?.members.map((m) => [m.playerId, m.clubPlayer])).toEqual([
        [ids[0], false],
        [ids[1], true],
      ]);
    } finally {
      await cleanup();
    }
  });

  it('DIV-007 AC1: a division without groups gives an empty list', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const result = await createDivisionsService().listGroupsWithMembers(db, 'div-empty');
      expect(result).toEqual([]);
    } finally {
      await cleanup();
    }
  });

  it('DIV-007 AC1: an unknown division answers 404 NOT_FOUND', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const app = createApp({ db });
      const cookie = await signIn(db, 'admin-groups-404@example.test');
      const res = await app.request('/api/admin/divisions/no-such-division/groups', { headers: { Cookie: cookie } });
      expect(res.status).toBe(404);
      expect(((await res.json()) as { code: string }).code).toBe('NOT_FOUND');
    } finally {
      await cleanup();
    }
  });

  it('DIV-007 AC1: without an admin session the board read answers 401; with one it returns exactly the public board fields', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const app = createApp({ db });
      const anon = await app.request('/api/admin/divisions/div-a/groups');
      expect(anon.status).toBe(401);

      const cookie = await signIn(db, 'admin-groups-200@example.test');
      const res = await app.request('/api/admin/divisions/div-a/groups', { headers: { Cookie: cookie } });
      expect(res.status).toBe(200);
      const body = (await res.json()) as Array<Record<string, unknown>>;
      expect(Object.keys(body[0]).sort()).toEqual(['id', 'locked', 'members', 'name', 'pinned']);
      const member = (body[0].members as Array<Record<string, unknown>>)[0];
      // ADM-019 item 3 (#1342): the admin board read also carries the club-player mark; still no personal fields.
      expect(Object.keys(member).sort()).toEqual(['clubPlayer', 'name', 'nickname', 'pinned', 'playerId', 'position', 'preAssigned']);
      expect(JSON.stringify(body)).not.toMatch(/male|personalTokenHash|phone|email|age/);
    } finally {
      await cleanup();
    }
  });
});
