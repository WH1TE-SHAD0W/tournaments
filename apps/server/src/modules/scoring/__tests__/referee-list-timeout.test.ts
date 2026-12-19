import { theTournamentId } from '../../../lib/test-tournament.js';
import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { updateTournamentDetails, hashPin } from '../../tournament/service.js';
import { divisions } from '../../divisions/schema.js';
import { players } from '../../registration/schema.js';
import { tables } from '../../tables/schema.js';
import { tournaments } from '../../tournament/schema.js';
import { games, matches } from '../schema.js';
import { liveMatchStates } from '../live-schema.js';

type TestDb = Awaited<ReturnType<typeof createTestDatabase>>['db'];

/** A match in play with its live row, the referee's device holding the lock; reached through createApp only. */
async function setup(db: TestDb) {
  await updateTournamentDetails(db, { refereePinHash: await hashPin('1234'), pinVersion: 1 }, 'admin@tournaments.sk');
  const app = createApp({ db });
  const signin = await app.request('/api/referee/signin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: '1234' }),
  });
  const cookie = signin.headers.get('set-cookie')!.split(';')[0];
  const [t] = await db.select().from(tournaments).limit(1);
  await db.insert(divisions).values({ id: 'div-a', tournamentId: t.id, name: 'Muži', stage: 'group_stage' });
  await db.insert(tables).values({ id: 't1', tournamentId: t.id, label: '1', status: 'in_play' });
  const ps = await db.insert(players).values(
    ['Jozef Horváth', 'Mária Kováčová'].map((name, i) => ({ tournamentId: theTournamentId, name, age: 20, sex: 'M', email: `p${i}@example.test`, personalTokenHash: `test-hash-not-real-${i}` })),
  ).returning();
  const id = randomUUID();
  await db.insert(matches).values({
    id, divisionId: 'div-a', round: 1, playerAId: ps[0].id, playerBId: ps[1].id, tableId: 't1', status: 'in_play',
    bestOf: 3, refereeName: 'Dušan', lockDeviceId: 'device-1', lockExpiry: new Date(Date.now() + 60_000),
  });
  await db.insert(liveMatchStates).values({ matchId: id, currentSet: 1, firstServer: 'A' });
  await db.insert(games).values({ id: randomUUID(), matchId: id, index: 1, startedAt: new Date() });
  return { app, cookie, id, db };
}

const listFor = async (f: Awaited<ReturnType<typeof setup>>, device: string) => {
  const res = await f.app.request('/api/referee/matches', { headers: { cookie: f.cookie, 'x-device-id': device } });
  const body = (await res.json()) as { tables: { matches: { id: string; score: { timeoutEnd: string | null; timeoutPlayer: 'A' | 'B' | null } | null }[] }[]; rest: { id: string; score: { timeoutEnd: string | null; timeoutPlayer: 'A' | 'B' | null } | null }[] };
  return [...body.tables.flatMap((tb) => tb.matches), ...body.rest].find((m) => m.id === f.id)!;
};

describe('SCO-013 AC4 & LIV-005 AC3: a reloaded referee phone resumes a running timeout from the list', () => {
  it('SCO-013 AC4: the list carries the running timeout end, so a reload during a timeout counts down from it', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const end = new Date(Date.now() + 45_000);
      await db.update(liveMatchStates).set({ timeoutEnd: end }).where(eq(liveMatchStates.matchId, f.id));
      const match = await listFor(f, 'device-1');
      expect(match.score?.timeoutEnd).toBe(end.toISOString());
    } finally {
      await cleanup();
    }
  });

  it('SCO-009 AC1: the list names whose timeout runs, so a reloaded or taken-over phone names that player on its countdown', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      await db.update(liveMatchStates).set({ timeoutEnd: new Date(Date.now() + 45_000), timeoutPlayer: 'B' }).where(eq(liveMatchStates.matchId, f.id));
      expect((await listFor(f, 'device-1')).score?.timeoutPlayer).toBe('B');
      // Another phone (a takeover) reads the same player.
      expect((await listFor(f, 'device-2')).score?.timeoutPlayer).toBe('B');
    } finally {
      await cleanup();
    }
  });

  it('LIV-005 AC3: with no timeout running the list says null', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const match = await listFor(f, 'device-1');
      expect(match.score?.timeoutEnd).toBeNull();
      expect(match.score?.timeoutPlayer).toBeNull();
    } finally {
      await cleanup();
    }
  });
});
