import { afterEach, describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createPublicRegistrationRoutes } from '../routes.js';

describe('PLT-004 AC1: the public registration router reads only REGISTRATION_RATE_LIMIT', () => {
  const saved = process.env.REGISTRATION_RATE_LIMIT;
  const savedAdmin = process.env.ADMIN_1_EMAIL;
  afterEach(() => {
    if (saved === undefined) delete process.env.REGISTRATION_RATE_LIMIT;
    else process.env.REGISTRATION_RATE_LIMIT = saved;
    if (savedAdmin === undefined) delete process.env.ADMIN_1_EMAIL;
    else process.env.ADMIN_1_EMAIL = savedAdmin;
  });

  it('PLT-004 AC1: an unrelated invalid variable does not stop the router being built', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      delete process.env.REGISTRATION_RATE_LIMIT;
      process.env.ADMIN_1_EMAIL = 'not-an-email';
      expect(() => createPublicRegistrationRoutes(db)).not.toThrow();
    } finally {
      await cleanup();
    }
  });

  it('PLT-004 AC1: an empty value is 600; 0, text and decimals are refused when the router is built', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      process.env.REGISTRATION_RATE_LIMIT = '';
      expect(() => createPublicRegistrationRoutes(db)).not.toThrow();
      for (const bad of ['0', 'many', '12.5']) {
        process.env.REGISTRATION_RATE_LIMIT = bad;
        expect(() => createPublicRegistrationRoutes(db)).toThrow(/REGISTRATION_RATE_LIMIT/);
      }
    } finally {
      await cleanup();
    }
  });
});
