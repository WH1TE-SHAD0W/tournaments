import { pgEnum, pgTable, text, integer, timestamp, jsonb } from 'drizzle-orm/pg-core';
import { tournaments } from '../tournament/schema.js';

/** DIV-015 item 10 (#1668): the pool of players a category belongs to. */
export const divisionPoolEnum = pgEnum('division_pool', ['regular', 'sstz']);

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
  // DIV-005 items 5 and 7: whether one group is followed by a bracket; null = automatic. No default, no index. Renamed
  // from the unused `small_division_choice` (migration 0031, #1498).
  oneGroupPlayoff: text('one_group_playoff', { enum: ['on', 'off'] }),
  // Unused since BRK-004 item 4 was retired (#1321, code removed by #1338): it held a straight bracket's seed draw
  // (`{ seed, order }`, ids only). The column stays in the database (no migration after the freeze); nothing reads it.
  bracketDraw: jsonb('bracket_draw'),
  // DIV-012 item 1 (#1317, owner's decision 2026-12-20): the division's phase ("Fáza"), 1, 2, …; no separate table.
  phase: integer('phase').notNull().default(1),
  // DIV-015 item 10 (#1668): the pool the category was created in; it never changes. A player's pool follows from
  // `players.member_state` and is not stored.
  pool: divisionPoolEnum('pool').notNull().default('regular'),
});

export type Division = typeof divisions.$inferSelect;
export type NewDivision = typeof divisions.$inferInsert;
