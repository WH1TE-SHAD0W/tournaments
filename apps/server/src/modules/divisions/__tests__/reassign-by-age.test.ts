import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { eq } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { addClassicDivisions } from '../../../lib/classic-divisions.test-util.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import { tournaments } from '../../tournament/schema.js';
import { players } from '../../registration/schema.js';
import { auditEntries } from '../../audit/schema.js';
import { divisions } from '../schema.js';
import { groups, groupMemberships } from '../group-schema.js';
import { createDivisionsRoutes } from '../routes.js';
import { createDivisionsService } from '../service.js';
import type { Db } from '../../../lib/db.js';

const T = 'current';
const MEN_YOUNG = `${T}-men-18-35`;
const MEN_MID = `${T}-men-36-65`;
const MEN_OLD = `${T}-men-65plus`;

async function setUp(db: Db) {
  await db.insert(tournaments).values({
    id: T,
    name: 'Slovenský pohár 2026',
    date: '2026-12-29',
    venue: 'Bratislava',
    status: 'Draft',
    refereePinHash: 'dummyhash',
  });
  await addClassicDivisions(db, T);
  const app = registerErrorHandlers(new Hono().route('/api/divisions', createDivisionsRoutes(db)));
  let seq = 0;
  const send = (method: string, path: string, body: unknown) =>
    app.request(path, {
      method,
      headers: { 'Content-Type': 'application/json', 'x-request-id': `req-reassign-${++seq}` },
      body: JSON.stringify(body),
    });
  const addPlayer = async (name: string, age: number, divisionId: string | null, divisionManual = false) => {
    const [row] = await db
      .insert(players)
      .values({ tournamentId: T, name, age, sex: 'male', status: 'active', source: 'admin', personalTokenHash: `h-${name}`, arrivedAt: new Date(), divisionId, divisionManual })
      .returning({ id: players.id });
    return row.id;
  };
  const divisionOf = async (id: string) => (await db.select({ d: players.divisionId }).from(players).where(eq(players.id, id)))[0].d;
  const reassignAudits = () => db.select().from(auditEntries).where(eq(auditEntries.what, 'division.reassign_by_age'));
  return { send, addPlayer, divisionOf, reassignAudits };
}

describe('DIV-001 item 6: a saved timeline edit reassigns players by age', () => {
  it('DIV-001 AC6: a moved edge moves the players who now fit the neighbour, with one audit entry of counts and no names', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { send, addPlayer, divisionOf, reassignAudits } = await setUp(db);
      const p33 = await addPlayer('Marek Horváth', 33, MEN_YOUNG);
      const p30 = await addPlayer('Tomáš Kováč', 30, MEN_YOUNG);
      const p50 = await addPlayer('Jozef Baláž', 50, MEN_MID);

      // Linked drag of the 18–35 | 36–65 seam down to 31 | 32: two saves, as the timeline sends them.
      expect((await send('PATCH', `/api/divisions/${MEN_YOUNG}`, { maxAge: 31 })).status).toBe(200);
      expect((await send('PATCH', `/api/divisions/${MEN_MID}`, { minAge: 32 })).status).toBe(200);

      expect(await divisionOf(p33)).toBe(MEN_MID);
      expect(await divisionOf(p30)).toBe(MEN_YOUNG);
      expect(await divisionOf(p50)).toBe(MEN_MID);

      const audits = await reassignAudits();
      expect(audits).toHaveLength(1);
      const after = audits[0].after as { movedCount: number; divisions: Array<{ divisionId: string; in: number; out: number }> };
      expect(after.movedCount).toBe(1);
      expect(after.divisions).toEqual([
        { divisionId: MEN_YOUNG, in: 0, out: 1 },
        { divisionId: MEN_MID, in: 1, out: 0 },
      ]);
      const stored = JSON.stringify(audits[0].after);
      for (const leaked of ['Marek', 'Tomáš', 'Jozef', p33, p30, p50]) expect(stored).not.toContain(leaked);
    } finally {
      await cleanup();
    }
  });

  it('DIV-001 AC6: a player in a gap stays put; an overlap goes to the narrowest range', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { send, addPlayer, divisionOf } = await setUp(db);
      const p34 = await addPlayer('Peter Novák', 34, MEN_YOUNG);
      const p38 = await addPlayer('Martin Varga', 38, MEN_MID);

      // A gap: 18–35 shrinks to 18–33, nobody covers 34 or 35, so the 34-year-old stays.
      expect((await send('PATCH', `/api/divisions/${MEN_YOUNG}`, { maxAge: 33 })).status).toBe(200);
      expect(await divisionOf(p34)).toBe(MEN_YOUNG);

      // Free mode overlap: 18–40 (22 years) is narrower than 36–65 (29 years), so 34 and 38 both go to it.
      expect((await send('PATCH', `/api/divisions/${MEN_YOUNG}`, { maxAge: 40 })).status).toBe(200);
      expect(await divisionOf(p34)).toBe(MEN_YOUNG);
      expect(await divisionOf(p38)).toBe(MEN_YOUNG);
    } finally {
      await cleanup();
    }
  });

  it('DIV-001 AC6, DIV-002 AC3: a player moved by hand keeps their division', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { send, addPlayer, divisionOf } = await setUp(db);
      const manual = await addPlayer('Lukáš Szabó', 33, MEN_YOUNG, true);
      const auto = await addPlayer('Ján Molnár', 33, MEN_YOUNG);

      expect((await send('PATCH', `/api/divisions/${MEN_YOUNG}`, { maxAge: 31 })).status).toBe(200);
      expect((await send('PATCH', `/api/divisions/${MEN_MID}`, { minAge: 32 })).status).toBe(200);

      expect(await divisionOf(manual)).toBe(MEN_YOUNG);
      expect(await divisionOf(auto)).toBe(MEN_MID);
    } finally {
      await cleanup();
    }
  });

  it('DIV-001 AC6, DIV-003: a started division neither gives nor takes players', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { send, addPlayer, divisionOf, reassignAudits } = await setUp(db);
      const inStarted = await addPlayer('Michal Tóth', 70, MEN_OLD);
      const wouldJoin = await addPlayer('Róbert Lukáč', 64, MEN_MID);
      await db.update(divisions).set({ stage: 'started' }).where(eq(divisions.id, MEN_OLD));

      // 36–65 shrinks to 36–60: 64 now fits no pool division (65+ is started), so he stays.
      expect((await send('PATCH', `/api/divisions/${MEN_MID}`, { maxAge: 60 })).status).toBe(200);
      // 36–60 widens to 36–80: the 70-year-old fits it, but his division is started, so he stays.
      expect((await send('PATCH', `/api/divisions/${MEN_MID}`, { maxAge: 80 })).status).toBe(200);

      expect(await divisionOf(inStarted)).toBe(MEN_OLD);
      expect(await divisionOf(wouldJoin)).toBe(MEN_MID);
      expect(await reassignAudits()).toHaveLength(0);
    } finally {
      await cleanup();
    }
  });

  it('DIV-001 AC6: a seam merge and a new division in a gap reassign too', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { send, addPlayer, divisionOf } = await setUp(db);
      const p34 = await addPlayer('Filip Hudák', 34, MEN_YOUNG);
      const p70 = await addPlayer('Igor Kráľ', 70, MEN_OLD);

      // Gap 34–35, then a new division created over it takes the 34-year-old.
      expect((await send('PATCH', `/api/divisions/${MEN_YOUNG}`, { maxAge: 33 })).status).toBe(200);
      const created = await send('POST', '/api/divisions', { id: 'new-34-35', name: 'Muži 34–35', minAge: 34, maxAge: 35, sexRule: 'male' });
      expect(created.status).toBe(201);
      expect(await divisionOf(p34)).toBe('new-34-35');

      // Seam merge of the new 34–35 into 18–33: the merged 34-year-old now fits no division (a gap), so he stays in
      // the target.
      expect((await send('POST', '/api/divisions/merge', { targetDivisionId: MEN_YOUNG, sourceDivisionIds: ['new-34-35'] })).status).toBe(200);
      expect(await divisionOf(p34)).toBe(MEN_YOUNG);
      // Seam merge of 65+ into 36–65: right after the merge the 70-year-old is in 36–65 but fits no pool division, so he
      // stays; once the target widens to 36–120 he fits it.
      expect((await send('POST', '/api/divisions/merge', { targetDivisionId: MEN_MID, sourceDivisionIds: [MEN_OLD] })).status).toBe(200);
      expect((await send('PATCH', `/api/divisions/${MEN_MID}`, { maxAge: 120 })).status).toBe(200);
      expect(await divisionOf(p70)).toBe(MEN_MID);
    } finally {
      await cleanup();
    }
  });

  it('DIV-001 AC6: a merge moves a merged player who now fits another division', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { send, addPlayer, divisionOf } = await setUp(db);
      // A 50-year-old wrongly in 65+ (an automatic placement): merging 65+ into 18–35 lands him in 18–35, where he does
      // not fit; the same save moves him to 36–65, the division his age fits.
      const p50 = await addPlayer('Pavol Šimko', 50, MEN_OLD);
      expect((await send('POST', '/api/divisions/merge', { targetDivisionId: MEN_YOUNG, sourceDivisionIds: [MEN_OLD] })).status).toBe(200);
      expect(await divisionOf(p50)).toBe(MEN_MID);
    } finally {
      await cleanup();
    }
  });

  it('DIV-001 AC6: a timeline split by age does not mark players as moved by hand, so a later drag still moves them', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { send, addPlayer, divisionOf } = await setUp(db);
      const p30 = await addPlayer('Adam Bielik', 30, MEN_YOUNG);
      // Quick split of 18–35 at 27 | 28, as the timeline sends it: the split (byAge) then the source's new range.
      const split = await send('POST', '/api/divisions/split', {
        sourceDivisionId: MEN_YOUNG,
        newDivision: { id: 'men-28-35', name: 'Muži 28–35', minAge: 28, maxAge: 35, sexRule: 'male' },
        playerIds: [p30],
        byAge: true,
      });
      expect(split.status).toBe(201);
      expect((await send('PATCH', `/api/divisions/${MEN_YOUNG}`, { maxAge: 27 })).status).toBe(200);
      expect(await divisionOf(p30)).toBe('men-28-35');
      const [row] = await db.select({ manual: players.divisionManual }).from(players).where(eq(players.id, p30));
      expect(row.manual).toBe(false);

      // A later drag of the 28–35 | 36–65 seam down to 29 | 30 moves him on.
      expect((await send('PATCH', '/api/divisions/men-28-35', { maxAge: 29 })).status).toBe(200);
      expect((await send('PATCH', `/api/divisions/${MEN_MID}`, { minAge: 30 })).status).toBe(200);
      expect(await divisionOf(p30)).toBe(MEN_MID);
    } finally {
      await cleanup();
    }
  });

  it('DIV-001 AC6: equal widths go to the division listed first (Slovak name order)', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { send, addPlayer, divisionOf } = await setUp(db);
      const p33 = await addPlayer('Dávid Kollár', 33, MEN_YOUNG);
      expect((await send('POST', '/api/divisions', { id: 'div-b', name: 'Muži B', minAge: 30, maxAge: 40, sexRule: 'male' })).status).toBe(201);
      expect(await divisionOf(p33)).toBe('div-b');
      // Same width as Muži B, listed before it: the tie goes to Muži A.
      expect((await send('POST', '/api/divisions', { id: 'div-a', name: 'Muži A', minAge: 30, maxAge: 40, sexRule: 'male' })).status).toBe(201);
      expect(await divisionOf(p33)).toBe('div-a');
    } finally {
      await cleanup();
    }
  });

  it('DIV-001 AC6, DIV-006: a player placed in a group by hand keeps their division and place', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { send, addPlayer, divisionOf } = await setUp(db);
      const placed = await addPlayer('Samuel Polák', 33, MEN_YOUNG);
      await db.insert(groups).values({ id: 'g-young-a', divisionId: MEN_YOUNG, name: 'A' });
      await db.insert(groupMemberships).values({ id: 'gm-1', groupId: 'g-young-a', playerId: placed, position: 0, pinned: true, preAssigned: true });

      expect((await send('PATCH', `/api/divisions/${MEN_YOUNG}`, { maxAge: 31 })).status).toBe(200);
      expect((await send('PATCH', `/api/divisions/${MEN_MID}`, { minAge: 32 })).status).toBe(200);

      expect(await divisionOf(placed)).toBe(MEN_YOUNG);
      expect(await db.select().from(groupMemberships).where(eq(groupMemberships.playerId, placed))).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });

  it('DIV-001 AC6: a drawn pool division neither gives nor takes players', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { send, addPlayer, divisionOf } = await setUp(db);
      const drawn = await addPlayer('Oliver Mráz', 50, MEN_MID);
      const p33 = await addPlayer('Viktor Sloboda', 33, MEN_YOUNG);
      // A draw's membership (preAssigned false) marks 36–65 as drawn.
      await db.insert(groups).values({ id: 'g-mid-a', divisionId: MEN_MID, name: 'A' });
      await db.insert(groupMemberships).values({ id: 'gm-2', groupId: 'g-mid-a', playerId: drawn, position: 0, preAssigned: false });

      // 18–35 shrinks to 18–31: the 33-year-old would fit 36–65 once it starts at 32, but it is drawn, so he stays.
      expect((await send('PATCH', `/api/divisions/${MEN_YOUNG}`, { maxAge: 31 })).status).toBe(200);
      expect((await send('PATCH', `/api/divisions/${MEN_MID}`, { minAge: 32 })).status).toBe(200);
      expect(await divisionOf(p33)).toBe(MEN_YOUNG);
      expect(await divisionOf(drawn)).toBe(MEN_MID);
    } finally {
      await cleanup();
    }
  });

  it('DIV-001 AC6: a refused save moves nobody and writes no reassignment entry', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { send, addPlayer, divisionOf, reassignAudits } = await setUp(db);
      const p70 = await addPlayer('Erik Baran', 70, MEN_OLD);
      await db.update(divisions).set({ stage: 'started' }).where(eq(divisions.id, MEN_OLD));
      expect((await send('PATCH', `/api/divisions/${MEN_OLD}`, { minAge: 70 })).status).toBe(409);
      expect((await send('PATCH', `/api/divisions/${MEN_MID}`, { minAge: 40, maxAge: 30 })).status).toBe(400);
      expect(await divisionOf(p70)).toBe(MEN_OLD);
      expect(await reassignAudits()).toHaveLength(0);
    } finally {
      await cleanup();
    }
  });
});

describe('REG-006 AC3 & DIV-006 AC2: who the reassignment by age may move, seen through a range edit', () => {
  it('REG-006 AC3: a range edit never places a late registrant into a division whose groups were drawn', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { send, addPlayer, divisionOf, reassignAudits } = await setUp(db);
      const service = createDivisionsService();
      const early: string[] = [];
      for (const [i, name] of ['Ján Novák', 'Peter Horváth', 'Martin Kováč', 'Jozef Varga'].entries()) {
        early.push(await addPlayer(name, 20 + i, MEN_YOUNG));
      }
      await service.runDivisionDraw(db, MEN_YOUNG, { seed: 7 });
      const membersBefore = (await db.select().from(groupMemberships)).map((m) => `${m.groupId}:${m.playerId}`).sort();
      expect(membersBefore).toHaveLength(4);

      // Late registrants after the draw: one still in the pool, one stored in the open 36–65.
      const lateInPool = await addPlayer('Michal Tóth', 37, null);
      const lateStored = await addPlayer('Tomáš Nagy', 37, MEN_MID);

      // 18–35 widens to 18–40 (22 years, narrower than 36–65): both late 37-year-olds now fit the drawn division best.
      // The stored one is the probe: only the drawn rule keeps him out of it. The pool one is left alone by design (a pool
      // player's division is fixed at a start or by hand, REG-006 AC1), and must stay so. Only the admin places them.
      expect((await send('PATCH', `/api/divisions/${MEN_YOUNG}`, { maxAge: 40 })).status).toBe(200);

      expect(await divisionOf(lateInPool)).toBeNull();
      expect(await divisionOf(lateStored)).toBe(MEN_MID);
      for (const id of early) expect(await divisionOf(id)).toBe(MEN_YOUNG);
      expect((await db.select().from(groupMemberships)).map((m) => `${m.groupId}:${m.playerId}`).sort()).toEqual(membersBefore);
      expect(await reassignAudits()).toHaveLength(0);
    } finally {
      await cleanup();
    }
  });

  it('DIV-006 AC2: a division holding only players placed by hand still gives and takes players on a range edit', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { send, addPlayer, divisionOf, reassignAudits } = await setUp(db);
      const service = createDivisionsService();
      const placedA = await addPlayer('Lukáš Baláž', 20, MEN_YOUNG);
      const placedB = await addPlayer('Marek Szabó', 33, MEN_YOUNG);
      const unplaced = await addPlayer('Andrej Molnár', 33, MEN_YOUNG);
      const neighbour = await addPlayer('Filip Lukáč', 38, MEN_MID);
      await service.placePlayerInGroup(db, MEN_YOUNG, { playerId: placedA, groupNumber: 1 });
      await service.placePlayerInGroup(db, MEN_YOUNG, { playerId: placedB, groupNumber: 1 });
      const ms = await db.select().from(groupMemberships);
      expect(ms).toHaveLength(2);
      expect(ms.every((m) => m.preAssigned)).toBe(true);

      // Gives: the seam moves to 31 | 32, so the unplaced 33-year-old leaves for 36–65.
      expect((await send('PATCH', `/api/divisions/${MEN_YOUNG}`, { maxAge: 31 })).status).toBe(200);
      expect((await send('PATCH', `/api/divisions/${MEN_MID}`, { minAge: 32 })).status).toBe(200);
      expect(await divisionOf(unplaced)).toBe(MEN_MID);
      expect(await divisionOf(placedB)).toBe(MEN_YOUNG);

      // Takes: 18–31 widens to 18–40 (narrower than 32–65), so the 33- and 38-year-olds come back.
      expect((await send('PATCH', `/api/divisions/${MEN_YOUNG}`, { maxAge: 40 })).status).toBe(200);
      expect(await divisionOf(unplaced)).toBe(MEN_YOUNG);
      expect(await divisionOf(neighbour)).toBe(MEN_YOUNG);

      // The hand-placed players keep their division and their places throughout, the 33-year-old too (DIV-006: a place
      // stays; after the 31 | 32 seam he fits 32–65 best).
      expect(await divisionOf(placedA)).toBe(MEN_YOUNG);
      expect(await divisionOf(placedB)).toBe(MEN_YOUNG);
      expect((await db.select().from(groupMemberships)).map((m) => m.playerId).sort()).toEqual([placedA, placedB].sort());
      expect(await reassignAudits()).toHaveLength(2);
    } finally {
      await cleanup();
    }
  });
});
