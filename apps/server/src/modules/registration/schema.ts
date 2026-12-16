import { pgTable, text, integer, boolean, timestamp, pgEnum, uuid } from 'drizzle-orm/pg-core';

export const playerStatusEnum = pgEnum('player_status', ['active', 'withdrawn', 'waitlist', 'pending']);
export const playerSourceEnum = pgEnum('player_source', ['qr', 'admin']);

export const players = pgTable('players', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(), // ICU sk collation applied at database migration level or collation property if supported
  age: integer('age').notNull(),
  sex: text('sex').notNull(), // 'M', 'F', etc. as per spec
  phone: text('phone'),
  email: text('email'),
  status: playerStatusEnum('status').notNull().default('active'),
  source: playerSourceEnum('source').notNull().default('qr'),
  divisionId: text('division_id'), // divisions.id is text (e.g. `current-women`); null in the pool until assigned
  divisionManual: boolean('division_manual').notNull().default(false),
  personalTokenHash: text('personal_token_hash').notNull(),
  isDuplicate: boolean('is_duplicate').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export type Player = typeof players.$inferSelect;
export type NewPlayer = typeof players.$inferInsert;
