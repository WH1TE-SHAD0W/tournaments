/**
 * Group stage: a whole group plays all its matches on one table (RUL-012 items 1, 2, 5).
 * Pure functions: which table each group plays on, and the order of a table's matches.
 */

import { GroupFixtures, ScheduledMatch } from './masterOrder.js';

/** A group to place on a table (RUL-012 item 1). */
export interface GroupForTable {
  readonly groupId: string;
  /** Position of the group's division in the tournament's division order (ties between equal groups). */
  readonly divisionOrder: number;
  /** Position of the group inside its division, from 1 (ties between equal groups). */
  readonly groupNumber: number;
  /** Matches of the group still to play. */
  readonly matchCount: number;
  /** The table the group already plays on; such a group keeps it. Null or absent: not assigned yet. */
  readonly tableId?: string | null;
}

/** A table that groups can be placed on. */
export interface TableForGroups {
  readonly tableId: string;
  readonly outOfService?: boolean;
  /**
   * Matches still to play on this table that are not part of the groups passed in (for example playoff
   * matches in its queue or groups of another division that are not passed). Default 0.
   */
  readonly load?: number;
}

export interface GroupTableAssignment {
  readonly groupId: string;
  /** Null only when there is no table in service to place the group on. */
  readonly tableId: string | null;
}

/** Table ids compare as plain strings, as everywhere else in the rules (RUL-013 item 3). */
function byId(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Assigns every group without a table to an in-service table, balanced by match count (RUL-012 item 1).
 *
 * - A group that already has a table keeps it, and its matches count towards that table's load.
 * - The other groups are placed largest first (most matches; ties by division order, then group
 *   number), each on the in-service table with the lowest load (ties: the lower table id).
 * - A table's load is its `load` plus the matches of the groups on it.
 * - Tables out of service get no group. With no table in service, a group without a table stays
 *   without one.
 *
 * Returns the groups that already had a table first (in input order), then the newly placed groups in
 * the order they were placed; that order is the order in which a table plays its groups (item 2).
 */
export function assignGroupsToTables(
  groups: readonly GroupForTable[],
  tables: readonly TableForGroups[],
): readonly GroupTableAssignment[] {
  const load = new Map<string, number>();
  for (const t of tables) load.set(t.tableId, Math.max(0, t.load ?? 0));
  const inService = tables.filter((t) => !t.outOfService).map((t) => t.tableId).sort(byId);

  const kept: GroupTableAssignment[] = [];
  const open: GroupForTable[] = [];
  for (const g of groups) {
    if (g.tableId) {
      kept.push({ groupId: g.groupId, tableId: g.tableId });
      if (load.has(g.tableId)) load.set(g.tableId, load.get(g.tableId)! + Math.max(0, g.matchCount));
    } else {
      open.push(g);
    }
  }

  open.sort(
    (a, b) =>
      b.matchCount - a.matchCount ||
      a.divisionOrder - b.divisionOrder ||
      a.groupNumber - b.groupNumber ||
      byId(a.groupId, b.groupId),
  );

  const placed: GroupTableAssignment[] = [];
  for (const g of open) {
    let best: string | null = null;
    for (const id of inService) {
      if (best === null || load.get(id)! < load.get(best)!) best = id;
    }
    if (best !== null) load.set(best, load.get(best)! + Math.max(0, g.matchCount));
    placed.push({ groupId: g.groupId, tableId: best });
  }

  return [...kept, ...placed];
}

/**
 * The order in which a table plays its matches (RUL-012 item 2): every match of its first group in
 * Berger order (round by round, RUL-004), then every match of the next group, never interleaved. The
 * groups are given in the order the table plays them.
 */
export function tableMatchOrder(groupsInPlayOrder: readonly GroupFixtures[]): readonly ScheduledMatch[] {
  const order: ScheduledMatch[] = [];
  for (const gf of groupsInPlayOrder) {
    gf.rounds.forEach((round, r) => {
      round.forEach((pair, m) => {
        order.push({
          divisionId: gf.divisionId,
          groupId: gf.groupId,
          roundIndex: r,
          matchIndex: m,
          player1: pair[0],
          player2: pair[1],
        });
      });
    });
  }
  return order;
}

/**
 * The next matches of a table's queue (RUL-012 item 5): the first matches of its play order that are
 * not already queued, up to its depth counting what is queued. The rest of its groups wait behind the
 * queue, not in it. A table out of service gets none.
 */
export function nextQueueMatches<M>(
  waiting: readonly M[],
  queuedCount: number,
  depth: number,
  outOfService = false,
): readonly M[] {
  if (outOfService) return [];
  const room = Math.max(0, Math.floor(depth) - Math.max(0, queuedCount));
  return waiting.slice(0, room);
}
