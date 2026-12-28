import { boolean, date, index, integer, jsonb, pgEnum, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { players } from '../registration/schema.js';

/** DET-005 item 1. `unchecked`: a row made before any check (DET-011), or a queue emptied before a result. */
export const detectionStateEnum = pgEnum('detection_state', ['unchecked', 'waiting', 'found', 'none', 'manual_review']);
export const detectionDecisionEnum = pgEnum('detection_decision', ['confirmed', 'rejected']);

/** What the app keeps of a person in the register (DET-009 item 3), and nothing more. */
export interface RegisteredPerson {
  /** The registration number, digits as the register shows them. */
  number: string;
  name: string;
  birthYear: number | null;
  club: string | null;
  /** The licence's end date, `YYYY-MM-DD`; null when it is missing or could not be read (DET-004 item 6). */
  licenceUntil: string | null;
}

/** A person kept with a player: the sex is known only where the register was asked for men (DET-004 item 5). */
export interface DetectedPerson extends RegisteredPerson {
  sex: 'M' | 'F' | null;
}

/**
 * DET-010 item 1: the answers of the SSTZ register, one row per searched word, shared by all tournaments. The people
 * are mostly strangers who only share a surname: never in an answer of the app unless they match a player (DET-009).
 */
export const registrySearches = pgTable('registry_searches', {
  /** The searched word or full name, without case and diacritics. */
  word: text('word').primaryKey(),
  people: jsonb('people').$type<RegisteredPerson[]>().notNull().default([]),
  /** How many people the register said it found; over 240 with no people means "too many" (DET-002 item 4). */
  foundCount: integer('found_count').notNull(),
  /** The registration numbers in the answer for men; null until it was asked. */
  menNumbers: jsonb('men_numbers').$type<string[]>(),
  fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
}, (table) => ({
  expiresAtIdx: index('registry_searches_expires_at_idx').on(table.expiresAt),
}));

/**
 * DET-010 items 2 to 4: the check of a player, which is also the queue, and what the organiser set by hand. At most one
 * row per player; it goes with the player. For the organiser's console only (DET-009 item 2).
 */
export const playerDetections = pgTable('player_detections', {
  playerId: uuid('player_id').primaryKey().references(() => players.id, { onDelete: 'cascade' }),
  state: detectionStateEnum('state').notNull().default('unchecked'),
  /** Why the state is `manual_review` (DET-005 item 1): a code, never text from the register. */
  reason: text('reason'),
  people: jsonb('people').$type<DetectedPerson[]>().notNull().default([]),
  foundCount: integer('found_count').notNull().default(0),
  decision: detectionDecisionEnum('decision'),
  /** The registration numbers the decision is about: the confirmed one, or all rejected ones (DET-008). */
  decidedNumbers: jsonb('decided_numbers').$type<string[]>().notNull().default([]),
  attempts: integer('attempts').notNull().default(0),
  nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }),
  checkedAt: timestamp('checked_at', { withTimezone: true }),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  /** Item 3: the licence of the person of DET-006 item 4, from the register; never the value set by hand. */
  licenceUntil: date('licence_until', { mode: 'string' }),
  licenceActive: boolean('licence_active'),
  /** DET-011 item 2: active or not as set by hand; null follows the register. */
  licenceOverride: boolean('licence_override'),
  /** DET-011 item 4: "Overovať automaticky". */
  autoCheck: boolean('auto_check').notNull().default(true),
}, (table) => ({
  nextAttemptAtIdx: index('player_detections_next_attempt_at_idx').on(table.nextAttemptAt),
}));

export type RegistrySearch = typeof registrySearches.$inferSelect;
export type PlayerDetection = typeof playerDetections.$inferSelect;
export type DetectionState = PlayerDetection['state'];
