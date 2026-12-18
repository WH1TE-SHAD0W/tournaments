import { theTournamentId } from '../../../lib/test-tournament.js';
import { getOrCreateTournament } from '../../tournament/service.js';
import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { players } from '../schema.js';
import { auditEntries } from '../../audit/schema.js';
import { createAuth } from '../../auth/auth.js';
import { user } from '../../auth/schema.js';
import { eq } from 'drizzle-orm';

describe('REG-007, PLT-001: Edit player API', () => {
  it('REG-007 AC1 & AC3, PLT-001 AC1, AC2, AC4: Admin can edit any player field, validating input, writing audit entry with before/after state (minus secrets), and supporting idempotency', async () => {
    const { db, connectionString, cleanup } = await createTestDatabase();
    await getOrCreateTournament(db); // players need a tournament since #1024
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

      // Insert test player
      const [insertedPlayer] = await db.insert(players).values({ tournamentId: theTournamentId,
        name: 'Peter Malý',
        age: 22,
        sex: 'M',
        status: 'active',
        personalTokenHash: 'dummy_hash',
      }).returning();

      // 1. PLT-001 AC1: Invalid input gets 400 with error code and failing field
      const invalidRes = await app.request(`/api/admin/players/${insertedPlayer.id}`, {
        method: 'PATCH',
        headers: {
          Cookie: setCookie,
          'Content-Type': 'application/json',
          'X-Request-Id': 'req-edit-invalid',
        },
        body: JSON.stringify({
          age: 200, // out of range
        }),
      });

      expect(invalidRes.status).toBe(400);
      const invalidJson = (await invalidRes.json()) as { code: string; field?: string };
      expect(invalidJson.code).toBe('VALIDATION_ERROR');
      expect(invalidJson.field).toBe('age');

      // 2. REG-007 AC1 & AC3, PLT-001 AC4: Successful edit updates player and writes audit entry
      const requestId = 'req-edit-valid-123';
      const editRes = await app.request(`/api/admin/players/${insertedPlayer.id}`, {
        method: 'PATCH',
        headers: {
          Cookie: setCookie,
          'Content-Type': 'application/json',
          'X-Request-Id': requestId,
        },
        body: JSON.stringify({
          name: 'Peter Veľký',
          age: 23,
        }),
      });

      expect(editRes.status).toBe(200);
      const editJson = (await editRes.json()) as {
        player: { id: string; name: string; age: number; status: string; personalTokenHash?: string };
      };
      expect(editJson.player.name).toBe('Peter Veľký');
      expect(editJson.player.age).toBe(23);
      // DIV-009 (#292): a withdrawal is not an edit; the status stays (the withdraw route does it)
      expect(editJson.player.status).toBe('active');
      expect(editJson.player.personalTokenHash).toBeUndefined(); // never returned

      // Verify audit entry created with before/after state and no personalTokenHash
      const auditRows = await db.select().from(auditEntries);
      const editAudit = auditRows.find((a) => a.what === 'player.edit');
      expect(editAudit).toBeDefined();
      expect(editAudit?.playerId).toBe(insertedPlayer.id);

      const beforeState = editAudit?.before as Record<string, unknown> | null;
      const afterState = editAudit?.after as Record<string, unknown> | null;
      expect(beforeState?.name).toBe('Peter Malý');
      expect(afterState?.name).toBe('Peter Veľký');
      expect(beforeState?.personalTokenHash).toBeUndefined();
      expect(afterState?.personalTokenHash).toBeUndefined();

      // 3. PLT-001 AC2: Repeating same request id returns first result and changes nothing (idempotency replay)
      const repeatRes = await app.request(`/api/admin/players/${insertedPlayer.id}`, {
        method: 'PATCH',
        headers: {
          Cookie: setCookie,
          'Content-Type': 'application/json',
          'X-Request-Id': requestId,
        },
        body: JSON.stringify({
          name: 'Peter Veľký',
          age: 23,
        }),
      });

      expect(repeatRes.status).toBe(200);
      expect(repeatRes.headers.get('X-Idempotent-Replay')).toBe('true');
      const repeatJson = (await repeatRes.json()) as typeof editJson;
      expect(repeatJson.player.name).toBe('Peter Veľký');

      process.env.DATABASE_URL = oldDbUrl;
    } finally {
      await cleanup();
    }
  });
});
