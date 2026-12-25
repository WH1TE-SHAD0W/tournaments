import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { players } from '../schema.js';
import { auditEntries } from '../../audit/schema.js';
import { createAuth } from '../../auth/auth.js';
import { user } from '../../auth/schema.js';
import { eq } from 'drizzle-orm';

describe('REG-007, PLT-001: Add player by hand API', () => {
  it('REG-007 AC1 & AC3, PLT-001 AC1, AC2, AC4: Admin can add a player by hand, returning token once, validating input, writing audit entry, and supporting idempotency', async () => {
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

      // 1. PLT-001 AC1: Invalid input gets 400 with error code and failing field, never echoing input
      const invalidRes = await app.request('/api/admin/players', {
        method: 'POST',
        headers: {
          Cookie: setCookie,
          'Content-Type': 'application/json',
          'X-Request-Id': 'req-invalid-1',
        },
        body: JSON.stringify({
          name: '', // invalid
          age: 25,
          sex: 'M',
        }),
      });

      expect(invalidRes.status).toBe(400);
      const invalidJson = (await invalidRes.json()) as { code: string; field?: string };
      expect(invalidJson.code).toBe('VALIDATION_ERROR');
      expect(invalidJson.field).toBe('name');

      // 2. PLT-001 AC2: Missing request id gets 400
      const noReqIdRes = await app.request('/api/admin/players', {
        method: 'POST',
        headers: {
          Cookie: setCookie,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: 'Ján Novák',
          age: 30,
          sex: 'M',
        }),
      });
      expect(noReqIdRes.status).toBe(400);

      // 3. REG-007 AC1 & AC3, PLT-001 AC4: Successful add by hand returns personal token once and records audit entry
      const validBody = {
        name: 'Ján Novák',
        age: 30,
        sex: 'M',
        email: 'jan@example.test',
      };
      const requestId = 'req-add-player-123';

      const addRes = await app.request('/api/admin/players', {
        method: 'POST',
        headers: {
          Cookie: setCookie,
          'Content-Type': 'application/json',
          'X-Request-Id': requestId,
        },
        body: JSON.stringify(validBody),
      });

      expect(addRes.status).toBe(201);
      const addJson = (await addRes.json()) as {
        player: { id: string; name: string; source: string; personalTokenHash?: string };
        personalToken: string;
      };
      expect(addJson.player).toBeDefined();
      expect(addJson.player.name).toBe('Ján Novák');
      expect(addJson.player.source).toBe('admin');
      expect(addJson.personalToken).toBeDefined();
      expect(typeof addJson.personalToken).toBe('string');
      expect(addJson.player.personalTokenHash).toBeUndefined(); // never returned in player object

      // Verify player saved in DB with source 'admin' and token hashed
      const [savedPlayer] = await db.select().from(players).where(eq(players.id, addJson.player.id));
      expect(savedPlayer).toBeDefined();
      expect(savedPlayer.source).toBe('admin');
      expect(savedPlayer.personalTokenHash).toBeDefined();
      expect(savedPlayer.personalTokenHash).not.toBe(addJson.personalToken);

      // Verify audit entry created (PLT-001 AC4, REG-007 AC3)
      const auditRows = await db.select().from(auditEntries);
      const addAudit = auditRows.find((a) => a.what === 'player.add_admin');
      expect(addAudit).toBeDefined();
      expect(addAudit?.playerId).toBe(savedPlayer.id);

      // 4. PLT-001 AC2: Repeating same request id returns first result and changes nothing (idempotency replay)
      const repeatRes = await app.request('/api/admin/players', {
        method: 'POST',
        headers: {
          Cookie: setCookie,
          'Content-Type': 'application/json',
          'X-Request-Id': requestId,
        },
        body: JSON.stringify(validBody),
      });

      expect(repeatRes.status).toBe(201);
      expect(repeatRes.headers.get('X-Idempotent-Replay')).toBe('true');
      const repeatJson = (await repeatRes.json()) as typeof addJson;
      expect(repeatJson.player.id).toBe(addJson.player.id);
      // PRV-005 item 10, REG-007 item 11 (#1632): the link is in the first answer only.
      expect(repeatJson.personalToken).toBeNull();

      // Verify no duplicate player inserted
      const allPlayers = await db.select().from(players);
      expect(allPlayers.length).toBe(1);

      process.env.DATABASE_URL = oldDbUrl;
    } finally {
      await cleanup();
    }
  });
});
