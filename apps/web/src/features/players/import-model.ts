import type { ImportPreviewRow } from './import-api';

/** Limits of one import (REG-007 AC2, the same as the server: 500 rows, 100,000 characters). */
export const IMPORT_MAX_CHARACTERS = 100_000;
export const IMPORT_MAX_ROWS = 500;
/** A file larger than this is refused before it is read (100,000 characters in UTF-8 or Windows-1250 take at most 400,000 bytes). */
export const IMPORT_MAX_FILE_BYTES = 400_000;

/** Why a file or pasted text cannot be imported at all. */
export type ImportTextFailure = 'empty' | 'binary' | 'tooLarge';

const UTF8_BOM = [0xef, 0xbb, 0xbf];

/** A character code below 32 other than tab, line feed and carriage return (or NUL). */
function hasControlCharacter(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 32 && code !== 9 && code !== 10 && code !== 13) return true;
  }
  return false;
}

/**
 * Turns the bytes of a chosen file into text (REG-007 AC2). UTF-8 with or without a byte-order mark; when the bytes are
 * not valid UTF-8 (Excel in Slovak saves Windows-1250), they are read as Windows-1250. A text with NUL or other control
 * characters is not a text file. The bytes are read here and never stored.
 */
export function decodeImportBytes(bytes: Uint8Array): { ok: true; text: string } | { ok: false; failure: ImportTextFailure } {
  const hasBom = bytes.length >= 3 && UTF8_BOM.every((value, index) => bytes[index] === value);
  const body = hasBom ? bytes.subarray(3) : bytes;
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(body);
  } catch {
    text = new TextDecoder('windows-1250').decode(body);
  }
  // Tab, line feed and carriage return are normal in a list; any other control character says it is not text.
  if (hasControlCharacter(text)) return { ok: false, failure: 'binary' };
  if (text.trim() === '') return { ok: false, failure: 'empty' };
  if (text.length > IMPORT_MAX_CHARACTERS) return { ok: false, failure: 'tooLarge' };
  return { ok: true, text };
}

/** The text the admin typed or pasted, checked the same way as a file (empty, too long). */
export function checkImportText(text: string): ImportTextFailure | null {
  if (text.trim() === '') return 'empty';
  if (text.length > IMPORT_MAX_CHARACTERS) return 'tooLarge';
  return null;
}

/** The counts the screen shows on top of the preview. Possible duplicates are importable; invalid rows are not. */
export interface ImportCounts {
  total: number;
  valid: number;
  duplicate: number;
  invalid: number;
  /** Rows that will be imported (valid or a possible duplicate). */
  importable: number;
  /** Rows of a player under 16 that the parent or guardian checkbox concerns: refused for it, or imported with it. */
  underSixteen: number;
}

export function importCounts(rows: readonly ImportPreviewRow[]): ImportCounts {
  let valid = 0;
  let duplicate = 0;
  let invalid = 0;
  let underSixteen = 0;
  for (const row of rows) {
    if (row.status === 'valid') valid++;
    else if (row.status === 'possible_duplicate') duplicate++;
    else invalid++;
    if (row.age !== null && row.age < 16 && (row.status !== 'invalid' || row.reason === 'PARENT_CONFIRMATION_REQUIRED')) underSixteen++;
  }
  return { total: rows.length, valid, duplicate, invalid, importable: valid + duplicate, underSixteen };
}
