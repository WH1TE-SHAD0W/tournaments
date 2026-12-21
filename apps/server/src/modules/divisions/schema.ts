import { pgTable, text, integer, timestamp, jsonb } from 'drizzle-orm/pg-core';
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
  qualifiersMode: text('qualifiers_mode', { enum: ['per_group', 'total'] }).notNull().default('per_group'),
  bracketMode: text('bracket_mode', { enum: ['byes', 'play_in'] }).notNull().default('byes'),
  tieDecider: text('tie_decider', { enum: ['head_to_head', 'sets_diff', 'points_diff'] }).notNull().default('head_to_head'),
  tieDraw: jsonb('tie_draw'), // nullable: the tie draw's seed and the chosen player ids (ids only, no names); shape validated where it is read
  bestOfOverrides: text('best_of_overrides').notNull().default('{}'), // Stored JSON configuration for stage/round best-of overrides
  stage: text('stage', { enum: ['pool', 'started', 'group_stage', 'playoffs', 'completed'] }).notNull().default('pool'),
  startTime: timestamp('start_time', { withTimezone: true }),
  // DIV-005 item 3: the admin's choice for a division under 6 players (null = not chosen yet). No default, no index.
  // Since #1321 only `one_group` is accepted; a stored legacy `straight_to_bracket` is ignored and cleared at the start.
  smallDivisionChoice: text('small_division_choice', { enum: ['one_group', 'straight_to_bracket'] }),
  // Unused since BRK-004 item 4 was retired (#1321, code removed by #1338): it held a straight bracket's seed draw
  // (`{ seed, order }`, ids only). The column stays in the database (no migration after the freeze); nothing reads it.
  bracketDraw: jsonb('bracket_draw'),
  // DIV-012 item 1 (#1317, owner's decision 2026-12-20): the division's phase ("Fáza"), 1, 2, …; no separate table.
  phase: integer('phase').notNull().default(1),
});

export type Division = typeof divisions.$inferSelect;
export type NewDivision = typeof divisions.$inferInsert;
