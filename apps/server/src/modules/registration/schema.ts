import { sql } from 'drizzle-orm';
import { pgTable, text, integer, boolean, timestamp, pgEnum, uuid, check, index } from 'drizzle-orm/pg-core';
import { tournaments } from '../tournament/schema.js';

export const playerStatusEnum = pgEnum('player_status', ['active', 'withdrawn', 'waitlist', 'pending']);
export const playerSourceEnum = pgEnum('player_source', ['qr', 'admin']);

export const players = pgTable('players', {
  id: uuid('id').primaryKey().defaultRandom(),
  // ADM-011 item 7: every player belongs to one tournament, even in the pool without a division.
  tournamentId: text('tournament_id').notNull().references(() => tournaments.id, { onDelete: 'restrict' }),
  name: text('name').notNull(), // ICU sk collation applied at database migration level or collation property if supported
  // REG-008 item 4: public pages show the nickname instead of the name when `show_name` is false (item 5).
  showName: boolean('show_name').notNull().default(true),
  nickname: text('nickname'),
  age: integer('age'), // nullable: removed after the event (PRV-003)
  sex: text('sex'), // 'M', 'F', etc. as per spec
  phone: text('phone'),
  email: text('email'),
  status: playerStatusEnum('status').notNull().default('active'),
  source: playerSourceEnum('source').notNull().default('qr'),
  divisionId: text('division_id'), // divisions.id is text (e.g. `current-women`); null in the pool until assigned
  divisionManual: boolean('division_manual').notNull().default(false),
  personalTokenHash: text('personal_token_hash').notNull(),
  // REG-007 item 13, PRV-005 item 1 (#1643): the token once more, encrypted (lib/secret-copy.ts), so the admin can show the
  // link again; it opens only beside `personal_token_hash`. Null: no copy (an older link, or a deleted player). In no answer.
  personalTokenEncrypted: text('personal_token_encrypted'),
  isDuplicate: boolean('is_duplicate').notNull().default(false),
  // DIV-012 item 1 (#1317, owner's decision 2026-12-20): the player's phase ("Fáza"), 1, 2, …; no separate table.
  phase: integer('phase').notNull().default(1),
  // ADM-018 (#1323): a club player, marked by the admin only; ranked in the group but never advances. Admin-only:
  // public routes expose only the derived "mimo postupu" (ineligible) mark (PRV-001 item 5).
  clubPlayer: boolean('club_player').notNull().default(false),
  // ADM-021 (#1477): when the organiser ticked the player as present; null means not present. Organiser's console only:
  // no public, personal-link, referee or buffet answer carries it (PRV-001 item 7).
  arrivedAt: timestamp('arrived_at', { withTimezone: true }),
  finalPlacing: integer('final_placing'), // nullable: 1 to 4 once the division is final (BRK-004)
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  tournamentIdIdx: index('players_tournament_id_idx').on(table.tournamentId),
  finalPlacingRange: check('players_final_placing_range', sql`${table.finalPlacing} IS NULL OR ${table.finalPlacing} BETWEEN 1 AND 4`),
  nicknameLength: check('players_nickname_length', sql`char_length(${table.nickname}) <= 30`),
  hiddenNameHasNickname: check('players_hidden_name_has_nickname', sql`${table.showName} OR ${table.nickname} IS NOT NULL`),
}));

/**
 * Stored in `players.personal_token_hash` of an anonymised record. It has no hash shape (a hash is 64 hex
 * characters), so no personal link can ever match it, and it marks the record as deleted: a second
 * delete answers 404.
 */
export const DELETED_TOKEN_HASH = 'deleted';

export type Player = typeof players.$inferSelect;
export type NewPlayer = typeof players.$inferInsert;
