import { pgTable, text, integer, timestamp, uuid, boolean } from 'drizzle-orm/pg-core';
import { divisions } from '../divisions/schema.js';
import { groups } from '../divisions/group-schema.js';
import { players } from '../registration/schema.js';
import { tables } from '../tables/schema.js';

export const matches = pgTable('matches', {
  id: text('id').primaryKey(),
  divisionId: text('division_id').notNull().references(() => divisions.id, { onDelete: 'cascade' }),
  groupId: text('group_id').references(() => groups.id, { onDelete: 'set null' }),
  stage: text('stage', { enum: ['group', 'playoff', 'decider'] }).notNull().default('group'),
  round: integer('round').notNull(),
  playerAId: uuid('player_a_id').references(() => players.id, { onDelete: 'set null' }),
  playerBId: uuid('player_b_id').references(() => players.id, { onDelete: 'set null' }),
  tableId: text('table_id').references(() => tables.id, { onDelete: 'set null' }),
  queuePosition: integer('queue_position'),
  refereeName: text('referee_name'),
  /**
   * SCO-015 AC4: which player stood on the referee's left when the match started ('A' or 'B'); null until it starts,
   * and read as 'A' for a match started before the column existed (AC7). The side of the set in play is computed from
   * it and the set number (`playerOnLeft` in @tournaments/rules), never stored.
   */
  startLeft: text('start_left', { enum: ['A', 'B'] }),
  /** SCO-009 item 4: whether player A / B has used their one timeout of the match (a cancelled one counts as used). */
  timeoutUsedA: boolean('timeout_used_a').notNull().default(false),
  timeoutUsedB: boolean('timeout_used_b').notNull().default(false),
  /** SCO-016 items 1, 5: the one yellow and one red card per player per match; a red card ended the match (RUL-014 item 4). */
  yellowCardA: boolean('yellow_card_a').notNull().default(false),
  yellowCardB: boolean('yellow_card_b').notNull().default(false),
  redCardA: boolean('red_card_a').notNull().default(false),
  redCardB: boolean('red_card_b').notNull().default(false),
  status: text('status', { enum: ['scheduled', 'called', 'in_play', 'completed', 'walkover', 'retired', 'cancelled'] }).notNull().default('scheduled'),
  bestOf: integer('best_of').notNull().default(3),
  nextMatchId: text('next_match_id'),
  nextMatchSlot: text('next_match_slot', { enum: ['A', 'B'] }),
  loserNextMatchId: text('loser_next_match_id'),
  loserNextMatchSlot: text('loser_next_match_slot', { enum: ['A', 'B'] }),
  winnerId: uuid('winner_id').references(() => players.id, { onDelete: 'set null' }),
  lockDeviceId: text('lock_device_id'),
  lockExpiry: timestamp('lock_expiry', { withTimezone: true }),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export type Match = typeof matches.$inferSelect;
export type NewMatch = typeof matches.$inferInsert;

export const games = pgTable('games', {
  id: text('id').primaryKey(),
  matchId: text('match_id').notNull().references(() => matches.id, { onDelete: 'cascade' }),
  index: integer('index').notNull(),
  pointsA: integer('points_a').notNull().default(0),
  pointsB: integer('points_b').notNull().default(0),
  startedAt: timestamp('started_at', { withTimezone: true }),
  endedAt: timestamp('ended_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export type Game = typeof games.$inferSelect;
export type NewGame = typeof games.$inferInsert;

/**
 * Issue flags a referee raises to the admin (SCO-010 item 3): kind, the referee's typed name, the
 * table and match (set null if either is deleted), when raised and when resolved (null = open).
 * No free-text note.
 */
export const issueFlags = pgTable('issue_flags', {
  id: uuid('id').primaryKey().defaultRandom(),
  kind: text('kind', { enum: ['injury', 'dispute', 'table_problem'] }).notNull(),
  refereeName: text('referee_name').notNull(),
  tableId: text('table_id').references(() => tables.id, { onDelete: 'set null' }),
  matchId: text('match_id').references(() => matches.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
});

export type IssueFlag = typeof issueFlags.$inferSelect;
export type NewIssueFlag = typeof issueFlags.$inferInsert;
