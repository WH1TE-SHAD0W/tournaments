import { pgTable, text, integer, timestamp } from 'drizzle-orm/pg-core';
import { tournaments } from '../tournament/schema.js';

/**
 * Division table (DIV-001, DIV-004, docs/03-data-and-api.md).
 * Stores division information: tournament reference, name, age range (min/max age), sex rule,
 * group size or count, qualifiers, bracket mode, tie decider, best-of overrides, stage, start time.
 */
export const divisions = pgTable('divisions', {
  id: text('id').primaryKey(),
  tournamentId: text('tournament_id').notNull().references(() => tournaments.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  minAge: integer('min_age').notNull().default(0),
  maxAge: integer('max_age').notNull().default(120),
  sexRule: text('sex_rule', { enum: ['any', 'male', 'female'] }).notNull().default('any'),
  groupSize: integer('group_size').notNull().default(4),
  groupCount: integer('group_count'),
  qualifiersCount: integer('qualifiers_count').notNull().default(2),
  bracketMode: text('bracket_mode', { enum: ['single_elimination', 'double_elimination'] }).notNull().default('single_elimination'),
  tieDecider: text('tie_decider', { enum: ['head_to_head', 'sets_diff', 'points_diff'] }).notNull().default('head_to_head'),
  bestOfOverrides: text('best_of_overrides').notNull().default('{}'), // Stored JSON configuration for stage/round best-of overrides
  stage: text('stage', { enum: ['pool', 'started', 'group_stage', 'playoffs', 'completed'] }).notNull().default('pool'),
  startTime: timestamp('start_time', { withTimezone: true }),
});

export type Division = typeof divisions.$inferSelect;
export type NewDivision = typeof divisions.$inferInsert;
