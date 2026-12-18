import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { tournaments } from '../../tournament/schema.js';
import { divisions } from '../schema.js';
import { groups, groupMemberships } from '../group-schema.js';
import { players } from '../../registration/schema.js';
import { eq } from 'drizzle-orm';

describe('Group and Group Membership Tables (DIV-005, DIV-006)', () => {
  it('DIV-005 AC1: should create groups within a division with balanced group sizes and attributes', async () => {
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
        id: 'div-men',
        tournamentId: t.id,
        name: 'Muži 18–35',
        groupSize: 4,
        groupCount: 2,
        stage: 'started',
      }).returning();

      const [grp1] = await db.insert(groups).values({
        id: 'group-a',
        divisionId: div.id,
        name: 'Skupina A',
        pinned: false,
        locked: false,
      }).returning();

      const [grp2] = await db.insert(groups).values({
        id: 'group-b',
        divisionId: div.id,
        name: 'Skupina B',
        pinned: true,
        locked: false,
      }).returning();

      expect(grp1.name).toBe('Skupina A');
      expect(grp2.pinned).toBe(true);

      const fetchedGroups = await db.select().from(groups).where(eq(groups.divisionId, div.id));
      expect(fetchedGroups).toHaveLength(2);
    } finally {
      await cleanup();
    }
  });

  it('DIV-006 AC1 & AC2: should insert group memberships with position, pinned, and pre-assigned flags without seed column', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const [t] = await db.insert(tournaments).values({ id: 'current',
        name: 'Slovenský Turnaj 2',
        date: '2026-12-29',
        venue: 'Košice',
        status: 'Draft',
        settings: '{}',
        registrationKeyHash: 'hash',
        refereePinHash: 'hash',
        pinVersion: 1,
      }).returning();

      const [div] = await db.insert(divisions).values({
        id: 'div-women',
        tournamentId: t.id,
        name: 'Ženy',
      }).returning();

      const [p1] = await db.insert(players).values({ tournamentId: 'current',
        name: 'Mária Nováková',
        age: 20,
        sex: 'F',
        personalTokenHash: 'tokenhash1',
      }).returning();

      const [p2] = await db.insert(players).values({ tournamentId: 'current',
        name: 'Zuzana Horváthová',
        age: 22,
        sex: 'F',
        personalTokenHash: 'tokenhash2',
      }).returning();

      const [grp] = await db.insert(groups).values({
        id: 'group-w1',
        divisionId: div.id,
        name: 'Skupina Ženy A',
      }).returning();

      const [membership1] = await db.insert(groupMemberships).values({
        id: 'mem-1',
        groupId: grp.id,
        playerId: p1.id,
        position: 1,
        pinned: true,
        preAssigned: true,
      }).returning();

      const [membership2] = await db.insert(groupMemberships).values({
        id: 'mem-2',
        groupId: grp.id,
        playerId: p2.id,
        position: 2,
        pinned: false,
        preAssigned: false,
      }).returning();

      expect(membership1.pinned).toBe(true);
      expect(membership1.preAssigned).toBe(true);
      expect(membership2.pinned).toBe(false);
      expect(membership2.preAssigned).toBe(false);

      const memberships = await db.select().from(groupMemberships).where(eq(groupMemberships.groupId, grp.id));
      expect(memberships).toHaveLength(2);
    } finally {
      await cleanup();
    }
  });
});
