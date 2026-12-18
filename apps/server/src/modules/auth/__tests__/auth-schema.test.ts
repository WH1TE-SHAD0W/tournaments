import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { user, session, account, verification } from '../schema.js';

describe('Auth Schema (ADM-001)', () => {
  it('ADM-001 AC1: user, session, account, verification tables exist and support foreign keys', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const now = new Date();
      // Insert user
      const [insertedUser] = await db
        .insert(user)
        .values({
          id: 'user-1',
          name: 'Ján Novák',
          email: 'jan.novak@example.test',
          emailVerified: true,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      expect(insertedUser).toBeDefined();
      expect(insertedUser.id).toBe('user-1');

      // Insert session referencing user
      const [insertedSession] = await db
        .insert(session)
        .values({
          id: 'session-1',
          token: 'token-abc',
          userId: 'user-1',
          expiresAt: new Date(now.getTime() + 3600000),
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      expect(insertedSession.userId).toBe('user-1');

      // Insert account referencing user
      const [insertedAccount] = await db
        .insert(account)
        .values({
          id: 'account-1',
          accountId: 'account-id-1',
          providerId: 'credential',
          userId: 'user-1',
          password: 'hashed-password',
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      expect(insertedAccount.userId).toBe('user-1');

      // Insert verification
      const [insertedVerification] = await db
        .insert(verification)
        .values({
          id: 'ver-1',
          identifier: 'jan.novak@example.test',
          value: 'secret-code',
          expiresAt: new Date(now.getTime() + 3600000),
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      expect(insertedVerification.identifier).toBe('jan.novak@example.test');
    } finally {
      await cleanup();
    }
  });

  it("ADM-001 AC2: user table has role column defaulting to 'organiser' (non-null; ADM-010 since #1024)", async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const now = new Date();
      const [insertedUser] = await db
        .insert(user)
        .values({
          id: 'user-role-test',
          name: 'Admin Test',
          email: 'admin.test@example.test',
          emailVerified: true,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      expect(insertedUser.role).toBe('organiser');
      expect(insertedUser.approvalStatus).toBe('pending');

      // Test explicit override if needed or verify non-null constraint
      const [customUser] = await db
        .insert(user)
        .values({
          id: 'user-role-custom',
          name: 'Custom Admin',
          email: 'custom.admin@example.test',
          emailVerified: true,
          role: 'platform_admin',
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      expect(customUser.role).toBe('platform_admin');
    } finally {
      await cleanup();
    }
  });
});
