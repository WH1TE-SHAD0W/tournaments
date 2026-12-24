import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { createTestDatabase } from '../../lib/test-db.js';
import { createApp } from '../../app.js';
import { createAuth } from '../auth/auth.js';
import { user } from '../auth/schema.js';
import { tournaments } from '../tournament/schema.js';
import { divisions } from '../divisions/schema.js';
import { groups, groupMemberships } from '../divisions/group-schema.js';
import { players } from '../registration/schema.js';
import { tables } from '../tables/schema.js';
import { matches, games } from '../scoring/schema.js';

export type Db = Awaited<ReturnType<typeof createTestDatabase>>['db'];
export type Test = Awaited<ReturnType<typeof createTestDatabase>>;
export type Sets = Array<[number, number]>;
export interface Reply {
  res: Response;
  body: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  text: string;
}

export async function signIn(db: Db, email: string, role: 'platform_admin' | 'organiser'): Promise<string> {
  const auth = createAuth(db);
  await auth.api.signUpEmail({ body: { email, password: 'Password123!', name: 'Test User' }, asResponse: false });
  await db.update(user).set({ role, emailVerified: true }).where(eq(user.email, email));
  const res = await auth.api.signInEmail({ body: { email, password: 'Password123!' }, asResponse: true });
  return res.headers.get('set-cookie') || '';
}

const NAMES = [
  'Jozef Horváth', 'Mária Kováčová', 'Peter Novák', 'Lucia Szabová', 'Martin Tóth', 'Zuzana Balážová',
  'Ján Varga', 'Katarína Molnárová', 'Ján Mrkvička', 'Žofia Kováčová', 'Eva Hudáková', 'Zuzana Kráľová',
];

export async function seedBase(db: Db, opts: {
  settings?: string; mode?: 'per_group' | 'total'; count?: number;
  tieDecider?: 'head_to_head' | 'sets_diff' | 'points_diff'; stage?: 'group_stage' | 'playoffs';
} = {}) {
  await db.insert(tournaments).values({ id: 'current',
    name: 'Rally', date: '2026-12-29', venue: 'Bratislava', status: 'Running', settings: opts.settings ?? '{}',
    registrationKeyHash: 'h', refereePinHash: 'h', pinVersion: 1,
  });
  await db.insert(divisions).values({
    id: 'd1', tournamentId: 'current', name: 'Muži', stage: opts.stage ?? 'group_stage',
    qualifiersMode: opts.mode ?? 'per_group', qualifiersCount: opts.count ?? 2, tieDecider: opts.tieDecider ?? 'head_to_head',
  });
  await db.insert(tables).values({ id: 'tbl-1', tournamentId: 'current', label: 'Stôl 1' });
}

let nameCursor = 0;
/** Players of division d1 with synthetic names (the key is appended so that each is unique); ids by key. */
export async function addPlayers(db: Db, keys: string[], status: 'active' | 'withdrawn' = 'active'): Promise<Record<string, string>> {
  const rows = await db.insert(players).values(keys.map((k) => ({ tournamentId: 'current',
    name: `${NAMES[nameCursor++ % NAMES.length]} ${k}`, age: 31, sex: 'M', phone: '+421900111222', email: 'x@example.test',
    personalTokenHash: `test-token-not-real-${k}`, divisionId: 'd1', status,
  }))).returning();
  return Object.fromEntries(keys.map((k, i) => [k, rows[i]!.id]));
}

export async function addGroup(db: Db, id: string, ids: string[], locked = true) {
  await db.insert(groups).values({ id, divisionId: 'd1', name: `Skupina ${id}`, locked });
  if (ids.length > 0) await db.insert(groupMemberships).values(ids.map((playerId, i) => ({ id: `${id}-m${i}`, groupId: id, playerId, position: i + 1 })));
}

const T = new Date('2026-12-29T10:00:00Z');
/** `winner` beat `loser`; sets are from the winner's view. Returns the match id. */
export async function beat(
  db: Db, groupId: string, winner: string, loser: string, sets: Sets = [[11, 5], [11, 5]],
  status: 'completed' | 'walkover' | 'retired' = 'completed',
) {
  const id = randomUUID();
  await db.insert(matches).values({ id, divisionId: 'd1', groupId, round: 1, playerAId: winner, playerBId: loser, status, winnerId: winner, bestOf: 3 });
  if (sets.length) await db.insert(games).values(sets.map(([a, b], i) => ({ id: randomUUID(), matchId: id, index: i + 1, pointsA: a, pointsB: b, endedAt: T })));
  return id;
}

export async function pendingMatch(db: Db, groupId: string, a: string, b: string, status: 'scheduled' | 'in_play' = 'scheduled') {
  await db.insert(matches).values({ id: randomUUID(), divisionId: 'd1', groupId, round: 2, playerAId: a, playerBId: b, status });
}

/** A group of three: 1 beats 2 and 3, 2 beats 3, every set 11-5. Every group made so is level with the others. */
export async function symmetricGroup(db: Db, gid: string, [p1, p2, p3]: string[]) {
  await addGroup(db, gid, [p1!, p2!, p3!]);
  await beat(db, gid, p1!, p2!);
  await beat(db, gid, p1!, p3!);
  await beat(db, gid, p2!, p3!);
}

export interface Ctx {
  t: Test;
  db: Db;
  get: (path: string) => Promise<Reply>;
  send: (method: string, path: string, body?: unknown, requestId?: string) => Promise<Reply>;
}

/** A fresh database, the app and an admin session; paths are relative to /api/admin/playoffs/. */
export async function withApp<R>(fn: (ctx: Ctx) => Promise<R>): Promise<R> {
  const t = await createTestDatabase();
  try {
    const app = createApp({ db: t.db });
    const cookie = await signIn(t.db, 'admin@example.test', 'platform_admin');
    const call = async (method: string, path: string, body?: unknown, requestId?: string): Promise<Reply> => {
      const res = await app.request(`/api/admin/playoffs/${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', Cookie: cookie, ...(method !== 'GET' ? { 'x-request-id': requestId ?? randomUUID() } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await res.text();
      return { res, text, body: text ? JSON.parse(text) : null };
    };
    return await fn({ t, db: t.db, get: (path) => call('GET', path), send: call });
  } finally {
    await t.cleanup();
  }
}
