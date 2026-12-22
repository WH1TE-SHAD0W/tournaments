import { integer, pgEnum, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { tournaments } from '../tournament/schema.js';

/** SPN-001 item 2: the fixed categories, in the order the public pages show them (SPN-004 item 2). */
export const sponsorCategoryEnum = pgEnum('sponsor_category', ['main', 'catering', 'media', 'other']);

/**
 * SPN-001: a tournament's sponsors, public by design and without player data. The logo itself is in the blob store;
 * `logo_key` is its storage key and is never returned (SPN-003 item 2). The server writes `sort_order` and
 * `created_at` and checks the limits of SPN-002. A deleted tournament takes its rows with it.
 */
export const sponsors = pgTable('sponsors', {
  id: uuid('id').primaryKey().defaultRandom(),
  tournamentId: text('tournament_id').notNull().references(() => tournaments.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  category: sponsorCategoryEnum('category').notNull().default('other'),
  publicText: text('public_text'),
  websiteUrl: text('website_url'),
  logoKey: text('logo_key'),
  logoContentType: text('logo_content_type'),
  cateringItem: text('catering_item'),
  thankYouText: text('thank_you_text'),
  sortOrder: integer('sort_order').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
});

export type Sponsor = typeof sponsors.$inferSelect;
export type SponsorCategory = Sponsor['category'];
