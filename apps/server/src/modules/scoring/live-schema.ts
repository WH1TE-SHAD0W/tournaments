import { pgTable, text, integer, timestamp, jsonb } from 'drizzle-orm/pg-core';
import { matches } from './schema.js';

/**
 * LiveMatchState table (LIV-001, docs/03-data-and-api.md, docs/adr/0006-postgres-is-the-source-of-truth-for-live-play.md).
 * One row per match in play, overwritten on every tap and removed when the match finishes.
 */
export const liveMatchStates = pgTable('live_match_states', {
  matchId: text('match_id').primaryKey().references(() => matches.id, { onDelete: 'cascade' }),
  currentSet: integer('current_set').notNull().default(1),
  pointsA: integer('points_a').notNull().default(0),
  pointsB: integer('points_b').notNull().default(0),
  firstServer: text('first_server', { enum: ['A', 'B'] }).notNull().default('A'),
  timeoutEnd: timestamp('timeout_end', { withTimezone: true }),
  lastTapSeq: integer('last_tap_seq').notNull().default(0),
  undoHistory: jsonb('undo_history'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export type LiveMatchState = typeof liveMatchStates.$inferSelect;
export type NewLiveMatchState = typeof liveMatchStates.$inferInsert;
