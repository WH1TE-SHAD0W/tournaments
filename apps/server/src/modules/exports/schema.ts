import { jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { tournaments } from '../tournament/schema.js';
import type { DiplomaTemplatePlaces } from './diploma-templates/places.js';

/**
 * ADM-017 items 1 and 5: one diploma template per tournament (the owner's answer on #1122, option a). `places`
 * holds the three places together, keyed `"1"` to `"3"`: each file's storage key, sha256 and content type, and the
 * slot box in millimetres, colour and font size Gemini found (ADM-015 item 3). The server validates it with
 * `diplomaTemplatePlacesSchema` before every write. The files themselves live in the file store (R2), never here.
 * Deleting the tournament (ADM-012) deletes the row (cascade); its files are removed by the caller (item 3).
 */
export const diplomaTemplates = pgTable('diploma_template', {
  tournamentId: text('tournament_id')
    .primaryKey()
    .references(() => tournaments.id, { onDelete: 'cascade' }),
  places: jsonb('places').$type<DiplomaTemplatePlaces>().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export type DiplomaTemplateRow = typeof diplomaTemplates.$inferSelect;
