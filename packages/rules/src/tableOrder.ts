/**
 * Natural order of table labels (#1094): "1", "2", … "10", and "Stôl 2" before "Stôl 10". A table has only a text
 * label, so every list of tables sorts with this, never as plain text. Slovak collation (I18N), numbers compared as
 * numbers. Pure: no I/O, no clock.
 */
const tableLabelCollator = new Intl.Collator('sk', { numeric: true });

/** Compares two table labels in natural order. */
export function compareTableLabels(a: string, b: string): number {
  return tableLabelCollator.compare(a, b);
}

/** Tables sorted by label in natural order; the id breaks a tie, so the order is the same on every read. */
export function sortTablesByLabel<T extends { id: string; label: string }>(
  rows: readonly T[],
): T[] {
  return [...rows].sort(
    (a, b) => compareTableLabels(a.label, b.label) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}
