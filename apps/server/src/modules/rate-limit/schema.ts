import { pgTable, text, integer, timestamp, index } from 'drizzle-orm/pg-core';

/**
 * Rate limit table (PLT-004 AC1).
 * Tracks rate limiting key (e.g. IP address or device identifier),
 * request count, and window start time.
 */
export const rateLimits = pgTable('rate_limits', {
  key: text('key').primaryKey(),
  count: integer('count').notNull().default(1),
  windowStart: timestamp('window_start', { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  windowStartIdx: index('rate_limits_window_start_idx').on(table.windowStart),
}));

export type RateLimit = typeof rateLimits.$inferSelect;
export type NewRateLimit = typeof rateLimits.$inferInsert;
