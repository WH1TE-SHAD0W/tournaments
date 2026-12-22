import { randomUUID } from 'node:crypto';
import { createApp } from '../../../app.js';
import { createTestDatabase, type TestDatabase } from '../../../lib/test-db.js';
import { tournaments } from '../../tournament/schema.js';
import { divisions } from '../../divisions/schema.js';
import { groups, groupMemberships } from '../../divisions/group-schema.js';
import { players } from '../../registration/schema.js';
import { hashPersonalToken } from '../../registration/service.js';
import { tables } from '../../tables/schema.js';
import { games, matches } from '../../scoring/schema.js';

export const TOKEN = 'test-token-not-real-1411';
export const HIDDEN = { id: '00000000-0000-4000-8000-000000001411', name: 'Ján Mrkvička', nickname: 'Žabka' };
export const NOVAK = '00000000-0000-4000-8000-000000001412';
export const TOTH = '00000000-0000-4000-8000-000000001413';

/** `hidden`: in play, the hidden player against Novák. `novak`: Novák against Tóth, no table. `toth`: called, Tóth against the hidden player. */
export const MATCH = {
  hidden: '00000000-0000-4000-8000-0000000014a1',
  novak: '00000000-0000-4000-8000-0000000014a2',
  toth: '00000000-0000-4000-8000-0000000014a3',
};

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
    { ...match, id: MATCH.hidden, playerAId: HIDDEN.id, playerBId: NOVAK, status: 'in_play', tableId: 't1' },
    { ...match, id: MATCH.novak, playerAId: NOVAK, playerBId: TOTH, status: 'scheduled' },
    { ...match, id: MATCH.toth, playerAId: TOTH, playerBId: HIDDEN.id, status: 'called', tableId: 't1', queuePosition: 1 },
  ]);
  await db.insert(games).values({ id: randomUUID(), matchId: MATCH.hidden, index: 1, pointsA: 0, pointsB: 0, startedAt: new Date() });
}

export async function withApp(fn: (ctx: { db: TestDatabase['db']; get: (url: string, cookie?: string) => Promise<Response> }) => Promise<void>, opts?: Parameters<typeof seed>[1]) {
  const t = await createTestDatabase();
  try {
    await seed(t.db, opts);
    const app = createApp({ db: t.db });
    await fn({ db: t.db, get: async (url, cookie) => app.request(url, cookie ? { headers: { Cookie: cookie } } : {}) });
  } finally {
    await t.cleanup();
  }
}
