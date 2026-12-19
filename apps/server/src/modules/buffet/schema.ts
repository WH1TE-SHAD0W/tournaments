import { pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { tournaments } from '../tournament/schema.js';
import { players } from '../registration/schema.js';

/**
 * BUF-003: one row per serving: each buffet confirm adds a row, `received_at` is when (no limit per player, #1252).
 * No row means not received. It holds no name, sex, age, contact or the buffet server's name (item 4); the
 * server's name is in the audit entry of the confirm (BUF-002 item 4). A deleted player or tournament takes its
 * rows with it (item 3).
 */
export const refreshments = pgTable('refreshments', {
  id: uuid('id').primaryKey().defaultRandom(),
  tournamentId: text('tournament_id').notNull().references(() => tournaments.id, { onDelete: 'cascade' }),
  playerId: uuid('player_id').notNull().references(() => players.id, { onDelete: 'cascade' }),
  receivedAt: timestamp('received_at', { withTimezone: true }).notNull(),
});

export type Refreshment = typeof refreshments.$inferSelect;
