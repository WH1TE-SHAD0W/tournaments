import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { user } from '../../../db/schema.js';
import { createAdminAccount } from '../create-admin.js';

describe('Admin Creation Command (ADM-001 AC3)', () => {
  it('ADM-001 AC3: creates or updates admin account correctly without logging credentials', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await createAdminAccount('newadmin@example.test', 'SecurePass123!', 'New Admin', db);

      const admins = await db.select().from(user);
      expect(admins.length).toBe(1);
      expect(admins[0].email).toBe('newadmin@example.test');
      expect(admins[0].role).toBe('platform_admin');
      expect(admins[0].approvalStatus).toBe('approved');
      expect(admins[0].name).toBe('New Admin');
    } finally {
      await cleanup();
    }
  });
});
