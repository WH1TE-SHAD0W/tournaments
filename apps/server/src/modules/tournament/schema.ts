import { pgTable, text, integer, boolean, check } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

/**
 * Tournament table (ADM-002, docs/03-data-and-api.md).
 * Stores single tournament information: name, date, venue, status, settings JSON,
 * registration key hash, referee PIN hash, and PIN version.
 * Enforces single-tournament-at-a-time constraint (ADM-002 AC3) via a singleton boolean constraint.
 */
export const tournaments = pgTable('tournaments', {
  id: text('id').primaryKey().default('current'),
  name: text('name').notNull(),
  date: text('date').notNull(),
  venue: text('venue').notNull(),
  status: text('status', { enum: ['Draft', 'Running', 'Completed'] }).notNull().default('Draft'),
  settings: text('settings').notNull().default('{}'), // Stored JSON configuration for divisions, match formats, tables, tiebreakers, registration settings
  registrationKeyHash: text('registration_key_hash'),
  registrationOpen: boolean('registration_open').notNull().default(false),
  refereePinHash: text('referee_pin_hash').notNull(),
  pinVersion: integer('pin_version').notNull().default(1),
  singletonKey: boolean('singleton_key').notNull().default(true).unique(),
}, (table) => ({
  singletonCheck: check('singleton_tournaments_check', sql`${table.singletonKey} = true`),
}));

export type Tournament = typeof tournaments.$inferSelect;
export type NewTournament = typeof tournaments.$inferInsert;
