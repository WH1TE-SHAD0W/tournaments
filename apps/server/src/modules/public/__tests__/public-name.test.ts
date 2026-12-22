import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../../app.js';
import { createTestDatabase, type TestDatabase } from '../../../lib/test-db.js';
import { tournaments } from '../../tournament/schema.js';
import { divisions } from '../../divisions/schema.js';
import { groups, groupMemberships } from '../../divisions/group-schema.js';
import { players } from '../../registration/schema.js';
import { hashPersonalToken } from '../../registration/service.js';
import { tables } from '../../tables/schema.js';
import { games, matches } from '../../scoring/schema.js';
import { signIn } from '../../playoffs/helpers.test-util.js';
import type { PublicMatches, PublicPlayerPage, PublicStandings } from '../schemas.js';

/**
 * REG-008 items 5 to 8, server side (#1411): search and order on the public routes, and the reads that keep the real
 * name (the control room board and the exports). The leak check over every public route is `public-routes-walk.test.ts`.
 * Synthetic Slovak names (docs/05-slovak.md).
 */

const TOKEN = 'test-token-not-real-1411';
const HIDDEN = { id: '00000000-0000-4000-8000-000000001411', name: 'Ján Mrkvička', nickname: 'Žabka' };
const NOVAK = '00000000-0000-4000-8000-000000001412';
const TOTH = '00000000-0000-4000-8000-000000001413';

/** One locked group of three with no result yet, so all three are tied and listed by name. */
async function seed(db: TestDatabase['db'], opts: { stage?: 'group_stage' | 'completed' } = {}) {
  await db.insert(tournaments).values({ id: 'current', name: 'Choppa', date: '2026-12-29', venue: 'Bratislava', status: 'Running', refereePinHash: 'h' });
  await db.insert(divisions).values({ id: 'd1', tournamentId: 'current', name: 'Muži', stage: opts.stage ?? 'group_stage' });
  await db.insert(tables).values({ id: 't1', tournamentId: 'current', label: 'Stôl 1', status: 'in_play' });
  const person = (id: string, name: string, place: number) => ({
    id, name, tournamentId: 'current', divisionId: 'd1', age: 30, sex: 'M', finalPlacing: place, personalTokenHash: `test-hash-not-real-${id}`,
  });
  await db.insert(players).values([
    { ...person(HIDDEN.id, HIDDEN.name, 1), showName: false, nickname: HIDDEN.nickname, personalTokenHash: hashPersonalToken(TOKEN) },
    person(NOVAK, 'Peter Novák', 2),
    person(TOTH, 'Martin Tóth', 3),
  ]);
  await db.insert(groups).values({ id: 'g1', divisionId: 'd1', name: 'Skupina A', locked: true });
  await db.insert(groupMemberships).values([HIDDEN.id, NOVAK, TOTH].map((playerId, i) => ({ id: `gm${i}`, groupId: 'g1', playerId, position: i + 1 })));
  const match = { divisionId: 'd1', groupId: 'g1', round: 1, bestOf: 3 };
  await db.insert(matches).values([
    { ...match, id: 'm-hidden', playerAId: HIDDEN.id, playerBId: NOVAK, status: 'in_play', tableId: 't1' },
    { ...match, id: 'm-n', playerAId: NOVAK, playerBId: TOTH, status: 'scheduled' },
    { ...match, id: 'm-t', playerAId: TOTH, playerBId: HIDDEN.id, status: 'called', tableId: 't1', queuePosition: 1 },
  ]);
  await db.insert(games).values({ id: randomUUID(), matchId: 'm-hidden', index: 1, pointsA: 0, pointsB: 0, startedAt: new Date() });
}

async function withApp(fn: (ctx: { db: TestDatabase['db']; get: (url: string, cookie?: string) => Promise<Response> }) => Promise<void>, opts?: Parameters<typeof seed>[1]) {
  const t = await createTestDatabase();
  try {
    await seed(t.db, opts);
    const app = createApp({ db: t.db });
    await fn({ db: t.db, get: async (url, cookie) => app.request(url, cookie ? { headers: { Cookie: cookie } } : {}) });
  } finally {
    await t.cleanup();
  }
}

describe('REG-008: the public name on the public routes', () => {
  it('REG-008 AC7, DSH-003 AC2: the public search finds a nicknamed player by the nickname, without diacritics or case, never by the real name', () => withApp(async ({ get }) => {
    const found = async (q: string) => ((await (await get(`/api/public/t/current/matches?q=${encodeURIComponent(q)}`)).json()) as PublicMatches);
    for (const q of ['Žabka', 'zabka', 'ABK']) {
      expect((await found(q)).matches.map((m) => m.id).sort(), q).toEqual(['m-hidden', 'm-t']);
    }
    for (const q of ['Mrkvička', 'mrkvicka', 'Ján']) expect(await found(q), q).toMatchObject({ matches: [], total: 0 });
    expect((await found('novak')).matches.map((m) => m.id).sort()).toEqual(['m-hidden', 'm-n']);
  }));

  it('REG-008 AC11, DSH-004 AC1: public lists are ordered by the public name, so the place in the list does not hint at the real one', () => withApp(async ({ get }) => {
    // By the real names it would be Ján, Martin, Peter.
    const list = (await (await get('/api/public/matches')).json()) as PublicMatches;
    expect(list.matches.map((m) => m.playerA?.name)).toEqual(['Martin Tóth', 'Peter Novák', 'Žabka']);
    const standings = (await (await get('/api/public/standings')).json()) as PublicStandings;
    const rows = standings.divisions[0]!.groups[0]!.standings;
    expect(rows.every((r) => r.tied)).toBe(true);
    expect(rows.map((r) => r.name)).toEqual(['Martin Tóth', 'Peter Novák', 'Žabka']);
  }));

  it('REG-008 AC5, DSH-006 AC1: the personal link shows the player their own nickname', () => withApp(async ({ get }) => {
    const res = await get(`/api/player?token=${TOKEN}`);
    const text = await res.text();
    const page = JSON.parse(text) as PublicPlayerPage;
    expect(page.player).toEqual({ id: HIDDEN.id, name: 'Žabka', withdrawn: false });
    expect(page.group!.standings.map((r) => r.name)).toContain('Žabka');
    expect(text).not.toContain('Mrkvička');
  }));

  it('REG-008 AC5 and AC6, DSH-002 AC1, TAB-006 AC1: the tables show the nickname to the public and the real name on the control room board', () => withApp(async ({ db, get }) => {
    type Board = { tables: Array<{ current: { playerA: string }; queue: Array<{ playerB: string }> }> };
    const names = (b: Board) => [b.tables[0]!.current.playerA, b.tables[0]!.queue[0]!.playerB];
    expect(names((await (await get('/api/public/tables')).json()) as Board)).toEqual(['Žabka', 'Žabka']);
    expect(names({ tables: [(await (await get('/api/public/tables/t1')).json()) as Board['tables'][number]] })).toEqual(['Žabka', 'Žabka']);
    const cookie = await signIn(db, 'admin-1411@example.test', 'platform_admin');
    const board = await get('/api/admin/tables/board', cookie);
    expect(board.status).toBe(200);
    expect(names((await board.json()) as Board)).toEqual(['Ján Mrkvička', 'Ján Mrkvička']);
  }));

  it('REG-008 AC8, ADM-007 AC1: the export keeps the real name', () => withApp(async ({ db, get }) => {
    const cookie = await signIn(db, 'admin-1411@example.test', 'platform_admin');
    const res = await get('/api/admin/export/divisions/d1/placings.csv', cookie);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain('Ján Mrkvička');
    expect(text).not.toContain('Žabka');
  }, { stage: 'completed' }));
});
