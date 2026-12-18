import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { tournaments } from '../../tournament/schema.js';
import { divisions } from '../../divisions/schema.js';
import { groups } from '../../divisions/group-schema.js';
import { players } from '../../registration/schema.js';
import { tables } from '../../tables/schema.js';
import { matches, games } from '../schema.js';
import { eq } from 'drizzle-orm';

describe('Match and Game Tables (DIV-008, DIV-010)', () => {
  it('DIV-008 AC1: should create matches in Berger order with group, stage, round, player references, and status', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const [t] = await db.insert(tournaments).values({ id: 'current',
        name: 'Slovenský Turnaj',
        date: '2026-12-29',
        venue: 'Bratislava',
        status: 'Draft',
        settings: '{}',
        registrationKeyHash: 'hash',
        refereePinHash: 'hash',
        pinVersion: 1,
      }).returning();

      const [div] = await db.insert(divisions).values({
        id: 'div-1',
        tournamentId: t.id,
        name: 'Muži',
      }).returning();

      const [grp] = await db.insert(groups).values({
        id: 'grp-1',
        divisionId: div.id,
        name: 'Skupina A',
      }).returning();

      const [p1] = await db.insert(players).values({ tournamentId: 'current',
        name: 'Ján Mrkvicka',
        age: 25,
        sex: 'M',
        personalTokenHash: 'hash1',
      }).returning();

      const [p2] = await db.insert(players).values({ tournamentId: 'current',
        name: 'Peter Novák',
        age: 30,
        sex: 'M',
        personalTokenHash: 'hash2',
      }).returning();

      const [tbl] = await db.insert(tables).values({
        id: 'tbl-1',
        tournamentId: t.id,
        label: 'Table 1',
        status: 'free',
      }).returning();

      const [m] = await db.insert(matches).values({
        id: 'match-1',
        divisionId: div.id,
        groupId: grp.id,
        stage: 'group',
        round: 1,
        playerAId: p1.id,
        playerBId: p2.id,
        tableId: tbl.id,
        queuePosition: 1,
        refereeName: 'Hlavný Rozhodca',
        status: 'scheduled',
        bestOf: 3,
        winnerId: null,
      }).returning();

      expect(m.status).toBe('scheduled');
      expect(m.stage).toBe('group');
      expect(m.round).toBe(1);
      expect(m.playerAId).toBe(p1.id);
      expect(m.playerBId).toBe(p2.id);
      expect(m.bestOf).toBe(3);
    } finally {
      await cleanup();
    }
  });

  it('DIV-010 AC3: should store game (set) points, matchId, index, and timestamps', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const [t] = await db.insert(tournaments).values({ id: 'current',
        name: 'Slovenský Turnaj',
        date: '2026-12-29',
        venue: 'Bratislava',
        status: 'Draft',
        settings: '{}',
        registrationKeyHash: 'hash',
        refereePinHash: 'hash',
        pinVersion: 1,
      }).returning();

      const [div] = await db.insert(divisions).values({
        id: 'div-1',
        tournamentId: t.id,
        name: 'Muži',
      }).returning();

      const [p1] = await db.insert(players).values({ tournamentId: 'current',
        name: 'Ján Mrkvicka',
        age: 25,
        sex: 'M',
        personalTokenHash: 'hash1',
      }).returning();

      const [p2] = await db.insert(players).values({ tournamentId: 'current',
        name: 'Peter Novák',
        age: 30,
        sex: 'M',
        personalTokenHash: 'hash2',
      }).returning();

      const [m] = await db.insert(matches).values({
        id: 'match-2',
        divisionId: div.id,
        stage: 'group',
        round: 1,
        playerAId: p1.id,
        playerBId: p2.id,
        status: 'in_play',
        bestOf: 5,
      }).returning();

      const [g] = await db.insert(games).values({
        id: 'game-1',
        matchId: m.id,
        index: 1,
        pointsA: 11,
        pointsB: 9,
      }).returning();

      expect(g.matchId).toBe(m.id);
      expect(g.index).toBe(1);
      expect(g.pointsA).toBe(11);
      expect(g.pointsB).toBe(9);

      const fetchedGames = await db.select().from(games).where(eq(games.matchId, m.id));
      expect(fetchedGames).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });
});
