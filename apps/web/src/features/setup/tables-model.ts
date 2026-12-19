/**
 * Pure rules for the tables picker (TAB-001 item 1): the limits, which table each number button stands for, and why a
 * button is off. No I/O, no clock: the server decides what is saved; this only shows the same limits before a request.
 */

import { MAX_TABLES, MIN_TABLES, sortTablesByLabel, tableNumberOf } from '@tournaments/rules';

export { MAX_TABLES, MIN_TABLES };

export type TableStatus = 'free' | 'in_play' | 'out_of_service';

/** A table as the admin reads it (the server's row; `eventSeq` and `tournamentId` are not shown). */
export interface TableRow {
  id: string;
  tournamentId: string;
  label: string;
  status: TableStatus;
  eventSeq: number;
}

/** One number button: its number and the table labelled with it, or null when that table does not exist (unselected). */
export interface NumberSlot {
  n: number;
  table: TableRow | null;
}

/**
 * The picker's view of the list: buttons 1..MAX_TABLES, each with the first table (in natural order) labelled with its
 * number, and the other tables (a label that is not such a number, or a second table with the same number). These keep
 * their label and are never renamed (TAB-001 item 1 Default).
 */
export function pickerOf(rows: readonly TableRow[]): { slots: NumberSlot[]; others: TableRow[] } {
  const byNumber = new Map<number, TableRow>();
  const others: TableRow[] = [];
  for (const row of sortTablesByLabel(rows)) {
    const n = tableNumberOf(row.label);
    if (n !== null && !byNumber.has(n)) byNumber.set(n, row);
    else others.push(row);
  }
  const slots = Array.from({ length: MAX_TABLES }, (_, i) => ({ n: i + 1, table: byNumber.get(i + 1) ?? null }));
  return { slots, others };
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

/** Why a button cannot be pressed, or null when it can. */
export type OffReason = 'limitMin' | 'limitMax' | 'inPlay' | 'matchLocked';

/**
 * Why a table cannot be removed: a match is playing on it (its status says so), matches wait or play on it (`busyIds`,
 * from the control room board's queues; the server refuses those), or the event is at the minimum.
 */
export function removeOffReason(table: TableRow, count: number, busyIds: ReadonlySet<string>): OffReason | null {
  if (table.status === 'in_play') return 'inPlay';
  if (busyIds.has(table.id)) return 'matchLocked';
  if (!canRemoveTable(count)) return 'limitMin';
  return null;
}

/** The tables with a match in play or in their queue, from the board (TAB-006); the server refuses to remove those. */
export function busyTableIds(board: readonly { id: string; current: unknown; queue: readonly unknown[] }[]): Set<string> {
  return new Set(board.filter((t) => t.current !== null || t.queue.length > 0).map((t) => t.id));
}

/** Why an unselected number cannot be added: the event is at the maximum. */
export function addOffReason(count: number): OffReason | null {
  return canAddTable(count) ? null : 'limitMax';
}
