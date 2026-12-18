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

describe('REG-007, PLT-001: Bulk Import API (CSV & Pasted List)', () => {
  it('REG-007 AC2 & AC3, PLT-001 AC1, AC2, AC4: Preview parses CSV/pasted list showing valid, invalid, or possible duplicate rows, executes import, records audit entries, and supports idempotency', async () => {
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

      // Insert existing player for duplicate check
      await db.insert(players).values({ tournamentId: theTournamentId,
        name: 'Ján Novák',
        age: 25,
        sex: 'M',
        personalTokenHash: 'dummy_hash',
      });

      const csvContent = `name,age,sex\nJán Novák,25,M\nPeter Malý,30,M\nInvalid Player,abc,X`;

      // 1. Preview endpoint test
      const previewRes = await app.request('/api/admin/players/import/preview', {
        method: 'POST',
        headers: {
          Cookie: setCookie,
          'Content-Type': 'application/json',
          'X-Request-Id': 'req-preview-1',
        },
        body: JSON.stringify({ content: csvContent }),
      });

      expect(previewRes.status).toBe(200);
      const previewJson = (await previewRes.json()) as {
        rows: Array<{ rowNumber: number; name: string; status: string; reason?: string }>;
      };
      expect(previewJson.rows.length).toBe(3);
      expect(previewJson.rows[0].status).toBe('possible_duplicate');
      expect(previewJson.rows[1].status).toBe('valid');
      expect(previewJson.rows[2].status).toBe('invalid');
      expect(previewJson.rows[2].reason).toBeDefined();

      // 2. Execute endpoint test (PLT-001 AC2, AC4, REG-007 AC2, AC3)
      const executeRes = await app.request('/api/admin/players/import/execute', {
        method: 'POST',
        headers: {
          Cookie: setCookie,
          'Content-Type': 'application/json',
          'X-Request-Id': 'req-execute-123',
        },
        body: JSON.stringify({ content: csvContent }),
      });

      expect(executeRes.status).toBe(201);
      const executeJson = (await executeRes.json()) as {
        importedCount: number;
        errors: Array<unknown>;
      };
      expect(executeJson.importedCount).toBe(2); // Ján Novák (duplicate) + Peter Malý (valid) imported, Invalid Player skipped
      expect(executeJson.errors.length).toBe(1);

      // Verify audit entries written
      const auditRows = await db.select().from(auditEntries);
      const importAudits = auditRows.filter((a) => a.what === 'player.import');
      expect(importAudits.length).toBe(1); // one entry for the whole import (counts only)

      // 3. Idempotency replay check (PLT-001 AC2)
      const repeatRes = await app.request('/api/admin/players/import/execute', {
        method: 'POST',
        headers: {
          Cookie: setCookie,
          'Content-Type': 'application/json',
          'X-Request-Id': 'req-execute-123',
        },
        body: JSON.stringify({ content: csvContent }),
      });

      expect(repeatRes.status).toBe(201);
      expect(repeatRes.headers.get('X-Idempotent-Replay')).toBe('true');

      process.env.DATABASE_URL = oldDbUrl;
    } finally {
      await cleanup();
    }
  });
});
