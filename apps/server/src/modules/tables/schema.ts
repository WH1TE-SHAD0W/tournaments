import { pgTable, text, integer } from 'drizzle-orm/pg-core';
import { tournaments } from '../tournament/schema.js';

/**
 * Table table (TAB-001, docs/03-data-and-api.md).
 * Stores tournament tables: reference to tournament, label (name or number),
 * status (`free`, `in_play`, `out_of_service`), and event sequence number.
 */
export const tables = pgTable('tables', {
  id: text('id').primaryKey(),
  tournamentId: text('tournament_id').notNull().references(() => tournaments.id, { onDelete: 'cascade' }),
  label: text('label').notNull(),
  status: text('status', { enum: ['free', 'in_play', 'out_of_service'] }).notNull().default('free'),
  eventSeq: integer('event_seq').notNull().default(0),
});

export type Table = typeof tables.$inferSelect;
export type NewTable = typeof tables.$inferInsert;
