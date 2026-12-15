import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { createTestDatabase } from '../../lib/test-db.js';
import { adminAuthMiddleware } from '../../lib/admin-middleware.js';
import { user, session } from '../../modules/auth/schema.js';

describe('Admin Auth Middleware (ADM-001 AC2)', () => {
  it('ADM-001 AC2: refuses request without session with 401', async () => {
    const app = new Hono();
    app.use('/api/admin/*', adminAuthMiddleware);
    app.get('/api/admin/test', (c) => c.text('ok'));

    const res = await app.request('/api/admin/test');
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error).toBeDefined();
  });

  it('ADM-001 AC2: refuses request with non-admin role session with 401', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const now = new Date();
      // Insert a non-admin user (if role could be modified or test via direct db injection)
      // Since default role is 'admin', let's update role to 'referee' or test session with non-admin
      const [u] = await db
        .insert(user)
        .values({
          id: 'u-non-admin',
        name: 'Non Admin',
        email: 'nonadmin@example.test',
        emailVerified: true,
        role: 'referee',
        createdAt: now,
        updatedAt: now,
      })
      .returning();

      const [s] = await db
        .insert(session)
        .values({
          id: 'sess-non-admin',
          userId: u.id,
          token: 'token-non-admin',
          expiresAt: new Date(Date.now() + 3600000),
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      const app = new Hono();
      app.use('/api/admin/*', adminAuthMiddleware);
      app.get('/api/admin/test', (c) => c.text('ok'));

      const res = await app.request('/api/admin/test', {
        headers: {
          cookie: `better-auth.session_token=${s.token}`,
        },
      });

      expect(res.status).toBe(401);
    } finally {
      await cleanup();
    }
  });

  it('ADM-001 AC2: allows request with valid admin session', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const now = new Date();
      const [u] = await db
        .insert(user)
        .values({
          id: 'u-admin',
          name: 'Admin User',
          email: 'admin@example.test',
          emailVerified: true,
          role: 'admin',
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      const [s] = await db
        .insert(session)
        .values({
          id: 'sess-admin',
          userId: u.id,
          token: 'token-admin',
          expiresAt: new Date(Date.now() + 3600000),
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      const app = new Hono();
      app.use('/api/admin/*', adminAuthMiddleware);
      app.get('/api/admin/test', (c) => c.text('ok'));

      const res = await app.request('/api/admin/test', {
        headers: {
          cookie: `better-auth.session_token=${s.token}`,
        },
      });

      expect(res.status).toBe(200);
      expect(await res.text()).toBe('ok');
    } finally {
      await cleanup();
    }
  });
});
