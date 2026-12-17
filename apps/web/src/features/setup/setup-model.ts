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

/**
 * DIV-010 items 1 and 2: the best-of (sets) for the group stage and for each playoff round. Pure functions; the
 * effective values mirror the server's `resolveMatchBestOf` (scoring/service.ts), so the screen shows what the server
 * will use for a match created now.
 */
export const BEST_OF_VALUES = [3, 5, 7] as const;
export type BestOf = (typeof BEST_OF_VALUES)[number];
/** The best-of of a stage or round nobody has set (DIV-010 AC1). */
export const DEFAULT_BEST_OF: BestOf = 3;
/**
 * The playoff rounds the screen offers, numbered from the first round of the bracket (rules `bracket.ts`). A division of
 * 100 players has at most 100 qualifiers, so its bracket has at most 128 places: 7 rounds.
 */
export const PLAYOFF_ROUND_COUNT = 7;

/** A key of a format: the group stage, the preliminary round (round 0, only a bracket with a play-in), or a playoff round. */
export type FormatKey = 'group' | number;
/** Every key the screens show, in order: the group stage, the preliminary round (0), then playoff rounds 1 to 7. */
export const FORMAT_KEYS: readonly FormatKey[] = [
  'group',
  0,
  ...Array.from({ length: PLAYOFF_ROUND_COUNT }, (_, index) => index + 1),
];
/** The playoff keys (round 0 included): the stage-wide keys that a division's `playoff` value also covers. */
export const PLAYOFF_KEYS: readonly FormatKey[] = FORMAT_KEYS.filter((key) => key !== 'group');

/** A division's value for one key: its own best-of, or `null` for "as the tournament". */
export type FormatChoice = BestOf | null;

export function isBestOf(value: unknown): value is BestOf {
  return value === 3 || value === 5 || value === 7;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function bestOfAt(record: Record<string, unknown>, key: string): BestOf | undefined {
  const value = record[key];
  return isBestOf(value) ? value : undefined;
}

/** The stored best-of of a key in the tournament's settings, or `undefined` when it is not set. */
function tournamentStored(settings: unknown, key: FormatKey): BestOf | undefined {
  const formats = asRecord(asRecord(settings).matchFormats);
  if (key === 'group') return bestOfAt(formats, 'group');
  return bestOfAt(asRecord(formats.playoffRounds), String(key)) ?? bestOfAt(formats, 'playoff');
}

/** The tournament's effective value for every key (what a division without an override gets). */
export function tournamentFormat(settings: unknown): Record<FormatKey, BestOf> {
  const result = {} as Record<FormatKey, BestOf>;
  for (const key of FORMAT_KEYS) result[key] = tournamentStored(settings, key) ?? DEFAULT_BEST_OF;
  return result;
}

/** The division's own value for every key, or `null` where it follows the tournament. */
export function divisionOwnFormat(overrides: unknown): Record<FormatKey, FormatChoice> {
  const record = asRecord(overrides);
  const rounds = asRecord(record.playoffRounds);
  const result = {} as Record<FormatKey, FormatChoice>;
  for (const key of FORMAT_KEYS) {
    result[key] = key === 'group' ? bestOfAt(record, 'group') ?? null : bestOfAt(rounds, String(key)) ?? null;
  }
  return result;
}

/**
 * The best-of a match of this key gets when it is created (the server's `resolveMatchBestOf`): the division's own value,
 * then the division's stage-wide value for playoffs, then the tournament's value, then the default.
 */
export function effectiveFormat(settings: unknown, overrides: unknown, key: FormatKey): BestOf {
  const own = divisionOwnFormat(overrides)[key];
  if (own !== null) return own;
  if (key !== 'group') {
    const stageWide = bestOfAt(asRecord(overrides), 'playoff');
    if (stageWide !== undefined) return stageWide;
  }
  return tournamentFormat(settings)[key];
}

/**
 * The keys whose values differ between two sets of values, in the order of FORMAT_KEYS. Only these are sent, so a key
 * the admin did not touch never overwrites a value another admin set.
 */
export function changedFormatKeys<V>(saved: Record<FormatKey, V>, draft: Partial<Record<FormatKey, V>>): FormatKey[] {
  return FORMAT_KEYS.filter((key) => key in draft && draft[key] !== saved[key]);
}

/**
 * The tournament settings change (PATCH `settings`) for the changed keys. The server merges playoff rounds one by one,
 * so a round not named here keeps its value. A tournament value cannot be unset, so "as default" is the value 3.
 */
export function tournamentFormatPatch(
  saved: Record<FormatKey, BestOf>,
  draft: Partial<Record<FormatKey, BestOf>>,
): { matchFormats: { group?: BestOf; playoffRounds?: Record<string, BestOf> } } | null {
  const keys = changedFormatKeys(saved, draft);
  if (keys.length === 0) return null;
  const matchFormats: { group?: BestOf; playoffRounds?: Record<string, BestOf> } = {};
  for (const key of keys) {
    const value = draft[key] as BestOf;
    if (key === 'group') matchFormats.group = value;
    else matchFormats.playoffRounds = { ...matchFormats.playoffRounds, [String(key)]: value };
  }
  return { matchFormats };
}

/**
 * A division's overrides with the changed keys applied: a value sets the key, `null` removes it ("as the tournament").
 * Every other key of the stored overrides is kept as it is, so saving one key never removes another.
 */
export function applyDivisionFormat(
  current: unknown,
  changes: Partial<Record<FormatKey, FormatChoice>>,
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...asRecord(current) };
  const rounds: Record<string, unknown> = { ...asRecord(next.playoffRounds) };
  for (const key of FORMAT_KEYS) {
    if (!(key in changes)) continue;
    const value = changes[key];
    if (key === 'group') {
      if (value === null || value === undefined) delete next.group;
      else next.group = value;
    } else if (value === null || value === undefined) {
      delete rounds[String(key)];
    } else {
      rounds[String(key)] = value;
    }
  }
  if (Object.keys(rounds).length > 0) next.playoffRounds = rounds;
  else delete next.playoffRounds;
  return next;
}
