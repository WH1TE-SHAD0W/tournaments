import { theTournamentId } from '../../../lib/test-tournament.js';
import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';

import { createTestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { getOrCreateTournament } from '../../tournament/service.js';
import { divisions } from '../schema.js';
import { groups, groupMemberships } from '../group-schema.js';
import { divisionsService } from '../service.js';
import { matches } from '../../scoring/schema.js';
import { tables } from '../../tables/schema.js';
import { auditEntries } from '../../audit/schema.js';
import { players } from '../../registration/schema.js';
import { withdrawPlayer } from '../../registration/service.js';

type TestDb = Awaited<ReturnType<typeof createTestDatabase>>['db'];
const ADMIN = 'admin@example.test';

/** Division A is locked with W (withdrawn, kept in the group), A and B. Division B is a pool with X and Y. */
async function world(db: TestDb) {
  await getOrCreateTournament(db);
  await db.insert(divisions).values([
    { id: 'div-a', tournamentId: theTournamentId, name: 'Muži A', stage: 'group_stage' },
    { id: 'div-b', tournamentId: theTournamentId, name: 'Muži B', stage: 'pool' },
  ]);
  await db.insert(groups).values([
    { id: 'grp-a', divisionId: 'div-a', name: 'A', locked: true },
    { id: 'grp-b', divisionId: 'div-b', name: 'B', locked: false },
  ]);
  await db.insert(tables).values([{ id: 't1', tournamentId: theTournamentId, label: '1' }]);
  let n = 0;
  const mk = async (name: string, divisionId: string, group: string) => {
    n += 1;
    const [p] = await db
      .insert(players)
      .values({ tournamentId: theTournamentId, name, age: 30, sex: 'M', email: `mv${n}@example.test`, personalTokenHash: `test-hash-not-real-mv-${n}`, arrivedAt: new Date(), divisionId, status: 'active' })
      .returning();
    await db.insert(groupMemberships).values({ id: randomUUID(), groupId: group, playerId: p.id, position: n });
    return p.id;
  };
  return {
    W: await mk('Juraj Hudák', 'div-a', 'grp-a'),
    A: await mk('Ján Varga', 'div-a', 'grp-a'),
    B: await mk('Peter Malý', 'div-a', 'grp-a'),
    X: await mk('Lucia Szabová', 'div-b', 'grp-b'),
    Y: await mk('Zuzana Balážová', 'div-b', 'grp-b'),
  };
}

const matchBetween = async (db: TestDb, a: string, b: string) =>
  (await db.select().from(matches)).find((m) => (m.playerAId === a && m.playerBId === b) || (m.playerAId === b && m.playerBId === a));

describe('DIV-003 AC2 / DIV-009 AC2: a move into a locked group with a withdrawn member', () => {
  it('DIV-009 AC2: the match against the withdrawn member is written as the walkover to the moved player, never queued, and the standings show it', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { W, X } = await world(db);
      await withdrawPlayer(db, W, ADMIN);
      await divisionsService.movePlayersDivision(db, { playerId: X, targetDivisionId: 'div-a', targetGroupId: 'grp-a' }, ADMIN);

      const vsW = await matchBetween(db, X, W);
      expect(vsW).toBeDefined();
      expect(vsW!.status).toBe('walkover');
      expect(vsW!.winnerId).toBe(X);
      expect(vsW!.tableId).toBeNull();
      expect(vsW!.queuePosition).toBeNull();
      const walkoverAudit = (await db.select().from(auditEntries)).filter((a) => a.what === 'match.walkover' && a.matchId === vsW!.id);
      expect(walkoverAudit).toHaveLength(1);
      expect(walkoverAudit[0].playerId).toBe(X);
      expect((walkoverAudit[0].after as { sets: number[] }).sets).toEqual([2, 0]);
      expect((await db.select().from(auditEntries)).filter((a) => a.what === 'match.call' && a.matchId === vsW!.id)).toHaveLength(0);

      const app = createApp({ db });
      const res = await app.request('/api/public/standings');
      const body = (await res.json()) as { divisions: Array<{ id: string; groups: Array<{ id: string; standings: Array<{ playerId: string; won: number; lost: number }> }> }> };
      const group = body.divisions.find((d) => d.id === 'div-a')!.groups.find((g) => g.id === 'grp-a')!;
      expect(group.standings.find((r) => r.playerId === X)).toMatchObject({ won: 1 });
      expect(group.standings.find((r) => r.playerId === W)).toMatchObject({ lost: 1 });
    } finally {
      await cleanup();
    }
  });

  it('DIV-003 AC2 / DIV-009 AC2: a bulk move gives a walkover to each moved player against the withdrawn member, and the other matches are scheduled as before', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { W, X, Y, A } = await world(db);
      await withdrawPlayer(db, W, ADMIN);
      await divisionsService.movePlayersDivision(db, { playerIds: [X, Y], targetDivisionId: 'div-a', targetGroupId: 'grp-a' }, ADMIN);

      expect((await matchBetween(db, X, W))!.status).toBe('walkover');
      expect((await matchBetween(db, Y, W))!.status).toBe('walkover');
      expect((await matchBetween(db, Y, W))!.winnerId).toBe(Y);
      expect(['scheduled', 'called']).toContain((await matchBetween(db, X, A))!.status);
      const walkovers = (await db.select().from(matches)).filter((m) => m.status === 'walkover');
      expect(walkovers.every((m) => m.tableId === null)).toBe(true);
    } finally {
      await cleanup();
    }
  });
});
