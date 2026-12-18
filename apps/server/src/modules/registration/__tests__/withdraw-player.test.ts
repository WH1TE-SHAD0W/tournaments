import { getOrCreateTournament } from '../../tournament/service.js';
import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { tournaments } from '../../tournament/schema.js';
import { players } from '../schema.js';
import { divisions } from '../../divisions/schema.js';
import { groups, groupMemberships } from '../../divisions/group-schema.js';
import { auditEntries } from '../../audit/schema.js';
import { createAuth } from '../../auth/auth.js';
import { user } from '../../auth/schema.js';
import { eq } from 'drizzle-orm';

describe('REG-007, DIV-009, PLT-001: Withdraw Player API', () => {
  it('DIV-009 AC1: Player in division & unlocked group -> withdrawn -> divisionId is null and groupMemberships deleted; locked group -> membership NOT deleted', async () => {
    const { db, connectionString, cleanup } = await createTestDatabase();
    try {
      const oldDbUrl = process.env.DATABASE_URL;
      process.env.DATABASE_URL = connectionString;

      const testAuth = createAuth(db);
      await testAuth.api.signUpEmail({
        body: {
          email: 'admin-div@example.test',
          password: 'Password123!',
          name: 'Admin Div',
        },
        asResponse: false,
      });

      await db
        .update(user)
        .set({ role: 'platform_admin', emailVerified: true })
        .where(eq(user.email, 'admin-div@example.test'));

      const signInAdminRes = await testAuth.api.signInEmail({
        body: {
          email: 'admin-div@example.test',
          password: 'Password123!',
        },
        asResponse: true,
      });

      const setCookie = signInAdminRes.headers.get('set-cookie') || '';
      const app = createApp({ db });

      // Create tournament & division
      const [t] = await db.insert(tournaments).values({ id: 'current',
        name: 'Turnaj DIV-009',
        date: '2026-12-29',
        venue: 'Bratislava',
        status: 'Draft',
        settings: '{}',
        registrationKeyHash: 'hash',
        refereePinHash: 'hash',
        pinVersion: 1,
      }).returning();

      const [divUnlocked] = await db.insert(divisions).values({
        id: '123e4567-e89b-12d3-a456-426614174000',
        tournamentId: t.id,
        name: 'Unlocked Division',
        stage: 'pool',
      }).returning();

      const [divLocked] = await db.insert(divisions).values({
        id: '123e4567-e89b-12d3-a456-426614174001',
        tournamentId: t.id,
        name: 'Locked Division',
        stage: 'started',
      }).returning();

      const [grpUnlocked] = await db.insert(groups).values({
        id: 'group-unlocked',
        divisionId: divUnlocked.id,
        name: 'Group Unlocked',
        locked: false,
      }).returning();

      const [grpLocked] = await db.insert(groups).values({
        id: 'group-locked',
        divisionId: divLocked.id,
        name: 'Group Locked',
        locked: true,
      }).returning();

      // Insert two players: one in unlocked group, one in locked group
      const [pUnlocked] = await db.insert(players).values({ tournamentId: 'current',
        name: 'Ján Mrkvicka',
        age: 30,
        sex: 'M',
        status: 'active',
        divisionId: divUnlocked.id,
        personalTokenHash: 'hash1',
      }).returning();

      const [pLocked] = await db.insert(players).values({ tournamentId: 'current',
        name: 'Peter Novotný',
        age: 32,
        sex: 'M',
        status: 'active',
        divisionId: divLocked.id,
        personalTokenHash: 'hash2',
      }).returning();

      await db.insert(groupMemberships).values({
        id: 'mem-unlocked',
        groupId: grpUnlocked.id,
        playerId: pUnlocked.id,
        position: 1,
      });

      await db.insert(groupMemberships).values({
        id: 'mem-locked',
        groupId: grpLocked.id,
        playerId: pLocked.id,
        position: 1,
      });

      // 1. Withdraw player in unlocked group -> divisionId should become null and groupMembership deleted
      const res1 = await app.request(`/api/admin/players/${pUnlocked.id}/withdraw`, {
        method: 'POST',
        headers: {
          Cookie: setCookie,
          'Content-Type': 'application/json',
          'X-Request-Id': 'req-withdraw-unlocked',
        },
      });
      expect(res1.status).toBe(200);

      const [updatedP1] = await db.select().from(players).where(eq(players.id, pUnlocked.id));
      expect(updatedP1.status).toBe('withdrawn');
      expect(updatedP1.divisionId).toBeNull();

      const memberships1 = await db.select().from(groupMemberships).where(eq(groupMemberships.playerId, pUnlocked.id));
      expect(memberships1).toHaveLength(0);

      // 2. Withdraw player in locked group -> membership NOT deleted
      const res2 = await app.request(`/api/admin/players/${pLocked.id}/withdraw`, {
        method: 'POST',
        headers: {
          Cookie: setCookie,
          'Content-Type': 'application/json',
          'X-Request-Id': 'req-withdraw-locked',
        },
      });
      expect(res2.status).toBe(200);

      const [updatedP2] = await db.select().from(players).where(eq(players.id, pLocked.id));
      expect(updatedP2.status).toBe('withdrawn');
      expect(updatedP2.divisionId).toBe(divLocked.id);

      const memberships2 = await db.select().from(groupMemberships).where(eq(groupMemberships.playerId, pLocked.id));
      expect(memberships2).toHaveLength(1);

      if (oldDbUrl) process.env.DATABASE_URL = oldDbUrl;
    } finally {
      await cleanup();
    }
  });

  it('REG-007 AC1 & AC3, PLT-001 AC1, AC2, AC4: Admin can withdraw a player (status: withdrawn), returning 404 if missing, writing audit entry with before/after state (minus secrets), and supporting idempotency', async () => {
    const { db, connectionString, cleanup } = await createTestDatabase();
    try {
      const oldDbUrl = process.env.DATABASE_URL;
      process.env.DATABASE_URL = connectionString;

      const testAuth = createAuth(db);
      await testAuth.api.signUpEmail({
        body: {
          email: 'admin@example.test',
          password: 'Password123!',
          name: 'Admin User',
        },
        asResponse: false,
      });

      await db
        .update(user)
        .set({ role: 'platform_admin', emailVerified: true })
        .where(eq(user.email, 'admin@example.test'));

      const signInAdminRes = await testAuth.api.signInEmail({
        body: {
          email: 'admin@example.test',
          password: 'Password123!',
        },
        asResponse: true,
      });

      const setCookie = signInAdminRes.headers.get('set-cookie') || '';
      const app = createApp({ db });
      const tournament = await getOrCreateTournament(db); // a player belongs to a tournament since #1024

      // Insert active test player
      const [insertedPlayer] = await db.insert(players).values({ tournamentId: tournament.id,
        name: 'Marek Hraško',
        age: 28,
        sex: 'M',
        status: 'active',
        personalTokenHash: 'dummy_hash',
      }).returning();

      // 1. Missing player gets 404 NOT_FOUND
      const missingRes = await app.request('/api/admin/players/00000000-0000-0000-0000-000000000000/withdraw', {
        method: 'POST',
        headers: {
          Cookie: setCookie,
          'Content-Type': 'application/json',
          'X-Request-Id': 'req-missing-withdraw',
        },
      });
      expect(missingRes.status).toBe(404);

      // 2. Successful withdrawal (REG-007 AC1 & AC3, PLT-001 AC4)
      const requestId = 'req-withdraw-123';
      const withdrawRes = await app.request(`/api/admin/players/${insertedPlayer.id}/withdraw`, {
        method: 'POST',
        headers: {
          Cookie: setCookie,
          'Content-Type': 'application/json',
          'X-Request-Id': requestId,
        },
      });

      expect(withdrawRes.status).toBe(200);
      const withdrawJson = (await withdrawRes.json()) as {
        player: { id: string; status: string; personalTokenHash?: string };
      };
      expect(withdrawJson.player.status).toBe('withdrawn');
      expect(withdrawJson.player.personalTokenHash).toBeUndefined();

      // Verify audit entry created with before/after state and no secrets
      const auditRows = await db.select().from(auditEntries);
      const withdrawAudit = auditRows.find((a) => a.what === 'player.withdraw');
      expect(withdrawAudit).toBeDefined();
      expect(withdrawAudit?.playerId).toBe(insertedPlayer.id);

      const beforeState = withdrawAudit?.before as Record<string, unknown> | null;
      const afterState = withdrawAudit?.after as Record<string, unknown> | null;
      expect(beforeState?.status).toBe('active');
      expect(afterState?.status).toBe('withdrawn');
      expect(beforeState?.personalTokenHash).toBeUndefined();
      expect(afterState?.personalTokenHash).toBeUndefined();

      // 3. PLT-001 AC1: Non-UUID ID returns 400 VALIDATION_ERROR with failing field 'id'
      const invalidUuidRes = await app.request('/api/admin/players/not-a-uuid/withdraw', {
        method: 'POST',
        headers: {
          Cookie: setCookie,
          'Content-Type': 'application/json',
          'X-Request-Id': 'req-invalid-uuid',
        },
      });
      expect(invalidUuidRes.status).toBe(400);
      const invalidUuidJson = (await invalidUuidRes.json()) as {
        code: string;
        details?: Array<{ field?: string }>;
      };
      expect(invalidUuidJson.code).toBe('VALIDATION_ERROR');

      // 4. PLT-001 AC2: Repeating same request id returns first result and changes nothing (idempotency replay)
      const repeatRes = await app.request(`/api/admin/players/${insertedPlayer.id}/withdraw`, {
        method: 'POST',
        headers: {
          Cookie: setCookie,
          'Content-Type': 'application/json',
          'X-Request-Id': requestId,
        },
      });

      expect(repeatRes.status).toBe(200);
      expect(repeatRes.headers.get('X-Idempotent-Replay')).toBe('true');
      const repeatJson = (await repeatRes.json()) as typeof withdrawJson;
      expect(repeatJson.player.status).toBe('withdrawn');

      process.env.DATABASE_URL = oldDbUrl;
    } finally {
      await cleanup();
    }
  });
});
