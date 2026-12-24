import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { eq } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { addClassicDivisions } from '../../../lib/classic-divisions.test-util.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import { tournaments } from '../../tournament/schema.js';
import { divisions } from '../schema.js';
import { createDivisionsService } from '../service.js';
import { players } from '../../registration/schema.js';
import { createDivisionsRoutes } from '../routes.js';
import type { Db } from '../../../lib/db.js';

/** ADM-018 (#1323): a club player under 18 is counted, reassigned and started as if aged 18. Synthetic names. */
const T = 'current';
const KIDS = `${T}-kids`;
const MEN_YOUNG = `${T}-men-18-35`;
const MEN_MID = `${T}-men-36-65`;
const WOMEN = `${T}-women`;

async function setUp(db: Db) {
  await db.insert(tournaments).values({ id: T, name: 'Slovenský pohár 2026', date: '2026-12-29', venue: 'Bratislava', status: 'Draft', refereePinHash: 'dummyhash' });
  await addClassicDivisions(db, T);
  const app = registerErrorHandlers(new Hono().route('/api/divisions', createDivisionsRoutes(db)));
  let seq = 0;
  const send = (method: string, path: string, body: unknown) =>
    app.request(path, { method, headers: { 'Content-Type': 'application/json', 'x-request-id': `req-club-${++seq}` }, body: JSON.stringify(body) });
  const addPlayer = async (name: string, age: number, sex: 'male' | 'female', divisionId: string | null, clubPlayer = false) => {
    const [row] = await db
      .insert(players)
      .values({ tournamentId: T, name, age, sex, status: 'active', source: 'admin', personalTokenHash: `h-${name}`, arrivedAt: new Date(), divisionId, clubPlayer })
      .returning({ id: players.id });
    return row!.id;
  };
  const divisionOf = async (id: string) => (await db.select({ d: players.divisionId }).from(players).where(eq(players.id, id)))[0]!.d;
  return { send, addPlayer, divisionOf };
}

describe('ADM-018 item 3: a club kid counts and starts in an adult division', () => {
  it('DIV-001 AC6: a saved timeline edit moves a club kid out of 0–18 into the narrowest adult range of his sex; other kids stay', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { send, addPlayer, divisionOf } = await setUp(db);
      const club = await addPlayer('Ján Varga', 12, 'male', KIDS, true);
      const clubGirl = await addPlayer('Žofia Kováčová', 15, 'female', KIDS, true);
      const kid = await addPlayer('Peter Novák', 12, 'male', KIDS);
      const clubAdult = await addPlayer('Jozef Horváth', 40, 'male', MEN_MID, true);
      expect((await send('PATCH', `/api/divisions/${MEN_YOUNG}`, { maxAge: 34 })).status).toBe(200);
      expect(await divisionOf(club)).toBe(MEN_YOUNG);
      expect(await divisionOf(clubGirl)).toBe(WOMEN);
      expect(await divisionOf(kid)).toBe(KIDS);
      expect(await divisionOf(clubAdult)).toBe(MEN_MID);
    } finally {
      await cleanup();
    }
  });

  it('DIV-004 AC3 / DIV-001 AC7: starting the adult division takes the club kid from the pool; starting 0–18 never does', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { send, addPlayer, divisionOf } = await setUp(db);
      const club = await addPlayer('Ján Varga', 12, 'male', null, true);
      for (const [i, name] of ['Peter Novák', 'Martin Tóth', 'Tomáš Kováč'].entries()) await addPlayer(name, 13 + i, 'male', null);
      for (const [i, name] of ['Marek Horváth', 'Ján Mrkvička', 'Jozef Baláž'].entries()) await addPlayer(name, 20 + i, 'male', null);
      const kids = await send('POST', `/api/divisions/${KIDS}/start`, { seed: 7 });
      expect(kids.status).toBe(200);
      expect(await divisionOf(club)).toBeNull();
      const men = await send('POST', `/api/divisions/${MEN_YOUNG}/start`, { seed: 7 });
      expect(men.status).toBe(200);
      expect(await divisionOf(club)).toBe(MEN_YOUNG);
    } finally {
      await cleanup();
    }
  });

  it('DIV-004 AC3 / DIV-001 AC7: with the default Deti 0–18 next to Muži 19–35, the club kid is never taken by Deti', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await db.insert(tournaments).values({ id: T, name: 'Slovenský pohár 2026', date: '2026-12-29', venue: 'Bratislava', status: 'Draft', refereePinHash: 'dummyhash' });
      await createDivisionsService().createDefaultDivisions(db, T);
      const [deti] = await db.select().from(divisions).where(eq(divisions.tournamentId, T));
      expect(deti).toMatchObject({ minAge: 0, maxAge: 18 });
      await db.insert(divisions).values({ id: `${T}-men-19-35`, tournamentId: T, name: 'Muži 19–35', minAge: 19, maxAge: 35, sexRule: 'male' });
      const app = registerErrorHandlers(new Hono().route('/api/divisions', createDivisionsRoutes(db)));
      let seq = 0;
      const start = (id: string) => app.request(`/api/divisions/${id}/start`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-request-id': `req-club-default-${++seq}` }, body: JSON.stringify({ seed: 3 }) });
      const add = async (name: string, age: number, clubPlayer = false) =>
        (await db.insert(players).values({ tournamentId: T, name, age, sex: 'male', status: 'active', source: 'admin', personalTokenHash: `h-${name}`, arrivedAt: new Date(), clubPlayer }).returning({ id: players.id }))[0]!.id;
      const club = await add('Ján Varga', 12, true);
      for (const [i, name] of ['Peter Novák', 'Martin Tóth', 'Tomáš Kováč'].entries()) await add(name, 13 + i);
      for (const [i, name] of ['Marek Horváth', 'Ján Mrkvička', 'Jozef Baláž'].entries()) await add(name, 22 + i);
      const divisionOf = async () => (await db.select({ d: players.divisionId }).from(players).where(eq(players.id, club)))[0]!.d;
      expect((await start(deti!.id)).status).toBe(200);
      expect(await divisionOf()).toBeNull();
      expect((await start(`${T}-men-19-35`)).status).toBe(200);
      expect(await divisionOf()).toBe(`${T}-men-19-35`);
    } finally {
      await cleanup();
    }
  });
});
