import { pgTable, text, timestamp, integer, index } from 'drizzle-orm/pg-core';

/**
 * Idempotency requests table (PLT-001 AC2).
 * Records request ID, route, response status, response body, and creation time
 * so repeating the same request ID returns the first result and changes nothing.
 */
export const idempotencyRequests = pgTable('idempotency_requests', {
  requestId: text('request_id').primaryKey(),
  route: text('route').notNull(),
  status: integer('status').notNull(),
  responseBody: text('response_body').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  createdAtIdx: index('idempotency_created_at_idx').on(table.createdAt),
}));
