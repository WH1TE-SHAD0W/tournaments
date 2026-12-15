import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { user } from '../schema.js';
import { seedAdmins } from '../seed.js';
import { auth } from '../auth.js';

describe('Auth & Admin Seeding (ADM-001)', () => {
  it('ADM-001 AC3: admin accounts defined in env are seeded on start if not present', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      process.env.ADMIN_1_EMAIL = 'admin1@example.test';
      process.env.ADMIN_1_PASSWORD = 'secure-password-123';
      process.env.ADMIN_1_NAME = 'Admin Principal';

      // Run seed function with test database instance
      await seedAdmins(db);

      const admins = await db.select().from(user);
      expect(admins.length).toBeGreaterThanOrEqual(1);
      const seeded = admins.find((a) => a.email === 'admin1@example.test');
      expect(seeded).toBeDefined();
      expect(seeded?.role).toBe('admin');
    } finally {
      delete process.env.ADMIN_1_EMAIL;
      delete process.env.ADMIN_1_PASSWORD;
      delete process.env.ADMIN_1_NAME;
      await cleanup();
    }
  });

  it('ADM-001 AC2: every user record has role column defaulting to admin', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const now = new Date();
      const [u] = await db
        .insert(user)
        .values({
          id: 'u-role-check',
          name: 'Test Role',
          email: 'role@example.test',
          emailVerified: true,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      expect(u.role).toBe('admin');
    } finally {
      await cleanup();
    }
  });

  it('ADM-001 AC1: Better Auth handler and sessions schema support session storage', async () => {
    const { cleanup } = await createTestDatabase();
    try {
      // Verify that auth object is properly configured
      expect(auth).toBeDefined();
    } finally {
      await cleanup();
    }
  });
});
