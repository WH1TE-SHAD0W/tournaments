/**
 * Table allocation and match dealing rules (RUL-012 AC2, AC4, AC5, AC6).
 */

import { ScheduledMatch } from './masterOrder.js';

export interface TableState {
  readonly tableId: string;
  readonly freeAtMinute: number; // minutes from tournament start
  readonly outOfService?: boolean;
}

export interface PlayerAvailability {
  readonly playerId: string;
  readonly freeAtMinute: number;
}

export interface AllocatedMatch {
  readonly tableId: string;
  readonly startMinute: number;
  readonly match: ScheduledMatch;
}

export interface AllocationResult {
  readonly allocated: readonly AllocatedMatch[];
  readonly unallocated: readonly ScheduledMatch[];
}

/**
 * Deals matches from the master order to the soonest-free table (RUL-012 AC2, AC4, AC5, AC6).
 * - Each match takes 15 minutes by default (AC4).
 * - Both players must be free by table availability (AC2).
 * - Tables marked out of service get none (AC5).
 * - Each queue holds at most its depth (default 3) of upcoming matches (AC5).
 * - Tables form one pool across divisions (AC6).
 */
export function allocateMatchesToTables(
  masterOrder: readonly ScheduledMatch[],
  initialTables: readonly TableState[],
  matchDurationMinutes: number = 15,
  maxQueueDepth: number = 3
): AllocationResult {
  const tables = initialTables.map((t) => ({ ...t, freeAtMinute: t.freeAtMinute }));
  const playerFreeTimes = new Map<string, number>();
  const tableMatchCounts = new Map<string, number>();
  for (const t of tables) {
    tableMatchCounts.set(t.tableId, 0);
  }

  const allocated: AllocatedMatch[] = [];
  const unallocated: ScheduledMatch[] = [];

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

    const p1Id = `${match.divisionId}:${match.groupId}:p${match.player1}`;
    const p2Id = `${match.divisionId}:${match.groupId}:p${match.player2}`;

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
