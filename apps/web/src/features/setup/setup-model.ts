/**
 * The tournament details form (ADM-002 AC1): name, venue and date. Pure functions, so the screen and the tests
 * share one set of rules. The limits mirror the server (`updateTournamentSchema`); the server stays the check.
 */

import {
  DEFAULT_BEST_OF,
  FORMAT_ROWS,
  PLAYOFF_ROWS,
  isBestOf,
  readFormatRecord,
  resolveRowBestOf,
  sourceRowValue,
  storedRowValue,
  withRowValues,
  type BestOf,
  type FormatRow,
  type PlayoffRow,
} from '@tournaments/rules';

/** The three values the form saves. The date is the calendar day as YYYY-MM-DD (the stored form). */
export interface SetupDetails {
  name: string;
  venue: string;
  date: string;
}

/** The limit for the name and the venue, in characters (the server's MAX_NAME_LENGTH). */
export const MAX_TEXT_LENGTH = 120;

export type SetupProblem = 'nameRequired' | 'nameTooLong' | 'venueRequired' | 'venueTooLong' | 'dateRequired' | 'dateInvalid';

/** The earliest year a tournament date may have (the server's MIN_TOURNAMENT_YEAR). */
export const MIN_TOURNAMENT_YEAR = 2000;

/** A calendar day as YYYY-MM-DD that exists (no 30 February) and is not before MIN_TOURNAMENT_YEAR. */
export function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const day = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === value && Number(value.slice(0, 4)) >= MIN_TOURNAMENT_YEAR;
}

/** The first problem with the form, in the order of the fields; `null` when the form can be saved. */
export function checkSetupForm(form: SetupDetails): SetupProblem | null {
  const name = form.name.trim();
  const venue = form.venue.trim();
  if (name === '') return 'nameRequired';
  if (name.length > MAX_TEXT_LENGTH) return 'nameTooLong';
  if (venue === '') return 'venueRequired';
  if (venue.length > MAX_TEXT_LENGTH) return 'venueTooLong';
  if (form.date === '') return 'dateRequired';
  if (!isCalendarDate(form.date)) return 'dateInvalid';
  return null;
}

/** The values as they are saved: the text trimmed, the date unchanged. */
export function trimmedDetails(form: SetupDetails): SetupDetails {
  return { name: form.name.trim(), venue: form.venue.trim(), date: form.date };
}

/** True when the two sets of details are the same once trimmed (an unchanged save sends nothing). */
export function isSameDetails(a: SetupDetails, b: SetupDetails): boolean {
  const left = trimmedDetails(a);
  const right = trimmedDetails(b);
  return left.name === right.name && left.venue === right.venue && left.date === right.date;
}

/**
 * The fields the admin typed that differ from the saved record: only these are sent, so a field the admin did not
 * touch never overwrites a change another admin made (the lost update of two screens).
 */
export function changedDetails(saved: SetupDetails, form: SetupDetails, typed: ReadonlyArray<keyof SetupDetails>): Partial<SetupDetails> {
  const values = trimmedDetails(form);
  const changes: Partial<SetupDetails> = {};
  for (const key of typed) {
    if (values[key] !== saved[key]) changes[key] = values[key];
  }
  return changes;
}

/**
 * The date in Slovak words (sk-SK, e.g. "29. decembra 2026"). It is built in UTC, so the calendar day shown is the
 * day that was saved, whatever the time zone of the device.
 */
export function formatSlovakDate(isoDate: string): string {
  if (!isCalendarDate(isoDate)) return '';
  const [year, month, day] = isoDate.split('-').map(Number);
  return new Intl.DateTimeFormat('sk-SK', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(year, month - 1, day)),
  );
}

/** ADM-004 item 1: the referee PIN is 4 to 8 digits (the server's `refereePin` rule). */
export const PIN_MIN_DIGITS = 4;
export const PIN_MAX_DIGITS = 8;
/** The length the screen recommends when it makes a PIN for the admin. */
export const PIN_GENERATED_DIGITS = 6;

export type PinProblem = 'pinLength';

/** What the PIN field keeps while typing: digits only, at most 8. Leading zeros stay (the PIN is text, not a number). */
export function sanitizeRefereePin(typed: string): string {
  return typed.replace(/\D/g, '').slice(0, PIN_MAX_DIGITS);
}

/** The first problem with a PIN to save; `null` when it is 4 to 8 digits. */
export function checkRefereePin(pin: string): PinProblem | null {
  return new RegExp(`^\\d{${PIN_MIN_DIGITS},${PIN_MAX_DIGITS}}$`).test(pin) ? null : 'pinLength';
}

/** A random PIN of PIN_GENERATED_DIGITS digits from the browser's random source (each digit from one 32-bit value). */
export function generateRefereePin(): string {
  const words = new Uint32Array(PIN_GENERATED_DIGITS);
  globalThis.crypto.getRandomValues(words);
  return Array.from(words, (word) => String(word % 10)).join('');
}

/**
 * DIV-010: the best-of (sets) for the group stage and for each playoff row of the match format table, the playoff rows
 * counted from the final (item 4). Pure functions over the rules package's `matchFormat`, which the server's
 * `resolveMatchBestOf` uses too, so the screen shows what the server will use for a match created now.
 */
export { BEST_OF_VALUES, DEFAULT_BEST_OF, isBestOf, type BestOf, type PlayoffRow } from '@tournaments/rules';

/** A key of the table: the group stage or a playoff row (`PLAYOFF_ROWS`). */
export type FormatKey = FormatRow;
/** Every row the screens show, in order: the group stage, Predkolo, then the playoff rows inward to the final. */
export const FORMAT_KEYS: readonly FormatKey[] = FORMAT_ROWS;
/** The playoff rows: the keys that a division's playoff-wide value saved before also covers. */
export const PLAYOFF_KEYS: readonly FormatKey[] = PLAYOFF_ROWS;

/** A division's value for one row: its own best-of, or `null` for "as the tournament" (Ako turnaj). */
export type FormatChoice = BestOf | null;

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** The tournament's settings' `matchFormats`. */
function matchFormatsOf(settings: unknown): unknown {
  return readFormatRecord(settings).matchFormats;
}

/** The tournament's effective value for every row (what a division without an override gets). */
export function tournamentFormat(settings: unknown): Record<FormatKey, BestOf> {
  const formats = matchFormatsOf(settings);
  const result = {} as Record<FormatKey, BestOf>;
  for (const key of FORMAT_KEYS) result[key] = sourceRowValue(formats, key) ?? DEFAULT_BEST_OF;
  return result;
}

/**
 * The division's own value for every row (DIV-010 item 2: its row, old values and its playoff-wide value saved before
 * included), or `null` where it follows the tournament (Ako turnaj).
 */
export function divisionOwnFormat(overrides: unknown): Record<FormatKey, FormatChoice> {
  const result = {} as Record<FormatKey, FormatChoice>;
  for (const key of FORMAT_KEYS) result[key] = sourceRowValue(overrides, key) ?? null;
  return result;
}

/** The best-of a match of this row gets when it is created (DIV-010 item 5, the server's `resolveMatchBestOf`). */
export function effectiveFormat(settings: unknown, overrides: unknown, key: FormatKey): BestOf {
  return resolveRowBestOf(matchFormatsOf(settings), overrides, key);
}

/**
 * The keys whose values differ between two sets of values, in the order of FORMAT_KEYS. Only these are sent, so a key
 * the admin did not touch never overwrites a value another admin set.
 */
export function changedFormatKeys<V>(saved: Record<FormatKey, V>, draft: Partial<Record<FormatKey, V>>): FormatKey[] {
  return FORMAT_KEYS.filter((key) => key in draft && draft[key] !== saved[key]);
}

/**
 * The tournament settings change (PATCH `settings`) for the changed rows. The server merges the rows one by one, so a
 * row not named here keeps its value, and removes the old per-round keys of a saved row. A tournament value cannot be
 * unset, so "as default" is the value 3.
 */
export function tournamentFormatPatch(
  saved: Record<FormatKey, BestOf>,
  draft: Partial<Record<FormatKey, BestOf>>,
): { matchFormats: { group?: BestOf; playoffRows?: Partial<Record<PlayoffRow, BestOf>> } } | null {
  const keys = changedFormatKeys(saved, draft);
  if (keys.length === 0) return null;
  const matchFormats: { group?: BestOf; playoffRows?: Partial<Record<PlayoffRow, BestOf>> } = {};
  for (const key of keys) {
    const value = draft[key] as BestOf;
    if (key === 'group') matchFormats.group = value;
    else matchFormats.playoffRows = { ...matchFormats.playoffRows, [key]: value };
  }
  return { matchFormats };
}

/**
 * A division's overrides with the changed rows applied: a value sets the row, `null` removes it ("as the tournament");
 * either way the old per-round keys read under that row go. A row set to "as the tournament" while the division has a
 * playoff-wide value saved before would still follow that value, so the playoff-wide value is spread onto the other
 * playoff rows the division follows it on, and removed.
 */
export function applyDivisionFormat(
  current: unknown,
  changes: Partial<Record<FormatKey, FormatChoice>>,
): Record<string, unknown> {
  const record = readFormatRecord(current);
  const wide = record.playoff;
  const unsetsPlayoffRow = PLAYOFF_ROWS.some((row) => row in changes && changes[row] === null);
  const all: Partial<Record<FormatKey, FormatChoice>> = {};
  let base: Record<string, unknown> = record;
  if (isBestOf(wide) && unsetsPlayoffRow) {
    // Keep what the division played on every other playoff row, then drop the playoff-wide value.
    for (const row of PLAYOFF_ROWS) all[row] = storedRowValue(record, row) ?? wide;
    base = { ...asRecord(record) };
    delete base.playoff;
  }
  return withRowValues(base, { ...all, ...changes });
}

