import { sql } from 'drizzle-orm';
import { pgTable, text, integer, timestamp, jsonb, check } from 'drizzle-orm/pg-core';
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
  /**
   * SCO-009 item 8 (#1086, owner's answer 2026-12-18): the player whose timeout runs ('A' or 'B'), set on
   * `/timeout/start`, cleared on cancel and on take-back; ignored once `timeout_end` has passed. Null when none runs.
   */
  timeoutPlayer: text('timeout_player', { enum: ['A', 'B'] }),
  lastTapSeq: integer('last_tap_seq').notNull().default(0),
  undoHistory: jsonb('undo_history'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [check('live_match_states_timeout_player_check', sql`${table.timeoutPlayer} in ('A', 'B')`)]);

export type LiveMatchState = typeof liveMatchStates.$inferSelect;
export type NewLiveMatchState = typeof liveMatchStates.$inferInsert;
