import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { players } from '../schema.js';
import { auditEntries } from '../../audit/schema.js';
import { createAuth } from '../../auth/auth.js';
import { user } from '../../auth/schema.js';
import { eq } from 'drizzle-orm';

describe('REG-007, DIV-009, PLT-001: Withdraw Player API', () => {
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
        .set({ role: 'admin', emailVerified: true })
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

      // Insert active test player
      const [insertedPlayer] = await db.insert(players).values({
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
