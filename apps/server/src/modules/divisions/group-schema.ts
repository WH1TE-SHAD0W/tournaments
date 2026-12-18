import { pgTable, text, integer, boolean, timestamp, uuid } from 'drizzle-orm/pg-core';
import { divisions } from './schema.js';
import { players } from '../registration/schema.js';
import { tables } from '../tables/schema.js';

/**
 * Group table (DIV-005, DIV-006, docs/03-data-and-api.md).
 * Represents a group within a division, with name, pinned status, and locked status.
 * `tableId` is the table the whole group plays on (TAB-007 item 7, RUL-012 item 1): empty until the
 * division starts; cleared when the table is deleted, and the group is then assigned again.
 */
export const groups = pgTable('groups', {
  id: text('id').primaryKey(),
  divisionId: text('division_id').notNull().references(() => divisions.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  pinned: boolean('pinned').notNull().default(false),
  locked: boolean('locked').notNull().default(false),
  tableId: text('table_id').references(() => tables.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export type Group = typeof groups.$inferSelect;
export type NewGroup = typeof groups.$inferInsert;

/**
 * Group Membership table (DIV-005, DIV-006, docs/03-data-and-api.md).
 * Links players to groups, tracking position, pinned status, and pre-assigned status.
 * Note: Per comment 1 (#48, no seeds), membership table has NO `seed` column; keeps `pinned` and `pre-assigned`.
 */
export const groupMemberships = pgTable('group_memberships', {
  id: text('id').primaryKey(),
  groupId: text('group_id').notNull().references(() => groups.id, { onDelete: 'cascade' }),
  playerId: uuid('player_id').notNull().references(() => players.id, { onDelete: 'cascade' }),
  position: integer('position').notNull(),
  pinned: boolean('pinned').notNull().default(false),
  preAssigned: boolean('pre_assigned').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export type GroupMembership = typeof groupMemberships.$inferSelect;
export type NewGroupMembership = typeof groupMemberships.$inferInsert;
