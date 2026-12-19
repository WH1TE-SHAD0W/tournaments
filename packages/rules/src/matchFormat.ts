/**
 * DIV-010 items 4 and 5: the best-of (sets) of a match, by its row of the match format table. The playoff rows count
 * from the final, for every bracket size (owner's answer on #1279, 2026-12-19): the final and the third-place match
 * share a row, then the rounds pair up outward. Pure functions, shared by the server (which stamps a match's best-of
 * when it is created) and the setup screens (which show what the server will use).
 *
 * Stored values (`tournaments.settings.matchFormats` and `divisions.best_of_overrides`, both JSON) hold `group`, the
 * row keys under `playoffRows`, and, read only, values saved before the rows existed: per-round `playoffRounds` keys
 * numbered from the bracket's first round (0 the preliminary round) and a playoff-wide `playoff` value.
 */

import type { BestOf } from './matchState.js';


export const BEST_OF_VALUES: readonly BestOf[] = [3, 5, 7];
/** The best-of of a row nobody has set (DIV-010 item 1). */
export const DEFAULT_BEST_OF: BestOf = 3;

/** The playoff rows of the table (DIV-010 item 4), in the screens' order: the preliminary round, then inward to the final. */
export const PLAYOFF_ROWS = ['preliminary', 'roundOf64', 'roundOf16', 'semiFinal', 'final'] as const;
export type PlayoffRow = (typeof PLAYOFF_ROWS)[number];
/** A row of the match format table: the group stage or a playoff row. */
export type FormatRow = 'group' | PlayoffRow;
/** Every row, in the screens' order. */
export const FORMAT_ROWS: readonly FormatRow[] = ['group', ...PLAYOFF_ROWS];

/**
 * The most main-bracket rounds a division can have: at most 100 players, so at most 128 places, 7 rounds. Values saved
 * per round before the rows existed are read as in a bracket of this size (DIV-010 Default, old values).
 */
export const LEGACY_BRACKET_ROUNDS = 7;

export function isBestOf(value: unknown): value is BestOf {
  return value === 3 || value === 5 || value === 7;
}

/**
 * The row of a playoff match (DIV-010 item 4): round 0 is the preliminary round (play-in); a main-bracket or
 * third-place match (which has the final's round, RUL-011) is placed by its distance from the final,
 * `mainRounds - round`: 0 final, 1–2 semi-final and quarter-final, 3–4 round of 16 and 32, 5 and more 1/32 and 1/64.
 */
export function playoffRowOf(round: number, mainRounds: number): PlayoffRow {
  if (round <= 0) return 'preliminary';
  const distance = Math.max(0, mainRounds - round);
  if (distance === 0) return 'final';
  if (distance <= 2) return 'semiFinal';
  if (distance <= 4) return 'roundOf16';
  return 'roundOf64';
}

/** The row an old per-round key (`playoffRounds`, numbered from the first round) is read under; `null` if it is no round. */
export function legacyRoundRow(key: string): PlayoffRow | null {
  if (!/^\d+$/.test(key)) return null;
  const round = Number(key);
  if (round > LEGACY_BRACKET_ROUNDS) return null;
  return playoffRowOf(round, LEGACY_BRACKET_ROUNDS);
}

/** The old per-round keys that are read under a row (removed when that row is saved). */
export function legacyKeysOfRow(row: PlayoffRow): string[] {
  const keys: string[] = [];
  for (let round = 0; round <= LEGACY_BRACKET_ROUNDS; round++) if (legacyRoundRow(String(round)) === row) keys.push(String(round));
  return keys;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** JSON text or an object; anything unreadable is an empty record. */
export function readFormatRecord(value: unknown): Record<string, unknown> {
  if (typeof value === 'string') {
    try {
      return asRecord(JSON.parse(value));
    } catch {
      return {};
    }
  }
  return asRecord(value);
}

/**
 * The value stored for one row of one source (the tournament's `matchFormats`, or a division's overrides), without the
 * playoff-wide value: the row key, else the old per-round keys read under the row (the one nearer the final wins).
 */
export function storedRowValue(source: unknown, row: FormatRow): BestOf | undefined {
  const record = readFormatRecord(source);
  if (row === 'group') return isBestOf(record.group) ? record.group : undefined;
  const own = asRecord(record.playoffRows)[row];
  if (isBestOf(own)) return own;
  const rounds = asRecord(record.playoffRounds);
  let best: { round: number; value: BestOf } | undefined;
  for (const [key, value] of Object.entries(rounds)) {
    if (!isBestOf(value) || legacyRoundRow(key) !== row) continue;
    const round = Number(key);
    if (best === undefined || round > best.round) best = { round, value };
  }
  return best?.value;
}

/** The value one source gives a row: its own (stored) value, then, for a playoff row, its playoff-wide value. */
export function sourceRowValue(source: unknown, row: FormatRow): BestOf | undefined {
  const stored = storedRowValue(source, row);
  if (stored !== undefined || row === 'group') return stored;
  const wide = readFormatRecord(source).playoff;
  return isBestOf(wide) ? wide : undefined;
}

/**
 * DIV-010 item 5: the best-of of a match of this row: the division's value (its row, then its playoff-wide value), the
 * tournament's (likewise), then best of 3. `matchFormats` is the tournament settings' `matchFormats`.
 */
export function resolveRowBestOf(matchFormats: unknown, divisionOverrides: unknown, row: FormatRow): BestOf {
  return sourceRowValue(divisionOverrides, row) ?? sourceRowValue(matchFormats, row) ?? DEFAULT_BEST_OF;
}

/**
 * A source with rows changed: a value sets the row key, `null` removes it ("as the tournament"); either way the old
 * per-round keys read under that row are removed (DIV-010 Default, old values). Every other key is kept.
 */
export function withRowValues(source: unknown, changes: Partial<Record<FormatRow, BestOf | null>>): Record<string, unknown> {
  const next: Record<string, unknown> = { ...readFormatRecord(source) };
  const rows: Record<string, unknown> = { ...asRecord(next.playoffRows) };
  const rounds: Record<string, unknown> = { ...asRecord(next.playoffRounds) };
  for (const row of FORMAT_ROWS) {
    if (!(row in changes)) continue;
    const value = changes[row];
    if (row === 'group') {
      if (value === null || value === undefined) delete next.group;
      else next.group = value;
      continue;
    }
    if (value === null || value === undefined) delete rows[row];
    else rows[row] = value;
    for (const key of legacyKeysOfRow(row)) delete rounds[key];
  }
  if (Object.keys(rows).length > 0) next.playoffRows = rows;
  else delete next.playoffRows;
  if (Object.keys(rounds).length > 0) next.playoffRounds = rounds;
  else delete next.playoffRounds;
  return next;
}
