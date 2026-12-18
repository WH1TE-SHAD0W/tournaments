import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { createTestDatabase } from './test-db.js';
import { createAdminAuthMiddleware } from './admin-middleware.js';
import { createAuth } from '../modules/auth/auth.js';
import { user } from '../modules/auth/schema.js';
import { eq } from 'drizzle-orm';

describe('Admin Auth Middleware (ADM-001 AC2)', () => {
  it('ADM-001 AC2: refuses request without session with 401', async () => {
    const app = new Hono();
    app.use('/api/admin/*', createAdminAuthMiddleware());
    app.get('/api/admin/test', (c) => c.text('ok'));

    const res = await app.request('/api/admin/test');
    expect(res.status).toBe(401);
    const body = (await res.json()) as { code?: string };
    expect(body.code).toBe('UNAUTHORIZED');
  });

  it('ADM-001 AC2: refuses request with non-admin role session with 401', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const testAuth = createAuth(db);
      const testMiddleware = createAdminAuthMiddleware(testAuth);

      await testAuth.api.signUpEmail({
        body: {
          email: 'nonadmin@example.test',
          password: 'Password123!',
          name: 'Non Admin',
        },
        asResponse: false,
      });

      await db
        .update(user)
        .set({ role: 'organiser', emailVerified: true })
        .where(eq(user.email, 'nonadmin@example.test'));

      const signInRefRes = await testAuth.api.signInEmail({
        body: {
          email: 'nonadmin@example.test',
          password: 'Password123!',
        },
        asResponse: true,
      });

      const refCookie = signInRefRes.headers.get('set-cookie');

      const app = new Hono();
      app.use('/api/admin/*', testMiddleware);
      app.get('/api/admin/test', (c) => c.text('ok'));

      const resRef = await app.request('/api/admin/test', {
        headers: {
          cookie: refCookie || '',
        },
      });

      expect(resRef.status).toBe(401);
      const body = (await resRef.json()) as { code?: string };
      expect(body.code).toBe('UNAUTHORIZED');
    } finally {
      await cleanup();
    }
  });

  it('ADM-001 AC2: allows request with valid admin session and refuses non-admin', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const testAuth = createAuth(db);
      const testMiddleware = createAdminAuthMiddleware(testAuth);

      await testAuth.api.signUpEmail({
        body: {
          email: 'admin@example.test',
          password: 'AdminPassword123!',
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
          password: 'AdminPassword123!',
        },
        asResponse: true,
      });

      const setCookie = signInAdminRes.headers.get('set-cookie');

      const app = new Hono();
      app.use('/api/admin/*', testMiddleware);
      app.get('/api/admin/test', (c) => c.text('ok'));

      const res = await app.request('/api/admin/test', {
        headers: {
          cookie: setCookie || '',
        },
      });

      expect(res.status).toBe(200);
      expect(await res.text()).toBe('ok');
    } finally {
      await cleanup();
    }
  });
});
