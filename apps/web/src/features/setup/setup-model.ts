/**
 * The tournament details form (ADM-002 AC1): name, venue and date. Pure functions, so the screen and the tests
 * share one set of rules. The limits mirror the server (`updateTournamentSchema`); the server stays the check.
 */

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
