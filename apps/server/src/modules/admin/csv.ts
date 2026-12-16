const FORMULA_START = /^[=+\-@\t\r]/;

/**
 * One CSV cell. Cells that a spreadsheet could read as a formula (a player
 * types their own name) are prefixed with an apostrophe; fields with a
 * delimiter, quote or line break are quoted.
 */
export function csvCell(value: string | number | null | undefined, delimiter: string): string {
  let text = value === null || value === undefined ? '' : String(value);
  if (FORMULA_START.test(text)) {
    text = `'${text}`;
  }
  if (text.includes(delimiter) || /["\r\n]/.test(text)) {
    text = `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/** Semicolon is what Slovak Excel (decimal comma) opens directly; the BOM makes it read UTF-8. */
export const CSV_DELIMITER = ';';
export const UTF8_BOM = '\uFEFF';

export function toCsv(rows: ReadonlyArray<ReadonlyArray<string | number | null | undefined>>): string {
  return UTF8_BOM + rows.map((row) => row.map((cell) => csvCell(cell, CSV_DELIMITER)).join(CSV_DELIMITER)).join('\r\n') + '\r\n';
}
