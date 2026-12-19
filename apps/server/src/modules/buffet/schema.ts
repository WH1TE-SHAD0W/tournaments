import { pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { tournaments } from '../tournament/schema.js';
import { players } from '../registration/schema.js';

/**
 * BUF-003: one row per player per tournament once the buffet confirmed the player's food; `received_at` is when.
 * No row means not received. It holds no name, sex, age, contact or the buffet server's name (item 4); the
 * server's name is in the audit entry of the confirm (BUF-002 item 4). A deleted player or tournament takes its
 * rows with it (item 3).
 */
export const refreshments = pgTable(
  'refreshments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tournamentId: text('tournament_id').notNull().references(() => tournaments.id, { onDelete: 'cascade' }),
    playerId: uuid('player_id').notNull().references(() => players.id, { onDelete: 'cascade' }),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull(),
  },
  (table) => ({
    tournamentPlayerUnique: unique('refreshments_tournament_player_unique').on(table.tournamentId, table.playerId),
  }),
);

export type Refreshment = typeof refreshments.$inferSelect;
