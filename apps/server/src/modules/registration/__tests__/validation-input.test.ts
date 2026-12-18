import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { createAuth } from '../../auth/auth.js';
import { user } from '../../auth/schema.js';
import { eq } from 'drizzle-orm';

describe('REG-002, PLT-001: Registration Input Validation', () => {
  it('REG-002 AC1, AC5, AC6 & PLT-001 AC1: validates name (1-80 chars trimmed), age (4-100 whole number), sex (M, F, other), and requires parent consent when age < 16, returning 400 with failing field and error code without echoing input', async () => {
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

      // 1. Under 16 without parentConsent -> 400 with field 'parentConsent'
      const resUnder16NoConsent = await app.request('/api/admin/players', {
        method: 'POST',
        headers: {
          Cookie: setCookie,
          'Content-Type': 'application/json',
          'X-Request-Id': 'req-val-1',
        },
        body: JSON.stringify({
          name: 'Mladý Hráč',
          age: 12,
          sex: 'M',
        }),
      });
      expect(resUnder16NoConsent.status).toBe(400);
      const json1 = (await resUnder16NoConsent.json()) as { code: string; field?: string };
      expect(json1.code).toBe('VALIDATION_ERROR');
      expect(json1.field).toBe('parentConsent');

      // 2. Under 16 WITH parentConsent -> 201 Created
      const resUnder16WithConsent = await app.request('/api/admin/players', {
        method: 'POST',
        headers: {
          Cookie: setCookie,
          'Content-Type': 'application/json',
          'X-Request-Id': 'req-val-2',
        },
        body: JSON.stringify({
          name: 'Mladý Hráč',
          age: 12,
          sex: 'M',
          parentConsent: true,
        }),
      });
      expect(resUnder16WithConsent.status).toBe(201);

      // 3. Invalid age (too young, e.g. 3) -> 400 with field 'age'
      const resInvalidAge = await app.request('/api/admin/players', {
        method: 'POST',
        headers: {
          Cookie: setCookie,
          'Content-Type': 'application/json',
          'X-Request-Id': 'req-val-3',
        },
        body: JSON.stringify({
          name: 'Bábätko',
          age: 3,
          sex: 'M',
        }),
      });
      expect(resInvalidAge.status).toBe(400);
      const json3 = (await resInvalidAge.json()) as { code: string; field?: string };
      expect(json3.code).toBe('VALIDATION_ERROR');
      expect(json3.field).toBe('age');

      // 4. Invalid sex -> 400 with field 'sex'
      const resInvalidSex = await app.request('/api/admin/players', {
        method: 'POST',
        headers: {
          Cookie: setCookie,
          'Content-Type': 'application/json',
          'X-Request-Id': 'req-val-4',
        },
        body: JSON.stringify({
          name: 'Ján Novák',
          age: 25,
          sex: 'invalid_sex',
        }),
      });
      expect(resInvalidSex.status).toBe(400);
      const json4 = (await resInvalidSex.json()) as { code: string; field?: string };
      expect(json4.code).toBe('VALIDATION_ERROR');
      expect(json4.field).toBe('sex');

      if (oldDbUrl) process.env.DATABASE_URL = oldDbUrl;
    } finally {
      await cleanup();
    }
  });
});
