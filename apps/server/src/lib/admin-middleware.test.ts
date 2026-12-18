import { randomUUID } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { eq } from 'drizzle-orm';
import { createTestDatabase } from './test-db.js';
import { createConsoleSessionMiddleware, requirePlatformAdmin, type ConsoleEnv } from './admin-middleware.js';
import { createAuth } from '../modules/auth/auth.js';
import { user } from '../modules/auth/schema.js';

/** A fresh password per run: no fixed secret in the repository. */
const testPassword = () => `pw-${randomUUID()}`;

describe('Console session middleware (ADM-001 item 2, ADM-010 item 3)', () => {
  it('ADM-001 AC2: refuses a request without a session with 401', async () => {
    const app = new Hono<ConsoleEnv>();
    app.use('/api/admin/*', createConsoleSessionMiddleware());
    app.get('/api/admin/test', (c) => c.text('ok'));

    const res = await app.request('/api/admin/test');
    expect(res.status).toBe(401);
    expect(((await res.json()) as { code?: string }).code).toBe('UNAUTHORIZED');
  });

  it('ADM-001 AC2: any signed-in role passes the session check; platform-admin routes refuse an organiser', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const auth = createAuth(db);
      const cookies: Record<string, string> = {};
      for (const [label, role] of [['organiser', 'organiser'], ['admin', 'platform_admin']] as const) {
        const email = `${label}.${randomUUID()}@example.test`;
        const password = testPassword();
        await auth.api.signUpEmail({ body: { email, password, name: 'Ján Novák' } });
        await db.update(user).set({ role, emailVerified: true, approvalStatus: 'approved' }).where(eq(user.email, email));
        const res = await auth.api.signInEmail({ body: { email, password }, asResponse: true });
        cookies[label] = res.headers.get('set-cookie') ?? '';
      }

      const app = new Hono<ConsoleEnv>()
        .use('*', createConsoleSessionMiddleware(auth))
        .get('/whoami', (c) => c.json({ role: c.get('user').role }))
        .get('/accounts', requirePlatformAdmin(403), (c) => c.text('ok'))
        .get('/legacy', requirePlatformAdmin(401), (c) => c.text('ok'));

      const organiser = { headers: { cookie: cookies.organiser } };
      const admin = { headers: { cookie: cookies.admin } };
      expect(await (await app.request('/whoami', organiser)).json()).toEqual({ role: 'organiser' });
      expect((await app.request('/accounts', organiser)).status).toBe(403);
      expect((await app.request('/legacy', organiser)).status).toBe(401);
      expect((await app.request('/accounts', admin)).status).toBe(200);
      expect((await app.request('/legacy', admin)).status).toBe(200);
    } finally {
      await cleanup();
    }
  });
});
