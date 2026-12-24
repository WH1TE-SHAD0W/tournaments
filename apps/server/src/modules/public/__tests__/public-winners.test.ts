import { describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { tournaments } from '../../tournament/schema.js';
import { divisions } from '../../divisions/schema.js';
import { players } from '../../registration/schema.js';
import { publicStandingsSchema, publicTournamentSchema, type PublicStandings, type PublicTournament } from '../schemas.js';
import { expectPublicResponse } from './public-fields.js';

type Db = TestDatabase['db'];
type Stage = 'group_stage' | 'playoffs' | 'completed';

// Synthetic Slovak names (docs/05-slovak.md).
async function seed(db: Db, stages: Record<string, Stage>) {
  await db.insert(tournaments).values({ id: 'current', name: 'Choppa', date: '2026-12-29', venue: 'Bratislava', status: 'Running', refereePinHash: 'h' });
  await db.insert(divisions).values(
    Object.entries(stages).map(([id, stage]) => ({ id, tournamentId: 'current', name: id === 'd-m' ? 'Muži 18–35' : 'Ženy', stage })),
  );
}

async function addPlayer(db: Db, divisionId: string, name: string, finalPlacing: number | null, over: { showName?: boolean; nickname?: string } = {}) {
  await db.insert(players).values({
    tournamentId: 'current', divisionId, name, finalPlacing, age: 31, sex: 'M', phone: '+421900111222', email: 'x@example.test',
    personalTokenHash: `test-hash-not-real-${name}`, ...over,
  });
}

async function withDb(stages: Record<string, Stage>, fn: (ctx: { db: Db; get: (path: string) => Promise<string> }) => Promise<void>) {
  const { db, cleanup } = await createTestDatabase();
  try {
    await seed(db, stages);
    const app = createApp({ db });
    await fn({ db, get: async (path) => {
      const res = await app.request(path);
      expect(res.status, path).toBe(200);
      return res.text();
    } });
  } finally {
    await cleanup();
  }
}

const standings = async (get: (p: string) => Promise<string>) => {
  const text = await get('/api/public/t/current/standings');
  return { text, body: JSON.parse(text) as PublicStandings };
};
const tournament = async (get: (p: string) => Promise<string>) =>
  JSON.parse(await get('/api/public/t/current/tournament')) as PublicTournament;
const places = (body: PublicStandings, id: string) => body.divisions.find((d) => d.id === id)!.placings.map((p) => [p.place, p.name]);

describe('DSH-017: the places a completed division gives the public site', () => {
  it('DSH-017 AC1, AC5: a decided final of a division the admin has not completed gives no placings and no completed division', async () => {
    await withDb({ 'd-m': 'playoffs', 'd-z': 'group_stage' }, async ({ db, get }) => {
      await addPlayer(db, 'd-m', 'Ján Vlček', 1);
      await addPlayer(db, 'd-m', 'Peter Novák', 2);
      const { text, body } = await standings(get);
      expect(body.divisions.map((d) => d.placings)).toEqual([[], []]);
      expect(text).not.toContain('Ján Vlček');
      expect((await tournament(get)).anyCompleted).toBe(false);
    });
  });

  it('DSH-017 AC2, AC3: a completed division gives places 1 to 3 in order, players sharing a place both, place 4 never; the other division none', async () => {
    await withDb({ 'd-m': 'completed', 'd-z': 'group_stage' }, async ({ db, get }) => {
      await addPlayer(db, 'd-m', 'Martin Tomčík', 3);
      await addPlayer(db, 'd-m', 'Peter Novák', 1);
      await addPlayer(db, 'd-m', 'Ján Vlček', 1);
      await addPlayer(db, 'd-m', 'Jozef Hruška', 4);
      await addPlayer(db, 'd-z', 'Mária Kováčová', 1);
      const { body } = await standings(get);
      expect(places(body, 'd-m')).toEqual([[1, 'Ján Vlček'], [1, 'Peter Novák'], [3, 'Martin Tomčík']]);
      expect(places(body, 'd-z')).toEqual([]);
      expect((await tournament(get)).anyCompleted).toBe(true);
    });
  });

  it('DSH-017 AC5, PRV-001 AC2, REG-008 AC5: a player with a nickname is named by it, the real name is in no response, and only public fields leave', async () => {
    await withDb({ 'd-m': 'completed' }, async ({ db, get }) => {
      await addPlayer(db, 'd-m', 'Ján Mrkvička', 1, { showName: false, nickname: 'Žabka' });
      const { text, body } = await standings(get);
      expect(places(body, 'd-m')).toEqual([[1, 'Žabka']]);
      expect(text).not.toContain('Mrkvička');
      expectPublicResponse(body, publicStandingsSchema);
      const summary = await get('/api/public/t/current/tournament');
      expect(summary).not.toContain('Mrkvička');
      expectPublicResponse(JSON.parse(summary), publicTournamentSchema);
    });
  });
});
