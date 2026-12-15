import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../lib/test-db.js';
import { rateLimits } from '../../modules/rate-limit/schema.js';
import { eq, sql } from 'drizzle-orm';

describe('PLT-004 Rate limits', () => {
  it('PLT-004 AC1: should insert and increment rate limit keys with count and window start', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const key = 'ip:192.168.1.50';

      // 1. Insert initial rate limit record
      await db.insert(rateLimits).values({
        key,
        count: 1,
      }).onConflictDoUpdate({
        target: rateLimits.key,
        set: {
          count: sql`${rateLimits.count} + 1`,
        },
      });

      let record = await db.select().from(rateLimits).where(eq(rateLimits.key, key));
      expect(record).toHaveLength(1);
      expect(record[0].count).toBe(1);
      expect(record[0].windowStart).toBeDefined();

      // 2. Increment rate limit record (simulate subsequent request in window)
      await db.insert(rateLimits).values({
        key,
        count: 1,
      }).onConflictDoUpdate({
        target: rateLimits.key,
        set: {
          count: sql`${rateLimits.count} + 1`,
        },
      });

      record = await db.select().from(rateLimits).where(eq(rateLimits.key, key));
      expect(record).toHaveLength(1);
      expect(record[0].count).toBe(2);
    } finally {
      await cleanup();
    }
  });

  it('PLT-004 AC1: should support window reset and lookup', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const key = 'device:referee-xyz';
      const pastWindow = new Date(Date.now() - 15 * 60 * 1000);

      // Insert with expired window start
      await db.insert(rateLimits).values({
        key,
        count: 5,
        windowStart: pastWindow,
      });

      let record = await db.select().from(rateLimits).where(eq(rateLimits.key, key));
      expect(record[0].count).toBe(5);
      expect(new Date(record[0].windowStart).getTime()).toBeLessThan(Date.now());

      // Simulate window reset (upsert with new windowStart and reset count)
      await db.insert(rateLimits).values({
        key,
        count: 1,
        windowStart: new Date(),
      }).onConflictDoUpdate({
        target: rateLimits.key,
        set: {
          count: 1,
          windowStart: sql`now()`,
        },
      });

      record = await db.select().from(rateLimits).where(eq(rateLimits.key, key));
      expect(record[0].count).toBe(1);
      expect(new Date(record[0].windowStart).getTime()).toBeGreaterThanOrEqual(pastWindow.getTime());
    } finally {
      await cleanup();
    }
  });
});
