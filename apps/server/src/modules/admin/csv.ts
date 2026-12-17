/** A spreadsheet reads a cell as a formula after a leading tab, CR, LF, or optional whitespace then = + - @. */
const FORMULA_START = /^(?:[\t\r\n]|\s*[=+\-@])/;

/**
 * One CSV cell. Text is always quoted, and a text cell a spreadsheet could read as a formula
 * (a player types their own name) gets a leading apostrophe. Numbers are written bare; null is empty.
 */
export function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return String(value);
  const safe = FORMULA_START.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** Semicolon is what Slovak Excel (decimal comma) opens directly; the BOM makes it read UTF-8. */
export const CSV_DELIMITER = ';';
export const UTF8_BOM = '\uFEFF';

export function toCsv(rows: ReadonlyArray<ReadonlyArray<string | number | null | undefined>>): string {
  return UTF8_BOM + rows.map((row) => row.map(csvCell).join(CSV_DELIMITER)).join('\r\n') + '\r\n';
}
