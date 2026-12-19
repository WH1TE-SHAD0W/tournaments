/**
 * TAB-001 item 1: an event has 2 to 10 tables, each labelled with its number. One place for both limits, shared by the
 * server's checks and the setup screen's picker (owner request 19 Dec 2026, #1214).
 */
export const MIN_TABLES = 2;
export const MAX_TABLES = 10;

/** The picker's number for a label: a whole number from 1 to MAX_TABLES written plainly ("3", not "03" or "Stôl 3"), else null. */
export function tableNumberOf(label: string): number | null {
  const text = label.trim();
  if (!/^[1-9][0-9]*$/.test(text)) return null;
  const n = Number(text);
  return n <= MAX_TABLES ? n : null;
}
