import { eq } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { createAuth } from '../../auth/auth.js';
import { user } from '../../auth/schema.js';
import { tournaments } from '../../tournament/schema.js';
import { divisions } from '../../divisions/schema.js';
import { players } from '../../registration/schema.js';

export type Db = Awaited<ReturnType<typeof createTestDatabase>>['db'];

/** Private fields every seeded player carries: none may appear in any export (ADM-007 item 3, PRV-001). */
export const PRIVATE = {
  phone: '+421900111222',
  email: 'hrac.export@example.test',
  token: 'test-token-not-real',
  age: 47,
} as const;

/** Synthetic Slovak names (docs/05-slovak.md), with diacritics; listed in place order 1 to 4 of division `d-m`. */
export const PLACED = ['Žofia Kováčová', 'Ján Mrkvička', 'Zuzana Kráľová', 'Ľubica Ťažká'] as const;

export async function signIn(db: Db, email: string, role: 'platform_admin' | 'organiser'): Promise<string> {
  const auth = createAuth(db);
  await auth.api.signUpEmail({ body: { email, password: 'Password123!', name: 'Test User' }, asResponse: false });
  await db.update(user).set({ role, emailVerified: true }).where(eq(user.email, email));
  const res = await auth.api.signInEmail({ body: { email, password: 'Password123!' }, asResponse: true });
  return res.headers.get('set-cookie') || '';
}

/**
 * One tournament with three divisions: `d-m` ("Muži 18–35", complete, places 1 to 4 stored plus two unplaced
 * players), `d-z` ("Ženy", complete, places 1 to 4) and `d-k` ("Kadeti", still in its group stage).
 */
export async function seedExports(db: Db, opts: { divisionName?: string } = {}) {
  await db.insert(tournaments).values({ id: 'current',
    name: 'Rally — Slovenský pohár', date: '2026-12-29', venue: 'Športová hala Žilina', status: 'Running', settings: '{}',
    registrationKeyHash: 'h', refereePinHash: 'h', pinVersion: 1,
  });
  await db.insert(divisions).values([
    { id: 'd-m', tournamentId: 'current', name: opts.divisionName ?? 'Muži 18–35', stage: 'completed' },
    { id: 'd-z', tournamentId: 'current', name: 'Ženy', stage: 'completed' },
    { id: 'd-k', tournamentId: 'current', name: 'Kadeti', stage: 'group_stage' },
  ]);
  const base = { age: PRIVATE.age, sex: 'F', phone: PRIVATE.phone, email: PRIVATE.email };
  // Inserted out of place order, so the export's order is its own.
  await db.insert(players).values([
    { tournamentId: 'current', ...base, name: PLACED[2], divisionId: 'd-m', finalPlacing: 3, personalTokenHash: `${PRIVATE.token}-3` },
    { tournamentId: 'current', ...base, name: PLACED[0], divisionId: 'd-m', finalPlacing: 1, personalTokenHash: `${PRIVATE.token}-1` },
    { tournamentId: 'current', ...base, name: PLACED[3], divisionId: 'd-m', finalPlacing: 4, personalTokenHash: `${PRIVATE.token}-4` },
    { tournamentId: 'current', ...base, name: PLACED[1], divisionId: 'd-m', finalPlacing: 2, personalTokenHash: `${PRIVATE.token}-2` },
    { tournamentId: 'current', ...base, name: 'Peter Novák', divisionId: 'd-m', personalTokenHash: `${PRIVATE.token}-5` },
    { tournamentId: 'current', ...base, name: 'Martin Tóth', divisionId: 'd-m', personalTokenHash: `${PRIVATE.token}-6` },
    { tournamentId: 'current', ...base, name: 'Mária Kováčová', divisionId: 'd-z', finalPlacing: 1, personalTokenHash: `${PRIVATE.token}-7` },
    { tournamentId: 'current', ...base, name: 'Lucia Szabová', divisionId: 'd-z', finalPlacing: 2, personalTokenHash: `${PRIVATE.token}-8` },
    { tournamentId: 'current', ...base, name: 'Zuzana Balážová', divisionId: 'd-z', finalPlacing: 3, personalTokenHash: `${PRIVATE.token}-9` },
    { tournamentId: 'current', ...base, name: 'Katarína Molnárová', divisionId: 'd-z', finalPlacing: 4, personalTokenHash: `${PRIVATE.token}-10` },
    { tournamentId: 'current', ...base, name: 'Jozef Horváth', divisionId: 'd-k', personalTokenHash: `${PRIVATE.token}-11` },
  ]);
}

/** A fresh database with an admin session and the seed above. */
export async function withExports(
  fn: (ctx: { db: Db; cookie: string; get: (path: string, cookie?: string) => Promise<Response> }) => Promise<void>,
  opts: { divisionName?: string } = {},
): Promise<void> {
  const { db, cleanup } = await createTestDatabase();
  try {
    const cookie = await signIn(db, 'admin@example.test', 'platform_admin');
    await seedExports(db, opts);
    const app = createApp({ db });
    const get = async (path: string, as: string | undefined = cookie) =>
      app.request(`/api/admin/export/divisions/${path}`, as ? { headers: { Cookie: as } } : {});
    await fn({ db, cookie, get });
  } finally {
    await cleanup();
  }
}

/** Fails when a private value of a seeded player shows up in an export's text. */
export function privateFieldsIn(text: string): string[] {
  const found: string[] = [];
  if (text.includes(PRIVATE.phone) || text.includes('900111222')) found.push('phone');
  if (text.includes(PRIVATE.email) || text.includes('@')) found.push('email');
  if (text.includes(PRIVATE.token)) found.push('token');
  if (text.includes(String(PRIVATE.age))) found.push('age');
  if (/pohlavie|vek\b|telef|e-mail/i.test(text)) found.push('label');
  return found;
}
