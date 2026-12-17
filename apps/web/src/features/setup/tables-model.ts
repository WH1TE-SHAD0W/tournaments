/**
 * Pure rules for the tables panel (TAB-001 item 1): the limits, the label check, the order of the rows and the
 * count text. No I/O, no clock: the server decides what is saved; this only shows the same limits before a request.
 */

/** TAB-001 AC1: 4 to 10 tables. The server refuses a table beyond these (tableCount). */
export const MIN_TABLES = 4;
export const MAX_TABLES = 10;
/** A table label is trimmed and 1 to 40 characters (tables/validation.ts). */
export const LABEL_MAX = 40;

/** Natural order of labels: "Stôl 2" before "Stôl 10" (Slovak collation, numbers compared as numbers). */
export const tableCollator = new Intl.Collator('sk', { numeric: true });

export type TableStatus = 'free' | 'in_play' | 'out_of_service';

/** A table as the admin reads it (the server's row; `eventSeq` and `tournamentId` are not shown). */
export interface TableRow {
  id: string;
  tournamentId: string;
  label: string;
  status: TableStatus;
  eventSeq: number;
}

export type LabelProblem = 'labelRequired' | 'labelTooLong';

/** The label as the server will store it (trimmed), or the reason it is not valid. Mirrors the server's zod rule. */
export function checkLabel(raw: string): { label: string; problem: LabelProblem | null } {
  const label = raw.trim();
  if (label.length === 0) return { label, problem: 'labelRequired' };
  // Code points, as zod counts them, so an emoji or a letter with a mark counts once.
  if (Array.from(label).length > LABEL_MAX) return { label, problem: 'labelTooLong' };
  return { label, problem: null };
}

/** Sorted by the saved label, naturally; the id breaks a tie so the order is the same on every read. */
export function sortTables<T extends { id: string; label: string }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => tableCollator.compare(a.label, b.label) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * The order to keep while someone is typing: the rows in the order they had before (`previousIds`), a row that is new
 * goes to the end in its natural place. A label that changed on the server does not move its row.
 */
export function keepOrder<T extends { id: string; label: string }>(rows: readonly T[], previousIds: readonly string[]): T[] {
  const position = new Map(previousIds.map((id, index) => [id, index]));
  const known = rows.filter((r) => position.has(r.id)).sort((a, b) => (position.get(a.id) ?? 0) - (position.get(b.id) ?? 0));
  const added = sortTables(rows.filter((r) => !position.has(r.id)));
  return [...known, ...added];
}

/** Another table already has this label (the trimmed texts are compared). The server accepts it; the screen warns. */
export function sameLabelElsewhere(rows: readonly { id: string; label: string }[], label: string, exceptId?: string): boolean {
  const wanted = label.trim();
  if (wanted === '') return false;
  return rows.some((r) => r.id !== exceptId && r.label.trim() === wanted);
}

/** How many tables are still missing to reach the minimum (0 when the event has enough). */
export function missingTables(count: number): number {
  return Math.max(0, MIN_TABLES - count);
}

/** Adding is offered below the maximum. */
export function canAddTable(count: number): boolean {
  return count < MAX_TABLES;
}

/** Removing is offered above the minimum. */
export function canRemoveTable(count: number): boolean {
  return count > MIN_TABLES;
}
