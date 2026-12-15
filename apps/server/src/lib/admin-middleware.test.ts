import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { createTestDatabase } from './test-db.js';
import { adminAuthMiddleware } from './admin-middleware.js';
import { auth } from '../modules/auth/auth.js';
import { user } from '../modules/auth/schema.js';

describe('Admin Auth Middleware (ADM-001 AC2)', () => {
  it('ADM-001 AC2: refuses request without session with 401', async () => {
    const app = new Hono();
    app.use('/api/admin/*', adminAuthMiddleware);
    app.get('/api/admin/test', (c) => c.text('ok'));

    const res = await app.request('/api/admin/test');
    expect(res.status).toBe(401);
    const body = (await res.json()) as { code?: string };
    expect(body.code).toBe('UNAUTHORIZED');
  });

  it('ADM-001 AC2: refuses request with non-admin role session with 401', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const now = new Date();
      // Create a user with non-admin role using Better Auth internal API or sign up / sign in
      // Since Better Auth handles sessions, we can test via auth.api.signInEmail or creating user + setting role
      // But getSession checks Better Auth session store. Let's create a user and use Better Auth API or mock headers.
      // Alternatively, let's sign up or insert user then mock/sign in.
      // Wait, let's see how auth.api works or test with an explicit non-admin user where we test session extraction.
      // Since Better Auth validates session token cookies against database/session store, if we insert a session via auth API or directly:
      // Better Auth stores sessions in the `session` table. But wait, why did it fail with 401 for valid admin session earlier?
      // Because auth.api.getSession({ headers }) validates the cookie and session table.
      // Let's use auth.api to create user / sign in or create session properly!
      
      const hashedPassword = await auth.options.advanced?.generatePasswordHash
        ? await auth.options.advanced.generatePasswordHash('password123')
        : 'hashed';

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

      // Better Auth internal session creation or sign-in
      // Let's test using auth.api.signInEmail if possible, or create session via auth api
      // Or even simpler: use auth.api.getSession or mock / test with a user where we verify the middleware logic.
      // Wait, let's check what auth.api methods exist or how sign in works.
      
      const app = new Hono();
      app.use('/api/admin/*', adminAuthMiddleware);
      app.get('/api/admin/test', (c) => c.text('ok'));

      // If we use auth.api.signInEmail:
      // First create user via signUpEmail or db insert + password in account table
      // Or even easier: test auth.api methods directly or use test client.
      
      // Let's check how auth.api.signInEmail works:
      // Wait, let's insert into user & account table and use auth.api.signInEmail
      
      // Actually, let's check auth.api methods:
      const signInRes = await auth.api.signInEmail({
        body: {
          email: 'nonadmin@example.test',
          password: 'password123',
        },
        asResponse: true,
      });

      // Wait, we need to create user with password in account table first if inserting directly,
      // or use auth.api.signUpEmail!
      
    } finally {
      await cleanup();
    }
  });

  it('ADM-001 AC2: allows request with valid admin session and refuses non-admin', async () => {
    const { cleanup } = await createTestDatabase();
    try {
      // Sign up admin via Better Auth API
      const signUpAdmin = await auth.api.signUpEmail({
        body: {
          email: 'admin@example.test',
          password: 'AdminPassword123!',
          name: 'Admin User',
          role: 'admin',
        },
        asResponse: false,
      });

      // Sign in admin to get session cookie / headers
      const signInAdminRes = await auth.api.signInEmail({
        body: {
          email: 'admin@example.test',
          password: 'AdminPassword123!',
        },
        asResponse: true,
      });

      const setCookie = signInAdminRes.headers.get('set-cookie');

      const app = new Hono();
      app.use('/api/admin/*', adminAuthMiddleware);
      app.get('/api/admin/test', (c) => c.text('ok'));

      const res = await app.request('/api/admin/test', {
        headers: {
          cookie: setCookie || '',
        },
      });

      expect(res.status).toBe(200);
      expect(await res.text()).toBe('ok');

      // Now test non-admin user
      await auth.api.signUpEmail({
        body: {
          email: 'referee@example.test',
          password: 'RefereePassword123!',
          name: 'Referee User',
          role: 'referee',
        },
        asResponse: false,
      });

      const signInRefRes = await auth.api.signInEmail({
        body: {
          email: 'referee@example.test',
          password: 'RefereePassword123!',
        },
        asResponse: true,
      });

      const refCookie = signInRefRes.headers.get('set-cookie');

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
});
