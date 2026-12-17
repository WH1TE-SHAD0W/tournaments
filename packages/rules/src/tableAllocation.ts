/**
 * Table allocation and match dealing rules (RUL-012 AC2, AC4, AC5, AC6).
 */

import { ScheduledMatch } from './masterOrder.js';

export interface TableState {
  readonly tableId: string;
  readonly freeAtMinute: number; // minutes from tournament start
  readonly outOfService?: boolean;
  /** Matches already in this table's queue; they count towards the depth (RUL-012 AC5). Default 0. */
  readonly queuedCount?: number;
}

/** A period during which a player is already committed to a match that is not being dealt now. */
export interface PlayerBusyWindow {
  readonly playerKey: string;
  readonly startMinute: number;
  readonly endMinute: number;
}

export interface AllocationOptions {
  /**
   * Switches to "fit or skip" dealing: a match goes to the soonest-free table at that table's own free
   * minute and only if neither player is busy then; a match that does not fit is skipped without using
   * up any slot, and the master order is searched again after every deal until every queue is full or
   * nothing fits (RUL-012 AC2, AC3, AC5).
   */
  readonly playerBusy: readonly PlayerBusyWindow[];
}

/** A match may carry stable player keys (e.g. player ids); they replace the group-local numbers as identity. */
export type KeyedMatch = ScheduledMatch & { readonly player1Key?: string; readonly player2Key?: string };

/** The identity of a match's two players; shared by dealing and manual queue checks (RUL-012, TAB-004). */
export function playerKeys(match: KeyedMatch): [string, string] {
  return [
    match.player1Key ?? `${match.divisionId}:${match.groupId}:p${match.player1}`,
    match.player2Key ?? `${match.divisionId}:${match.groupId}:p${match.player2}`,
  ];
}

/** Default length of one match slot in minutes (RUL-012 AC4). */
export const DEFAULT_MATCH_MINUTES = 15;

/** Two half-open minute ranges overlap. The definition of a clash for the fit-or-skip dealing path and for manual queue changes (queueChange.ts). */
export function slotsOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd;
}

export interface PlayerAvailability {
  readonly playerId: string;
  readonly freeAtMinute: number;
}

export interface AllocatedMatch<M extends ScheduledMatch = ScheduledMatch> {
  readonly tableId: string;
  readonly startMinute: number;
  readonly match: M;
}

export interface AllocationResult<M extends ScheduledMatch = ScheduledMatch> {
  readonly allocated: readonly AllocatedMatch<M>[];
  readonly unallocated: readonly M[];
}

function allocateFitOrSkip<M extends KeyedMatch>(
  masterOrder: readonly M[],
  initialTables: readonly TableState[],
  duration: number,
  depth: number,
  busy: readonly PlayerBusyWindow[],
): AllocationResult<M> {
  const tables = initialTables.map((t) => ({ ...t, count: t.queuedCount ?? 0 }));
  const windows = new Map<string, Array<[number, number]>>();
  for (const w of busy) {
    const list = windows.get(w.playerKey) ?? [];
    list.push([w.startMinute, w.endMinute]);
    windows.set(w.playerKey, list);
  }
  const free = (key: string, start: number) =>
    !(windows.get(key) ?? []).some(([s, e]) => slotsOverlap(start, start + duration, s, e));

  const remaining = [...masterOrder];
  const allocated: AllocatedMatch<M>[] = [];

  for (;;) {
    let placed = false;
    for (let i = 0; i < remaining.length && !placed; i++) {
      const match = remaining[i];
      const [k1, k2] = playerKeys(match);
      let best: (typeof tables)[number] | null = null;
      for (const t of tables) {
        if (t.outOfService || t.count >= depth) continue;
        if (!free(k1, t.freeAtMinute) || !free(k2, t.freeAtMinute)) continue;
        if (!best || t.freeAtMinute < best.freeAtMinute || (t.freeAtMinute === best.freeAtMinute && t.tableId < best.tableId)) {
          best = t;
        }
      }
      if (!best) continue;
      const start = best.freeAtMinute;
      allocated.push({ tableId: best.tableId, startMinute: start, match });
      for (const k of [k1, k2]) {
        const list = windows.get(k) ?? [];
        list.push([start, start + duration]);
        windows.set(k, list);
      }
      best.freeAtMinute = start + duration;
      best.count += 1;
      remaining.splice(i, 1);
      placed = true;
    }
    if (!placed) break;
  }

  return { allocated, unallocated: remaining };
}

/**
 * Deals matches from the master order to the soonest-free table (RUL-012 AC2, AC4, AC5, AC6).
 * - Each match takes 15 minutes by default (AC4).
 * - Both players must be free by table availability (AC2).
 * - Tables marked out of service get none (AC5).
 * - Each queue holds at most its depth (default 3) of upcoming matches (AC5).
 * - Tables form one pool across divisions (AC6).
 */
export function allocateMatchesToTables<M extends KeyedMatch = ScheduledMatch>(
  masterOrder: readonly M[],
  initialTables: readonly TableState[],
  matchDurationMinutes: number = DEFAULT_MATCH_MINUTES,
  maxQueueDepth: number = 3,
  options?: AllocationOptions
): AllocationResult<M> {
  if (options) {
    return allocateFitOrSkip(masterOrder, initialTables, matchDurationMinutes, maxQueueDepth, options.playerBusy);
  }
  const tables = initialTables.map((t) => ({ ...t, freeAtMinute: t.freeAtMinute }));
  const playerFreeTimes = new Map<string, number>();
  const tableMatchCounts = new Map<string, number>();
  for (const t of tables) {
    tableMatchCounts.set(t.tableId, t.queuedCount ?? 0);
  }

  const allocated: AllocatedMatch<M>[] = [];
  const unallocated: M[] = [];

  for (const match of masterOrder) {
    // Filter available (in service) tables and tables that haven't reached max queue depth
    const availableTables = tables.filter((t) => {
      if (t.outOfService) return false;
      const count = tableMatchCounts.get(t.tableId) ?? 0;
      return count < maxQueueDepth;
    });

    if (availableTables.length === 0) {
      unallocated.push(match);
      continue;
    }

    const [p1Id, p2Id] = playerKeys(match);

    const p1Free = playerFreeTimes.get(p1Id) ?? 0;
    const p2Free = playerFreeTimes.get(p2Id) ?? 0;
    const playersReadyAt = Math.max(p1Free, p2Free);

    // Find the soonest-free table where both players are also free by then
    let bestTable: (typeof tables)[0] | null = null;
    let startMinute = Infinity;

    for (const table of availableTables) {
      const candidateStart = Math.max(table.freeAtMinute, playersReadyAt);
      if (candidateStart < startMinute) {
        startMinute = candidateStart;
        bestTable = table;
      } else if (candidateStart === startMinute && bestTable && table.tableId.localeCompare(bestTable.tableId) < 0) {
        bestTable = table;
      }
    }

    if (!bestTable) {
      unallocated.push(match);
      continue;
    }

    allocated.push({
      tableId: bestTable.tableId,
      startMinute,
      match,
    });

    // Update table, player free times, and table match counts
    bestTable.freeAtMinute = startMinute + matchDurationMinutes;
    playerFreeTimes.set(p1Id, bestTable.freeAtMinute);
    playerFreeTimes.set(p2Id, bestTable.freeAtMinute);
    tableMatchCounts.set(bestTable.tableId, (tableMatchCounts.get(bestTable.tableId) ?? 0) + 1);
  }

  return {
    allocated,
    unallocated,
  };
}
