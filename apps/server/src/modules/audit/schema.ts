import { pgTable, uuid, varchar, timestamp, jsonb, index } from 'drizzle-orm/pg-core';

export const auditEntries = pgTable('audit_entries', {
  id: uuid('id').primaryKey().defaultRandom(),
  who: varchar('who', { length: 255 }).notNull(), // admin email, or "referee: <name>" with device id or similar, per ADM-005
  what: varchar('what', { length: 100 }).notNull(), // action kind (e.g. "admin.action", "score_change", "takeover", "undo", "queue_change")
  before: jsonb('before'),
  after: jsonb('after'),
  matchId: uuid('match_id'), // optional reference to a match if applicable
  playerId: uuid('player_id'), // optional reference to a player if applicable
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  createdAtIdx: index('audit_entries_created_at_idx').on(table.createdAt.desc()),
  matchIdIdx: index('audit_entries_match_id_idx').on(table.matchId),
  playerIdIdx: index('audit_entries_player_id_idx').on(table.playerId),
  whatIdx: index('audit_entries_what_idx').on(table.what),
}));

export type AuditEntry = typeof auditEntries.$inferSelect;
export type NewAuditEntry = typeof auditEntries.$inferInsert;
