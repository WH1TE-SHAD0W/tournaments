import type { DragEvent } from 'react';
import type { BoardQueueItem, BoardTable } from './board-api';
import type { QueueChangeRequest } from './queue-change-api';

/** One queued match with its table and its 0-based place in that table's queue. */
export interface QueueEntry {
  table: BoardTable;
  item: BoardQueueItem;
  index: number;
}

/** Every queued match in board order, then queue order (the queue panel's rows). */
export function queueEntries(tables: readonly BoardTable[]): QueueEntry[] {
  return tables.flatMap((table) => table.queue.map((item, index) => ({ table, item, index })));
}

export function findEntry(tables: readonly BoardTable[], matchId: string): QueueEntry | undefined {
  return queueEntries(tables).find((entry) => entry.item.matchId === matchId);
}

/**
 * The change that puts a queued match at `toIndex` of a table's queue (0-based, counted without the match), or at its
 * end when no index is given: a reorder in its own queue, a move to another. Null when nothing would change.
 */
export function placeRequest(
  tables: readonly BoardTable[],
  matchId: string,
  toTableId: string,
  toIndex?: number,
): QueueChangeRequest | null {
  const entry = findEntry(tables, matchId);
  const target = tables.find((table) => table.id === toTableId);
  if (!entry || !target) return null;
  const others = target.queue.filter((item) => item.matchId !== matchId).length;
  const index = Math.max(0, Math.min(toIndex ?? others, others));
  const { item } = entry;
  if (entry.table.id === toTableId) {
    if (index === entry.index) return null;
    return { kind: 'reorder', matchId, version: item.version, toIndex: index };
  }
  return { kind: 'move', matchId, version: item.version, toTableId, toIndex: index };
}

/** One step up (-1) or down (+1) in its own queue; null at either end. */
export function stepRequest(tables: readonly BoardTable[], matchId: string, step: -1 | 1): QueueChangeRequest | null {
  const entry = findEntry(tables, matchId);
  if (!entry) return null;
  const toIndex = entry.index + step;
  if (toIndex < 0 || toIndex >= entry.table.queue.length) return null;
  return { kind: 'reorder', matchId, version: entry.item.version, toIndex };
}

/** Swaps two queued matches (in one queue or across two); null for the same match or one that is gone. */
export function swapRequest(tables: readonly BoardTable[], first: string, second: string): QueueChangeRequest | null {
  if (first === second) return null;
  const a = findEntry(tables, first);
  const b = findEntry(tables, second);
  if (!a || !b) return null;
  return { kind: 'swap', matchId: first, version: a.item.version, otherMatchId: second, otherVersion: b.item.version };
}

/** Whether a table takes a match by a move or swap: never one that is out of service (TAB-004 AC1, TAB-001). */
export const takesMatches = (table: BoardTable) => table.status !== 'out_of_service';

/** The drag payload type: the match id as plain text, as the prototype's group drag does. */
export const DRAG_TYPE = 'text/plain';

/** Reads the dragged match id from a drop (the data, or the board's own state when the browser gives none). */
export function draggedId(event: DragEvent<HTMLElement>, fallback: string | null): string | null {
  return event.dataTransfer?.getData(DRAG_TYPE) || fallback;
}
